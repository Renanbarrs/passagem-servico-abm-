from __future__ import annotations

import json
from datetime import date
from fractions import Fraction
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker
from ortools.sat.python import cp_model

from abm_schedule_engine import generate_schedule, load_request
import abm_schedule_engine.solver as solver_module
from abm_schedule_engine.fairness import (
    build_fairness_report,
    expected_opportunities,
    weekly_expected_opportunities,
)
from abm_schedule_engine.serialization import result_to_dict

ENGINE_ROOT = Path(__file__).parents[1]
PHASES = (
    "total_accumulated",
    "functions_accumulated",
    "total_weekly",
    "functions_weekly",
    "spacing",
)


@pytest.mark.parametrize("phase", PHASES)
def test_each_phase_has_its_own_optimality_certificate(
    generation_request, phase
):
    result = generate_schedule(generation_request)

    assert result.solver["phase_statuses"][phase] == "OPTIMAL"
    assert result.solver["phase_results"][phase]["certified_optimum"] is not None


def test_all_five_phase_locks_match_the_final_schedule(generation_request):
    result = generate_schedule(generation_request)

    assert result.status == "OPTIMAL"
    scale = result.solver["objective_scale"]
    phase_objectives = (
        ("total_accumulated", "J1_total_accumulated", scale),
        ("functions_accumulated", "J2_functions_accumulated", scale),
        ("total_weekly", "J3_total_weekly", scale),
        ("functions_weekly", "J4_functions_weekly", scale),
        ("spacing", "P8", 1),
    )
    for phase, objective, objective_scale in phase_objectives:
        report = result.solver["phase_results"][phase]
        assert report["status"] == "OPTIMAL"
        assert report["candidate_objective"] == report["certified_optimum"]
        assert Fraction(report["certified_optimum"], objective_scale) == (
            result.objective[objective]
        )


def test_spacing_model_is_deferred_and_each_phase_uses_prior_solution_hint(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve
    phase_shapes = []

    def inspect_phase(self, model, *args, **kwargs):
        proto = model.Proto()
        phase_shapes.append(
            {
                "pair_vars": sum(
                    variable.name.startswith("close_pair_")
                    for variable in proto.variables
                ),
                "duty_vars": sum(
                    variable.name.startswith("duty_")
                    for variable in proto.variables
                ),
                "hint_vars": len(proto.solution_hint.vars),
            }
        )
        return original_solve(self, model, *args, **kwargs)

    monkeypatch.setattr(cp_model.CpSolver, "Solve", inspect_phase)
    result = generate_schedule(generation_request)

    assert result.status == "OPTIMAL"
    assert [shape["pair_vars"] for shape in phase_shapes[:4]] == [0, 0, 0, 0]
    assert [shape["duty_vars"] for shape in phase_shapes[:4]] == [0, 0, 0, 0]
    assert phase_shapes[4]["pair_vars"] > 0
    assert phase_shapes[4]["duty_vars"] > 0
    assert phase_shapes[0]["hint_vars"] == 0
    assert all(shape["hint_vars"] > 0 for shape in phase_shapes[1:])
    reports = result.solver["phase_results"]
    assert all(
        reports[phase]["spacing_pair_variables"] == 0 for phase in PHASES[:4]
    )
    assert all(reports[phase]["duty_variables"] == 0 for phase in PHASES[:4])
    assert reports["spacing"]["spacing_pair_variables"] > 0
    assert reports["spacing"]["duty_variables"] > 0
    assert all(
        reports[phase]["solution_hint_variables"] > 0 for phase in PHASES[1:]
    )


def test_deviation_domains_use_rest_compatible_assignment_upper_bounds(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve
    captured_domains = {}

    def inspect_first_phase(self, model, *args, **kwargs):
        if not captured_domains:
            captured_domains.update(
                {
                    variable.name: list(variable.domain)[-1]
                    for variable in model.Proto().variables
                    if variable.name.startswith("deviation_")
                }
            )
        return original_solve(self, model, *args, **kwargs)

    monkeypatch.setattr(cp_model.CpSolver, "Solve", inspect_first_phase)
    result = generate_schedule(generation_request)

    assert result.status == "OPTIMAL"
    assert len(captured_domains) == 24
    assert min(captured_domains.values()) >= 0
    assert max(captured_domains.values()) <= 3_000_000
    assert max(captured_domains.values()) > 0
    assert result.solver["phase_results"]["total_accumulated"][
        "accumulated_deviation_domain_upper_max"
    ] <= 3_000_000


def test_max_rest_compatible_count_respects_historical_rest():
    dates = {
        date(2026, 10, day)
        for day in range(1, 11)
    }

    assert solver_module._maximum_rest_compatible_count(
        dates,
        {date(2026, 9, 28)},
    ) == 3
    assert solver_module._maximum_rest_compatible_count(
        {date(2026, 10, 1)},
        {date(2026, 9, 27)},
    ) == 1
    assert solver_module._maximum_rest_compatible_count(
        {date(2026, 10, 1)},
        {date(2026, 9, 28)},
    ) == 0


def _assert_operationally_valid(request, result):
    days = {
        marginal.date for marginal in request.daily_marginals
    }
    expected_slots = {(service_date, role) for service_date in days for role in ("auxiliary", "driver")}
    assignments = {(item.date, item.role): item for item in result.assignments}
    assert set(assignments) == expected_slots
    assert len(result.assignments) == len(expected_slots)

    members = {member.id: member for member in request.members}
    dates_by_member = {member_id: [] for member_id in members}
    member_days = set()
    for item in result.assignments:
        member = members[item.member_id]
        assert (item.date, item.member_id) not in member_days
        member_days.add((item.date, item.member_id))
        assert member.active
        assert member.entry_date <= item.date
        assert (
            member.can_auxiliary if item.role == "auxiliary" else member.can_driver
        )
        assert not any(
            unavailable.member_id == item.member_id
            and unavailable.start_date <= item.date <= unavailable.end_date
            for unavailable in request.unavailabilities
        )
        dates_by_member[item.member_id].append(item.date)

    actual_dates = {member_id: [] for member_id in members}
    for service in request.historical_services:
        actual_dates[service.actual.member_id].append(service.actual.date)
    for member_id, generated_dates in dates_by_member.items():
        ordered_dates = sorted(generated_dates)
        assert all(
            (later - earlier).days >= 4
            for earlier, later in zip(ordered_dates, ordered_dates[1:])
        )
        assert all(
            abs((new_date - actual_date).days) >= 4
            for new_date in generated_dates
            for actual_date in actual_dates[member_id]
        )


def test_total_accumulated_priority_beats_a_better_function_distribution(
    request_payload,
):
    scale = 12
    service_date = date(2026, 10, 1)
    request_payload["period"] = {
        "start_date": service_date.isoformat(),
        "end_date": service_date.isoformat(),
    }
    request_payload["members"] = request_payload["members"][:5]
    for index, member in enumerate(request_payload["members"]):
        member["active"] = index in {0, 3, 4}
        member["can_auxiliary"] = index in {0, 3, 4}
        member["can_driver"] = index in {0, 3}
    request_payload["unavailabilities"] = []
    auxiliary_baseline = (0, 4, 27, 0, 3)
    driver_baseline = (5, 13, 17, 10, 4)
    request_payload["fairness_baseline"] = {
        f"member-{index + 1:02}": {
            "expected_total": {
                "numerator": auxiliary_baseline[index] + driver_baseline[index],
                "denominator": scale,
            },
            "expected_auxiliary": {
                "numerator": auxiliary_baseline[index],
                "denominator": scale,
            },
            "expected_driver": {
                "numerator": driver_baseline[index],
                "denominator": scale,
            },
        }
        for index in range(5)
    }
    request_payload["expectations"] = {
        "scale": scale,
        "daily_marginals": [
            {
                "date": service_date.isoformat(),
                "member_id": f"member-{index + 1:02}",
                "auxiliary_units": (2, 0, 0, 6, 4)[index],
                "driver_units": (7, 0, 0, 5, 0)[index],
            }
            for index in range(5)
        ],
    }

    request = load_request(request_payload)
    result = generate_schedule(request)

    assert result.status == "OPTIMAL"
    assert result.objective["J1_total_accumulated"] == Fraction(83, 12)
    assert result.objective["J2_functions_accumulated"] == Fraction(95, 12)
    _, alternative_objective = build_fairness_report(
        request,
        [
            (service_date, "auxiliary", "member-05"),
            (service_date, "driver", "member-01"),
        ],
        expected_opportunities(request),
        weekly_expected_opportunities(request),
    )
    assert alternative_objective["total"] > result.objective["J1_total_accumulated"]
    assert alternative_objective["functions"] < result.objective["J2_functions_accumulated"]


def test_accumulated_function_lock_prevents_weekly_improvement_from_worsening_it(
    request_payload,
):
    scale = 12
    service_date = date(2026, 10, 5)
    request_payload["period"] = {
        "start_date": service_date.isoformat(),
        "end_date": service_date.isoformat(),
    }
    auxiliary_units = (7, 3, 1, 1, 0, 0, 0, 0)
    driver_units = (2, 3, 3, 4, 0, 0, 0, 0)
    auxiliary_baseline = (37, 0, 0, 15, 0, 0, 0, 0)
    driver_baseline = (7, 8, 37, 13, 0, 0, 0, 0)
    request_payload["fairness_baseline"] = {
        f"member-{index + 1:02}": {
            "expected_total": {
                "numerator": auxiliary_baseline[index] + driver_baseline[index],
                "denominator": scale,
            },
            "expected_auxiliary": {
                "numerator": auxiliary_baseline[index],
                "denominator": scale,
            },
            "expected_driver": {
                "numerator": driver_baseline[index],
                "denominator": scale,
            },
        }
        for index in range(8)
    }
    request_payload["expectations"] = {
        "scale": scale,
        "daily_marginals": [
            {
                "date": service_date.isoformat(),
                "member_id": f"member-{index + 1:02}",
                "auxiliary_units": auxiliary_units[index],
                "driver_units": driver_units[index],
            }
            for index in range(8)
        ],
    }

    request = load_request(request_payload)
    result = generate_schedule(request)

    assert result.status == "OPTIMAL"
    assert result.objective["J1_total_accumulated"] == Fraction(117, 12)
    assert result.objective["J2_functions_accumulated"] == Fraction(117, 12)
    assert result.objective["J3_total_weekly"] == Fraction(20, 12)
    _, alternative_objective = build_fairness_report(
        request,
        [
            (service_date, "auxiliary", "member-01"),
            (service_date, "driver", "member-02"),
        ],
        expected_opportunities(request),
        weekly_expected_opportunities(request),
    )
    assert alternative_objective["total"] == result.objective["J1_total_accumulated"]
    assert alternative_objective["functions"] > result.objective["J2_functions_accumulated"]
    assert alternative_objective["weekly_total"] < result.objective["J3_total_weekly"]


def test_civil_week_boundaries_and_partial_weeks_are_derived_from_daily_input(
    request_payload, refresh_expectations
):
    request_payload["period"] = {
        "start_date": "2026-11-01",
        "end_date": "2026-11-02",
    }
    refresh_expectations(request_payload)
    request = load_request(request_payload)

    weekly = weekly_expected_opportunities(request)
    assert set(weekly) == {date(2026, 10, 26), date(2026, 11, 2)}
    for week_start, members in weekly.items():
        assert sum(
            values["auxiliary"] for values in members.values()
        ) == 1
        assert sum(values["driver"] for values in members.values()) == 1
        assert all(
            values["total"] == values["auxiliary"] + values["driver"]
            for values in members.values()
        )


def test_expectations_are_not_given_a_return_from_leave_bonus(
    request_payload, refresh_expectations
):
    request_payload["unavailabilities"] = [
        {
            "member_id": "member-02",
            "start_date": "2026-10-01",
            "end_date": "2026-10-05",
            "kind": "vacation",
            "notes": "Férias fictícias",
        }
    ]
    refresh_expectations(request_payload)
    request = load_request(request_payload)

    expected = expected_opportunities(request)
    rows = {
        item.date: item
        for item in request.daily_marginals
        if item.member_id == "member-02"
    }
    assert rows[date(2026, 10, 1)].auxiliary_units == 0
    assert rows[date(2026, 10, 6)].auxiliary_units > 0
    assert expected["member-02"]["total"] == (
        expected["member-02"]["auxiliary"]
        + expected["member-02"]["driver"]
    )


def test_feasible_phase_stops_lexicographic_sequence_and_is_provisional(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve

    def solve_as_feasible(self, model, *args, **kwargs):
        original_solve(self, model, *args, **kwargs)
        return cp_model.FEASIBLE

    monkeypatch.setattr(cp_model.CpSolver, "Solve", solve_as_feasible)
    result = generate_schedule(generation_request)

    assert result.status == "FEASIBLE"
    assert result.assignments
    _assert_operationally_valid(generation_request, result)
    assert result.solver["phase_statuses"]["total_accumulated"] == "FEASIBLE"
    assert all(
        result.solver["phase_statuses"][phase] == "NOT_RUN"
        for phase in PHASES[1:]
    )
    assert result.solver["last_certified_phase"] == 0


def test_feasible_second_phase_preserves_first_optimum_and_stops(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve
    calls = 0

    def feasible_second_phase(self, model, *args, **kwargs):
        nonlocal calls
        calls += 1
        original_solve(self, model, *args, **kwargs)
        if calls == 2:
            return cp_model.FEASIBLE
        return cp_model.OPTIMAL

    monkeypatch.setattr(cp_model.CpSolver, "Solve", feasible_second_phase)
    result = generate_schedule(generation_request)

    assert result.status == "FEASIBLE"
    assert result.assignments
    _assert_operationally_valid(generation_request, result)
    assert result.solver["phase_statuses"]["total_accumulated"] == "OPTIMAL"
    assert result.solver["phase_statuses"]["functions_accumulated"] == "FEASIBLE"
    assert all(
        result.solver["phase_statuses"][phase] == "NOT_RUN"
        for phase in PHASES[2:]
    )
    assert result.solver["last_certified_phase"] == 1
    assert result.solver["phase_results"]["total_accumulated"][
        "certified_optimum"
    ] == result.solver["phase_results"]["total_accumulated"][
        "candidate_objective"
    ]
    assert result.objective["J1_total_accumulated"] == Fraction(
        result.solver["phase_results"]["total_accumulated"]["certified_optimum"],
        result.solver["objective_scale"],
    )


def test_operational_mode_improves_lower_phases_without_claiming_certification(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve
    calls = 0

    def feasible_second_phase(self, model, *args, **kwargs):
        nonlocal calls
        calls += 1
        status = original_solve(self, model, *args, **kwargs)
        if calls == 2:
            return cp_model.FEASIBLE
        return status

    monkeypatch.setattr(cp_model.CpSolver, "Solve", feasible_second_phase)
    result = generate_schedule(
        generation_request,
        mode="operational_provisional",
        operational_time_seconds=5.0,
    )

    assert result.status == "FEASIBLE"
    assert result.solver["operational_mode"] == "operational_provisional"
    assert result.solver["last_certified_phase"] == 1
    assert result.solver["phase_statuses"]["total_accumulated"] == "OPTIMAL"
    assert result.solver["phase_statuses"]["functions_accumulated"] == "FEASIBLE"
    assert all(
        result.solver["phase_statuses"][phase] == "NOT_RUN"
        for phase in PHASES[2:]
    )
    assert result.solver["heuristic_phase_statuses"]["total_weekly"] in {
        "HEURISTIC_OPTIMAL",
        "HEURISTIC_FEASIBLE",
    }
    assert result.solver["heuristic_phase_statuses"]["functions_weekly"] in {
        "HEURISTIC_OPTIMAL",
        "HEURISTIC_FEASIBLE",
    }
    assert result.solver["heuristic_phase_statuses"]["spacing"] in {
        "HEURISTIC_OPTIMAL",
        "HEURISTIC_FEASIBLE",
    }
    _assert_operationally_valid(generation_request, result)

    scale = result.solver["objective_scale"]
    j1_candidate = result.solver["phase_results"]["total_accumulated"][
        "candidate_objective"
    ]
    j2_incumbent = result.solver["phase_results"]["functions_accumulated"][
        "candidate_objective"
    ]
    assert result.objective["J1_total_accumulated"] == Fraction(j1_candidate, scale)
    assert result.objective["J2_functions_accumulated"] * scale <= j2_incumbent
    for phase, objective, objective_scale in (
        ("total_weekly", "J3_total_weekly", scale),
        ("functions_weekly", "J4_functions_weekly", scale),
        ("spacing", "P8", 1),
    ):
        report = result.solver["heuristic_phase_results"][phase]
        assert report["certified_optimum"] is None
        assert report["status"].startswith("HEURISTIC_")
        assert report["final_schedule_objective"] == int(
            result.objective[objective] * objective_scale
        )
        for earlier_phase, ceiling in report[
            "prior_phase_objective_ceilings"
        ].items():
            earlier_scale = 1 if earlier_phase == "spacing" else scale
            earlier_name = {
                "total_accumulated": "J1_total_accumulated",
                "functions_accumulated": "J2_functions_accumulated",
                "total_weekly": "J3_total_weekly",
                "functions_weekly": "J4_functions_weekly",
                "spacing": "P8",
            }[earlier_phase]
            assert (
                result.objective[earlier_name] * earlier_scale <= ceiling
            )

    result_schema = json.loads(
        (ENGINE_ROOT / "schemas" / "generation-result.schema.json").read_text(
            encoding="utf-8"
        )
    )
    Draft202012Validator(
        result_schema, format_checker=FormatChecker()
    ).validate(result_to_dict(result))


def test_unknown_heuristic_phase_falls_back_to_last_valid_schedule(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve
    calls = 0
    phase_two_assignments: set[str] = set()

    def unknown_first_heuristic(self, model, *args, **kwargs):
        nonlocal calls
        calls += 1
        status = original_solve(self, model, *args, **kwargs)
        if calls == 2:
            phase_two_assignments.update(
                variable.name
                for index, variable in enumerate(model.Proto().variables)
                if variable.name.startswith("x_")
                and self.Value(model.GetIntVarFromProtoIndex(index))
            )
            return cp_model.FEASIBLE
        if calls == 3:
            return cp_model.UNKNOWN
        return status

    monkeypatch.setattr(cp_model.CpSolver, "Solve", unknown_first_heuristic)
    result = generate_schedule(
        generation_request,
        mode="operational_provisional",
        operational_time_seconds=5.0,
    )

    actual_assignments = {
        f"x_{item.member_id}_{item.date.isoformat()}_{item.role}"
        for item in result.assignments
    }
    assert result.solver["heuristic_phase_statuses"]["total_weekly"] == (
        "HEURISTIC_UNKNOWN"
    )
    assert result.solver["heuristic_phase_statuses"]["functions_weekly"] == "NOT_RUN"
    assert result.solver["heuristic_phase_statuses"]["spacing"] == "NOT_RUN"
    assert actual_assignments == phase_two_assignments
    _assert_operationally_valid(generation_request, result)


def test_global_time_limit_before_first_phase_returns_unknown(
    generation_request, monkeypatch
):
    clock_values = iter((0.0, 0.0, 0.0))
    monkeypatch.setattr(
        solver_module,
        "monotonic",
        lambda: next(clock_values, 2.0),
    )

    result = generate_schedule(generation_request, max_time_seconds=1.0)

    assert result.status == "UNKNOWN"
    assert result.assignments == ()
    assert result.solver["last_certified_phase"] == 0
    assert result.solver["phase_statuses"]["total_accumulated"] == "NOT_RUN"
    assert any("limite global" in warning for warning in result.warnings)
    result_schema = json.loads(
        (ENGINE_ROOT / "schemas" / "generation-result.schema.json").read_text(
            encoding="utf-8"
        )
    )
    Draft202012Validator(
        result_schema, format_checker=FormatChecker()
    ).validate(result_to_dict(result))


def test_unknown_first_phase_returns_no_schedule(generation_request, monkeypatch):
    original_solve = cp_model.CpSolver.Solve

    def solve_as_unknown(self, model, *args, **kwargs):
        original_solve(self, model, *args, **kwargs)
        return cp_model.UNKNOWN

    monkeypatch.setattr(
        cp_model.CpSolver,
        "Solve",
        solve_as_unknown,
    )

    result = generate_schedule(generation_request)

    assert result.status == "UNKNOWN"
    assert result.assignments == ()
    assert result.solver["phase_statuses"]["total_accumulated"] == "UNKNOWN"
    assert result.solver["last_certified_phase"] == 0


def test_unknown_later_phase_keeps_prior_valid_schedule_provisional(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve
    calls = 0

    def unknown_second_phase(self, model, *args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            original_solve(self, model, *args, **kwargs)
            return cp_model.UNKNOWN
        return original_solve(self, model, *args, **kwargs)

    monkeypatch.setattr(cp_model.CpSolver, "Solve", unknown_second_phase)
    result = generate_schedule(generation_request)

    assert result.status == "FEASIBLE"
    assert result.assignments
    _assert_operationally_valid(generation_request, result)
    assert result.solver["phase_statuses"]["total_accumulated"] == "OPTIMAL"
    assert result.solver["phase_statuses"]["functions_accumulated"] == "UNKNOWN"
    assert result.solver["last_certified_phase"] == 1
    assert result.objective["J1_total_accumulated"] == Fraction(
        result.solver["phase_results"]["total_accumulated"]["certified_optimum"],
        result.solver["objective_scale"],
    )
    assert all(
        result.solver["phase_statuses"][phase] == "NOT_RUN"
        for phase in PHASES[2:]
    )
    result_schema = json.loads(
        (ENGINE_ROOT / "schemas" / "generation-result.schema.json").read_text(
            encoding="utf-8"
        )
    )
    Draft202012Validator(
        result_schema, format_checker=FormatChecker()
    ).validate(result_to_dict(result))


def test_infeasible_phase_returns_diagnostic_and_no_partial_scale(
    generation_request, monkeypatch
):
    original_solve = cp_model.CpSolver.Solve

    def solve_as_infeasible(self, model, *args, **kwargs):
        original_solve(self, model, *args, **kwargs)
        return cp_model.INFEASIBLE

    monkeypatch.setattr(
        cp_model.CpSolver,
        "Solve",
        solve_as_infeasible,
    )

    result = generate_schedule(generation_request)

    assert result.status == "INFEASIBLE"
    assert result.assignments == ()
    assert any("provou inviabilidade" in item for item in result.diagnostics)


def test_cli_result_validates_against_json_schema(generation_request):
    request_schema = json.loads(
        (ENGINE_ROOT / "schemas" / "generation-request.schema.json").read_text(
            encoding="utf-8"
        )
    )
    result_schema = json.loads(
        (ENGINE_ROOT / "schemas" / "generation-result.schema.json").read_text(
            encoding="utf-8"
        )
    )
    result = result_to_dict(generate_schedule(generation_request))

    Draft202012Validator(
        request_schema, format_checker=FormatChecker()
    ).validate(_request_to_payload(generation_request))
    Draft202012Validator(
        result_schema, format_checker=FormatChecker()
    ).validate(result)


def _request_to_payload(request):
    return {
        "schema_version": 2,
        "period": {
            "start_date": request.period.start_date.isoformat(),
            "end_date": request.period.end_date.isoformat(),
        },
        "members": [
            {
                "id": member.id,
                "name": member.name,
                "active": member.active,
                "can_auxiliary": member.can_auxiliary,
                "can_driver": member.can_driver,
                "entry_date": member.entry_date.isoformat(),
            }
            for member in request.members
        ],
        "unavailabilities": [
            {
                "member_id": item.member_id,
                "start_date": item.start_date.isoformat(),
                "end_date": item.end_date.isoformat(),
                "kind": item.kind,
                "notes": item.notes,
            }
            for item in request.unavailabilities
        ],
        "fairness_baseline": {
            member_id: {
                "expected_total": {
                    "numerator": baseline.expected_total.numerator,
                    "denominator": baseline.expected_total.denominator,
                },
                "expected_auxiliary": {
                    "numerator": baseline.expected_auxiliary.numerator,
                    "denominator": baseline.expected_auxiliary.denominator,
                },
                "expected_driver": {
                    "numerator": baseline.expected_driver.numerator,
                    "denominator": baseline.expected_driver.denominator,
                },
            }
            for member_id, baseline in request.fairness_baseline.items()
        },
        "historical_services": [],
        "expectations": {
            "scale": request.expectation_scale,
            "daily_marginals": [
                {
                    "date": marginal.date.isoformat(),
                    "member_id": marginal.member_id,
                    "auxiliary_units": marginal.auxiliary_units,
                    "driver_units": marginal.driver_units,
                }
                for marginal in request.daily_marginals
            ],
        },
    }
