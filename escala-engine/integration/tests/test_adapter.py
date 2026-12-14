from __future__ import annotations

from dataclasses import replace
from datetime import date
from fractions import Fraction
import hashlib
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker
import integration.adapter as adapter_module

from abm_schedule_engine import load_request
from abm_schedule_engine.fairness import expected_opportunities
from abm_schedule_engine.validation import InputValidationError
from fairness_poc.__main__ import is_eligible
from integration.adapter import (
    IntegrationError,
    _build_request_payload,
    _decode_integer_cells,
    _historical_credits,
    build_demo_scenario,
    build_portal_simulation_scenario,
    build_poc_problem,
    run_integration,
)

Q = 10**6


@pytest.mark.parametrize(
    "status,engine_status,usable",
    [
        ("BLOCKED_POC_NOT_CERTIFIED", "NOT_RUN", False),
        ("BLOCKED_CONTRACT_MISMATCH", "NOT_RUN", False),
        ("BLOCKED_INVALID_MOTOR_REQUEST", "NOT_RUN", False),
        ("BLOCKED_ENGINE_VALIDATION", "OPTIMAL", False),
        ("BLOCKED_ENGINE_VALIDATION", "FEASIBLE", False),
        ("NO_VALID_SCALE", "UNKNOWN", False),
        ("MOTOR_INFEASIBLE_OR_INVALID", "INFEASIBLE", False),
        ("FULLY_CERTIFIED_NUMERICALLY", "OPTIMAL", True),
        ("PROVISIONAL_VALID_SCALE", "FEASIBLE", True),
        ("PROVISIONAL_VALID_SCALE", "UNKNOWN", True),
        ("FULLY_CERTIFIED_NUMERICALLY", "FEASIBLE", False),
    ],
)
def test_portal_only_exposes_assignments_from_usable_results(
    monkeypatch, status, engine_status, usable,
):
    member_ids = [f"00000000-0000-4000-8000-{index:012d}" for index in range(1, 9)]
    payload = {
        "start_date": "2026-11-13",
        "end_date": "2026-11-22",
        "mode": "certified",
        "members": [
            {
                "id": member_id, "name": f"FICTÍCIO TESTE {index}",
                "can_auxiliary": True, "can_driver": True,
                "entry_date": "2026-01-01",
            }
            for index, member_id in enumerate(member_ids)
        ],
        "unavailabilities": [],
    }
    days = [
        {
            "date": f"2026-11-{13 + index}",
            "auxiliary": {"member_id": member_ids[index % 4]},
            "driver": {"member_id": member_ids[4 + index % 4]},
        }
        for index in range(10)
    ]
    report = {
        "status": status,
        "poc": {"status": "NUMERICALLY_CERTIFIED"},
        "motor": {
            "status": engine_status,
            "response": {"days": days, "solver": {}, "diagnostics": [], "warnings": []},
        },
        "diagnostics": ["Diagnóstico preservado."],
        "timings_seconds": {},
    }
    monkeypatch.setattr(adapter_module, "run_integration", lambda scenario: report)

    result = adapter_module.run_portal_simulation(payload)

    assert result["days"] == (days if usable else [])
    assert result["status"] == status
    assert result["diagnostics"] == report["diagnostics"]
    assert report["motor"]["response"]["days"] == days


def test_frozen_stage6_request_is_schema_valid_and_hash_pinned():
    fixture_path = (
        Path(__file__).parent.parent
        / "fixtures"
        / "etapa-7-request-v2.json"
    )
    schema_path = (
        Path(__file__).parents[2]
        / "schemas"
        / "generation-request.schema.json"
    )
    raw = fixture_path.read_bytes()
    payload = json.loads(raw.decode("utf-8"))
    schema = json.loads(schema_path.read_text(encoding="utf-8"))

    canonical_raw = _normalize_line_endings(raw)
    crlf_raw = canonical_raw.replace(b"\n", b"\r\n")
    expected_hash = (
        "a19f15fe28b6fa34c1b39d1bb6bcd4e42a32f43fe7737936cce44c034416cb9a"
    )
    assert hashlib.sha256(canonical_raw).hexdigest() == expected_hash
    assert hashlib.sha256(_normalize_line_endings(crlf_raw)).hexdigest() == expected_hash
    Draft202012Validator(
        schema, format_checker=FormatChecker()
    ).validate(payload)
    assert payload["schema_version"] == 2
    assert len(payload["members"]) == 16
    assert sum(member["can_driver"] for member in payload["members"]) == 14
    assert payload["expectations"]["scale"] == Q
    assert len(payload["expectations"]["daily_marginals"]) == 160
    assert len(payload["historical_services"]) == 7


def _normalize_line_endings(content: bytes) -> bytes:
    return content.replace(b"\r\n", b"\n").replace(b"\r", b"\n")


def _balanced_cells(scenario):
    problem = build_poc_problem(scenario)
    coordinates = set(problem.coordinates)
    cells = {}
    for service_date in problem.days:
        selected = None
        auxiliary = sorted(
            member_id
            for member_id, current_date, role in coordinates
            if current_date == service_date and role == "auxiliary"
        )
        drivers = sorted(
            member_id
            for member_id, current_date, role in coordinates
            if current_date == service_date and role == "driver"
        )
        for auxiliary_id in auxiliary:
            driver_id = next(
                (item for item in drivers if item != auxiliary_id), None
            )
            if driver_id is not None:
                selected = (auxiliary_id, driver_id)
                break
        assert selected is not None
        for member in scenario.members:
            for role in ("auxiliary", "driver"):
                assigned = (
                    member.id == selected[0]
                    if role == "auxiliary"
                    else member.id == selected[1]
                )
                cells[f"{member.id}/{service_date.isoformat()}/{role}"] = (
                    Q if assigned else 0
                )
    return {
        "integer_conversion": {
            "scale": scenario.expectation_scale,
            "integer_cells": cells,
        }
    }


@pytest.fixture(scope="module")
def e2e_report():
    return run_integration(build_demo_scenario())


def test_end_to_end_certifies_l2_and_emits_schema_valid_provisional_or_optimal_l1(
    e2e_report,
):
    report = e2e_report

    assert report["poc"]["status"] == "FULLY_CERTIFIED_NUMERICALLY"
    assert report["poc"]["all_phases_certified"] is True
    assert len(report["poc"]["phase_certificates"]) == 4
    assert all(
        phase["certified"] and phase["independent_validation"]["valid"]
        for phase in report["poc"]["phase_certificates"]
    )
    assert report["motor"]["status"] in {"OPTIMAL", "FEASIBLE"}
    assert report["operational_validation"]["valid"] is True
    assert len(report["participants"]) == 16
    assert len(report["period"]["dates"]) == 10
    assert len(report["justice_by_member"]) == 16
    assert report["request"]["expectations"]["scale"] == Q

    schema_dir = Path(__file__).parents[2] / "schemas"
    schema = json.loads(
        (schema_dir / "generation-request.schema.json").read_text(
            encoding="utf-8"
        )
    )
    Draft202012Validator(
        schema, format_checker=FormatChecker()
    ).validate(report["request"])
    result_schema = json.loads(
        (schema_dir / "generation-result.schema.json").read_text(
            encoding="utf-8"
        )
    )
    Draft202012Validator(
        result_schema, format_checker=FormatChecker()
    ).validate(report["motor"]["response"])

    if report["motor"]["status"] == "FEASIBLE":
        assert report["status"] == "PROVISIONAL_VALID_SCALE"
        assert report["motor"]["last_certified_phase"] < 5
    else:
        assert report["status"] == "FULLY_CERTIFIED_NUMERICALLY"
        assert all(
            value == "OPTIMAL"
            for value in report["motor"]["phase_statuses"].values()
        )
    assert all(value >= 0 for value in report["timings_seconds"].values())


def test_provisional_poc_blocks_engine_invocation():
    scenario = build_demo_scenario()
    engine_called = False

    def provisional_poc(problem, config, **kwargs):
        assert problem.scenario.id == scenario.id
        assert config.marginal_scale == Q
        assert kwargs["convert_after_certification"] is True
        return {
            "status": "PROVISIONAL",
            "all_phases_certified": False,
            "stopping_reason": "time_limit",
            "phase_certificates": [],
        }

    def engine(*args, **kwargs):
        nonlocal engine_called
        engine_called = True
        raise AssertionError(f"o motor não deve ser chamado: {args}, {kwargs}")

    report = run_integration(
        scenario,
        poc_runner=provisional_poc,
        engine_runner=engine,
    )

    assert report["status"] == "BLOCKED_POC_NOT_CERTIFIED"
    assert report["motor"]["status"] == "NOT_RUN"
    assert not engine_called


def test_certified_expectations_with_feasible_motor_are_provisional(e2e_report):
    if e2e_report["motor"]["status"] == "FEASIBLE":
        assert e2e_report["poc"]["status"] == "FULLY_CERTIFIED_NUMERICALLY"
        assert e2e_report["status"] == "PROVISIONAL_VALID_SCALE"
        assert e2e_report["motor"]["phase_statuses"]["functions_accumulated"] == "FEASIBLE"
        assert all(
            e2e_report["motor"]["phase_statuses"][phase] == "NOT_RUN"
            for phase in (
                "total_weekly",
                "functions_weekly",
                "spacing",
            )
        )
    else:
        assert e2e_report["motor"]["status"] == "OPTIMAL"


def test_inconsistent_member_id_in_conversion_is_rejected():
    with pytest.raises(IntegrationError, match="ID inexistente"):
        _decode_integer_cells(
            {"UNKNOWN/2026-10-01/auxiliary": Q},
            {"D01"},
            {date(2026, 10, 1)},
        )


def test_inconsistent_date_in_conversion_is_rejected():
    with pytest.raises(IntegrationError, match="fora do período"):
        _decode_integer_cells(
            {"D01/2026-10-11/auxiliary": Q},
            {"D01"},
            {date(2026, 10, 1)},
        )


def test_q_mismatch_is_rejected_before_running_poc():
    scenario = replace(build_demo_scenario(), expectation_scale=10**5)
    with pytest.raises(IntegrationError, match="Q incompatível"):
        run_integration(
            scenario,
            poc_runner=lambda *args, **kwargs: pytest.fail(
                f"PoC não deveria ser chamada: {args}, {kwargs}"
            ),
        )


def test_inconsistent_historical_baseline_is_rejected_by_motor_validator():
    scenario = build_demo_scenario()
    payload = _build_request_payload(scenario, _balanced_cells(scenario))
    payload["fairness_baseline"]["D01"]["expected_total"] = {
        "numerator": 0,
        "denominator": 1,
    }
    with pytest.raises(InputValidationError, match="soma exata"):
        load_request(payload)


def test_incomplete_or_invalid_integer_conversion_is_rejected():
    scenario = build_demo_scenario()
    poc_result = _balanced_cells(scenario)
    cells = poc_result["integer_conversion"]["integer_cells"]
    cells.pop(next(iter(cells)))
    with pytest.raises(IntegrationError, match="não cobre o contrato denso"):
        _build_request_payload(scenario, poc_result)


def test_vacation_and_return_are_mapped_to_both_components():
    scenario = build_demo_scenario(vacation=True)
    problem = build_poc_problem(scenario)
    member = next(item for item in problem.scenario.members if item.id == "A02")

    assert not is_eligible(problem.scenario, member, date(2026, 10, 4), "auxiliary")
    assert is_eligible(problem.scenario, member, date(2026, 10, 6), "auxiliary")
    assert any(item.member_id == "A02" for item in scenario.unavailabilities)


def test_mid_period_entrant_is_absent_before_entry_and_has_zero_baseline():
    scenario = build_demo_scenario(mid_period_entrant=True)
    problem = build_poc_problem(scenario)
    entrant = next(item for item in problem.scenario.members if item.id == "D15")

    assert not is_eligible(problem.scenario, entrant, date(2026, 10, 5), "driver")
    assert is_eligible(problem.scenario, entrant, date(2026, 10, 6), "driver")
    assert scenario.historical_expectations["D15"] == {
        "auxiliary": Fraction(),
        "driver": Fraction(),
    }


def test_actual_history_controls_rest_not_credited_member():
    scenario = build_demo_scenario()
    problem = build_poc_problem(scenario)
    actual_member = next(item for item in problem.scenario.members if item.id == "D02")

    assert not is_eligible(problem.scenario, actual_member, date(2026, 10, 1), "driver")
    assert is_eligible(problem.scenario, actual_member, date(2026, 10, 2), "driver")
    assert _historical_credits(scenario)["D01"]["driver"] == 1
    assert _historical_credits(scenario)["D02"]["driver"] == 0


def test_portal_simulation_uses_only_uuid_fictional_members_and_empty_history():
    payload = {
        "start_date": "2026-10-01",
        "end_date": "2026-10-10",
        "mode": "operational_provisional",
        "members": [
            {
                "id": f"00000000-0000-4000-8000-{index:012d}",
                "name": f"FICTÍCIO MILITAR {index}",
                "can_auxiliary": True,
                "can_driver": True,
                "entry_date": "2026-01-01",
            }
            for index in range(1, 5)
        ],
        "unavailabilities": [
            {
                "member_id": "00000000-0000-4000-8000-000000000001",
                "start_date": "2026-10-03",
                "end_date": "2026-10-04",
            }
        ],
    }

    scenario = build_portal_simulation_scenario(payload)

    assert len(scenario.members) == 4
    assert scenario.motor_mode == "operational_provisional"
    assert scenario.historical_services == ()
    assert all(
        values == {"auxiliary": Fraction(), "driver": Fraction()}
        for values in scenario.historical_expectations.values()
    )
    assert scenario.unavailabilities[0].member_id == scenario.members[0].id


def test_portal_simulation_rejects_nonfictional_and_non_uuid_members():
    payload = {
        "start_date": "2026-10-01",
        "end_date": "2026-10-10",
        "mode": "certified",
        "members": [
            {
                "id": "not-a-uuid",
                "name": "MILITAR REAL",
                "can_auxiliary": True,
                "can_driver": True,
                "entry_date": "2026-01-01",
            }
        ],
        "unavailabilities": [],
    }

    with pytest.raises(IntegrationError, match="UUID"):
        build_portal_simulation_scenario(payload)
    payload["members"][0]["id"] = "00000000-0000-4000-8000-000000000001"
    with pytest.raises(IntegrationError, match="FICTÍCIO"):
        build_portal_simulation_scenario(payload)


def test_credit_actual_and_expectation_are_separate_and_not_double_counted():
    scenario = build_demo_scenario()
    payload = _build_request_payload(scenario, _balanced_cells(scenario))
    request = load_request(payload)
    expected_new = expected_opportunities(request)
    baseline = request.fairness_baseline["D01"]

    first = request.historical_services[0]
    assert first.credit.member_id == "D01"
    assert first.actual.member_id == "D02"
    assert baseline.expected_auxiliary == 1
    assert request.fairness_baseline["A01"].expected_auxiliary == 2
    assert expected_new["D01"]["total"] == Fraction(
        sum(
            marginal.auxiliary_units + marginal.driver_units
            for marginal in request.daily_marginals
            if marginal.member_id == "D01"
        ),
        Q,
    )
    assert request.fairness_baseline["D01"].expected_total == (
        baseline.expected_auxiliary + baseline.expected_driver
    )


def test_converted_daily_marginals_conserve_q_and_are_dense():
    scenario = build_demo_scenario()
    payload = _build_request_payload(scenario, _balanced_cells(scenario))
    request = load_request(payload)
    assert len(request.daily_marginals) == 16 * 10
    for service_date in {item.date for item in request.daily_marginals}:
        assert sum(item.auxiliary_units for item in request.daily_marginals if item.date == service_date) == Q
        assert sum(item.driver_units for item in request.daily_marginals if item.date == service_date) == Q
        assert all(
            item.auxiliary_units + item.driver_units <= Q
            for item in request.daily_marginals
            if item.date == service_date
        )
