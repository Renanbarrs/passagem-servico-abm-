from datetime import date, timedelta
from fractions import Fraction
from types import SimpleNamespace

import integration.continuity as continuity
import pytest
from integration.adapter import IntegrationError, IntegrationScenario
from integration.continuity import (
    PeriodExecution,
    ServiceChange,
    SimulationLedger,
    SimulatedService,
    build_continuity_fixture,
    run_continuity_simulation,
)


def make_scenario(
    start: date,
    with_changes: bool = False,
    period_offset: int = 0,
) -> IntegrationScenario:
    members, unavailabilities = build_continuity_fixture(start, with_changes)
    period_start = start + timedelta(days=period_offset)
    period_end = period_start + timedelta(days=9)
    participants = tuple(member for member in members if member.entry_date <= period_end)
    return IntegrationScenario(
        id=f"test-{period_start.isoformat()}",
        start_date=period_start,
        end_date=period_end,
        members=participants,
        historical_services=(),
        historical_expectations={
            member.id: {role: Fraction() for role in continuity.ROLES}
            for member in participants
        },
        unavailabilities=tuple(
            item for item in unavailabilities
            if item.member_id in {member.id for member in participants}
        ),
    )


def make_services(scenario: IntegrationScenario, day_offset: int = 0) -> tuple[SimulatedService, ...]:
    services = []
    for day_index in range(10):
        service_date = scenario.start_date + timedelta(days=day_index)
        auxiliary_id = f"00000000-0000-4000-8000-{(day_offset + day_index) % 6 + 1:012d}"
        driver_id = f"00000000-0000-4000-8000-{(day_offset + day_index) % 8 + 7:012d}"
        services.extend(
            (
                SimulatedService(service_date, "auxiliary", auxiliary_id, auxiliary_id, auxiliary_id),
                SimulatedService(service_date, "driver", driver_id, driver_id, driver_id),
            )
        )
    return tuple(services)


def test_service_changes_keep_credit_and_execution_semantics_distinct():
    scenario = make_scenario(date(2026, 11, 13))
    original_services = make_services(scenario)
    first_auxiliary = original_services[0]
    second_auxiliary = next(
        service for service in original_services
        if service.role == "auxiliary" and service.date == scenario.start_date + timedelta(days=1)
    )
    replacement_id = "00000000-0000-4000-8000-000000000006"

    sale = PeriodExecution(scenario, original_services)
    sale.apply(ServiceChange("sale-1", "sale", first_auxiliary.slot_id, replacement_id=replacement_id))
    sold = next(service for service in sale.services if service.slot_id == first_auxiliary.slot_id)
    assert (sold.credit_id, sold.actual_id) == (first_auxiliary.designated_id, replacement_id)

    swap = PeriodExecution(scenario, original_services)
    swap.apply(
        ServiceChange(
            "swap-1", "swap", first_auxiliary.slot_id,
            other_slot_id=second_auxiliary.slot_id,
        )
    )
    swapped = {service.slot_id: service for service in swap.services}
    assert swapped[first_auxiliary.slot_id].credit_id == first_auxiliary.designated_id
    assert swapped[first_auxiliary.slot_id].actual_id == second_auxiliary.actual_id
    assert swapped[second_auxiliary.slot_id].credit_id == second_auxiliary.designated_id
    assert swapped[second_auxiliary.slot_id].actual_id == first_auxiliary.actual_id

    medical = PeriodExecution(scenario, original_services)
    medical.apply(
        ServiceChange(
            "medical-1", "medical", first_auxiliary.slot_id,
            replacement_id=replacement_id,
        )
    )
    replaced = next(service for service in medical.services if service.slot_id == first_auxiliary.slot_id)
    assert (replaced.credit_id, replaced.actual_id) == (replacement_id, replacement_id)
    assert medical.apply(
        ServiceChange(
            "medical-1", "medical", first_auxiliary.slot_id,
            replacement_id=replacement_id,
        )
    ) is False


def test_service_changes_reject_unavailable_and_not_yet_entered_replacements():
    base = date(2026, 11, 13)
    scenario = make_scenario(base, with_changes=True, period_offset=10)
    first_auxiliary = next(
        service for service in make_services(scenario, day_offset=10)
        if service.role == "auxiliary" and service.date == scenario.start_date
    )
    unavailable_id = "00000000-0000-4000-8000-000000000002"
    entrant_id = "00000000-0000-4000-8000-000000000017"

    unavailable = PeriodExecution(scenario, make_services(scenario, day_offset=10))
    with pytest.raises(IntegrationError, match="viola habilita"):
        unavailable.apply(
            ServiceChange(
                "sale-unavailable", "sale", first_auxiliary.slot_id,
                replacement_id=unavailable_id,
            )
        )

    before_entry = PeriodExecution(scenario, make_services(scenario, day_offset=10))
    with pytest.raises(IntegrationError, match="ingresso"):
        before_entry.apply(
            ServiceChange(
                "medical-before-entry", "medical", first_auxiliary.slot_id,
                replacement_id=entrant_id,
            )
        )


def test_ledger_closure_is_idempotent_and_rejects_replayed_changed_input():
    scenario = make_scenario(date(2026, 11, 13))
    services = make_services(scenario)
    execution = PeriodExecution(scenario, services)
    expectations = {
        member.id: {
            "auxiliary": Fraction(10, 16),
            "driver": Fraction(10, 14) if member.can_driver else Fraction(),
        }
        for member in scenario.members
    }
    ledger = SimulationLedger(scenario.members, scenario.start_date)

    assert ledger.close(execution, expectations)
    final_hash = ledger.state_hash()
    assert not ledger.close(execution, expectations)
    assert ledger.state_hash() == final_hash
    assert sum(row["credits"]["total"] for row in ledger.balances()) == 20
    assert sum(row["executed"]["total"] for row in ledger.balances()) == 20

    changed = dict(expectations)
    first_id = next(iter(changed))
    changed[first_id] = {"auxiliary": Fraction(9, 16), "driver": Fraction(10, 14)}
    try:
        ledger.close(execution, changed)
    except continuity.IntegrationError as error:
        assert "outro conteúdo" in str(error)
    else:
        raise AssertionError("Repetir com outro conteúdo deve ser rejeitado.")


def test_three_periods_transport_history_and_blocked_period_is_atomic(monkeypatch):
    scenarios = []
    call_index = 0

    def fake_load_request(_payload):
        scenario = scenarios[-1]
        return SimpleNamespace(
            period=SimpleNamespace(
                start_date=scenario.start_date,
                end_date=scenario.end_date,
            ),
            members=scenario.members,
        )

    def fake_expected_opportunities(request):
        drivers = sum(member.can_driver for member in request.members)
        return {
            member.id: {
                "auxiliary": Fraction(10, len(request.members)),
                "driver": Fraction(10, drivers) if member.can_driver else Fraction(),
            }
            for member in request.members
        }

    monkeypatch.setattr(continuity, "load_request", fake_load_request)
    monkeypatch.setattr(continuity, "expected_opportunities", fake_expected_opportunities)

    def runner(scenario):
        nonlocal call_index
        scenarios.append(scenario)
        current = call_index
        call_index += 1
        if current == 2:
            return {
                "status": "BLOCKED_POC_NOT_CERTIFIED",
                "poc": {"status": "PROVISIONAL"},
                "motor": {"status": "NOT_RUN", "response": {}},
                "operational_validation": {"valid": False},
                "diagnostics": ["A PoC fictícia não certificou a quarta fase."],
            }

        services = make_services(scenario, day_offset=current * 10)
        days = [
            {
                "date": service_date.isoformat(),
                "auxiliary": {
                    "member_id": next(
                        service.designated_id for service in services
                        if service.date == service_date and service.role == "auxiliary"
                    )
                },
                "driver": {
                    "member_id": next(
                        service.designated_id for service in services
                        if service.date == service_date and service.role == "driver"
                    )
                },
            }
            for service_date in (
                scenario.start_date + timedelta(days=index) for index in range(10)
            )
        ]
        return {
            "status": "PROVISIONAL_VALID_SCALE",
            "poc": {"status": "FULLY_CERTIFIED_NUMERICALLY"},
            "motor": {
                "status": "FEASIBLE",
                "last_certified_phase": 0,
                "response": {"days": days, "warnings": []},
            },
            "request": {},
            "operational_validation": {"valid": True},
            "diagnostics": [],
        }

    report = run_continuity_simulation(
        {
            "start_date": "2026-11-13",
            "mode": "operational_provisional",
            "scenario": "standard",
        },
        runner=runner,
    )

    assert report["status"] == "STOPPED"
    assert report["closedPeriods"] == 2
    assert [len(scenario.historical_services) for scenario in scenarios] == [0, 20, 40]
    assert scenarios[1].historical_expectations[scenarios[1].members[0].id]["auxiliary"] == Fraction(10, 16)
    assert scenarios[2].historical_expectations[scenarios[2].members[0].id]["auxiliary"] == Fraction(20, 16)
    first, second, blocked = report["periods"]
    assert first["status"] == second["status"] == "CLOSED"
    assert first["masterSolverTolerance"] == second["masterSolverTolerance"] == 1e-8
    assert first["certificationGapTolerance"] == second["certificationGapTolerance"] == 5e-5
    assert second["inputHash"] == first["outputHash"]
    assert blocked["status"] == "BLOCKED"
    assert blocked["inputHash"] == blocked["outputHash"] == second["outputHash"]
    assert blocked["before"] == blocked["after"] == second["after"]
    assert blocked["services"] == []
    assert all(period["duplicateCloseIgnored"] for period in report["periods"][:2])
