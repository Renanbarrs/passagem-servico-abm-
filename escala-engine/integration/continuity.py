"""Three consecutive, fictitious periods. No database or publication effects."""
from __future__ import annotations

from dataclasses import asdict, dataclass, replace
from datetime import date, timedelta
from fractions import Fraction
from hashlib import sha256
import json
from time import perf_counter
from typing import Any, Callable, Mapping

from abm_schedule_engine import load_request
from abm_schedule_engine.fairness import expected_opportunities
from integration.adapter import (
    ROLES, HistoricalServiceInput, HistoricalSide, IntegrationError,
    IntegrationScenario, ScenarioMember, ScenarioUnavailability, run_integration,
)
from fairness_poc.__main__ import InfeasibleScheduleError
from fairness_poc.four_phase import FourPhaseConfig


def fraction_json(value: Fraction) -> dict[str, int]:
    return {"numerator": value.numerator, "denominator": value.denominator}


def digest(value: Any) -> str:
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode()).hexdigest()


@dataclass(frozen=True)
class SimulatedService:
    date: date
    role: str
    designated_id: str
    credit_id: str
    actual_id: str

    @property
    def slot_id(self) -> str:
        return f"{self.date.isoformat()}/{self.role}"

    def json(self) -> dict[str, str]:
        return {"slotId": self.slot_id, "date": self.date.isoformat(), "role": self.role,
                "designatedId": self.designated_id, "creditId": self.credit_id,
                "actualId": self.actual_id}

    def historical(self) -> HistoricalServiceInput:
        return HistoricalServiceInput(
            HistoricalSide(self.credit_id, self.date, self.role),
            HistoricalSide(self.actual_id, self.date, self.role),
        )


@dataclass(frozen=True)
class ServiceChange:
    id: str
    kind: str
    slot_id: str
    replacement_id: str = ""
    other_slot_id: str = ""


def validate_services(
    scenario: IntegrationScenario, services: tuple[SimulatedService, ...],
) -> None:
    expected_slots = {(scenario.start_date + timedelta(days=i), role)
                      for i in range(10) for role in ROLES}
    if len(services) != 20 or {(s.date, s.role) for s in services} != expected_slots:
        raise IntegrationError("O encerramento exige exatamente vinte vagas da dezena.")
    members = {member.id: member for member in scenario.members}
    credit_days: set[tuple[str, date]] = set()
    actual_dates: dict[str, list[date]] = {member.id: [] for member in scenario.members}
    for history in scenario.historical_services:
        actual_dates[history.actual.member_id].append(history.actual.date)
    for service in services:
        for member_id in (service.designated_id, service.credit_id, service.actual_id):
            if member_id not in members or members[member_id].entry_date > service.date:
                raise IntegrationError("Participante desconhecido ou anterior ao ingresso.")
        credited = (service.credit_id, service.date)
        if credited in credit_days:
            raise IntegrationError("Um militar recebeu dois créditos na mesma data.")
        credit_days.add(credited)
        member = members[service.actual_id]
        if (not member.active or not getattr(member, f"can_{service.role}") or
            any(item.member_id == member.id and item.start_date <= service.date <= item.end_date
                for item in scenario.unavailabilities)):
            raise IntegrationError("A execução simulada viola habilitação ou indisponibilidade.")
        if any(abs((service.date - prior).days) < 4 for prior in actual_dates[member.id]):
            raise IntegrationError("A execução simulada viola o descanso de quatro dias.")
        actual_dates[member.id].append(service.date)


class PeriodExecution:
    def __init__(self, scenario: IntegrationScenario, services: tuple[SimulatedService, ...]):
        validate_services(scenario, services)
        self.scenario = scenario
        self.services = services
        self.events: dict[str, ServiceChange] = {}

    def apply(self, change: ServiceChange) -> bool:
        if not change.id:
            raise IntegrationError("A alteração precisa de identificador estável.")
        if change.id in self.events:
            if self.events[change.id] != change:
                raise IntegrationError("Identificador de alteração reutilizado com outro conteúdo.")
            return False
        slots = {service.slot_id: service for service in self.services}
        if change.slot_id not in slots:
            raise IntegrationError("Vaga da alteração inexistente.")
        original = slots[change.slot_id]
        if change.kind in {"sale", "medical"}:
            if not change.replacement_id or change.replacement_id == original.actual_id:
                raise IntegrationError("Selecione outro executor para a substituição.")
            slots[change.slot_id] = replace(
                original, actual_id=change.replacement_id,
                credit_id=change.replacement_id if change.kind == "medical" else original.credit_id,
            )
        elif change.kind == "swap":
            if change.other_slot_id not in slots or change.other_slot_id == change.slot_id:
                raise IntegrationError("A permuta exige duas vagas distintas.")
            other = slots[change.other_slot_id]
            if original.actual_id == other.actual_id:
                raise IntegrationError("A permuta exige dois militares distintos.")
            slots[change.slot_id] = replace(original, actual_id=other.actual_id)
            slots[change.other_slot_id] = replace(other, actual_id=original.actual_id)
        else:
            raise IntegrationError("Tipo de alteração simulada desconhecido.")
        updated = tuple(slots.values())
        validate_services(self.scenario, updated)
        self.services = updated
        self.events[change.id] = change
        return True


class SimulationLedger:
    """Exact B and separate credit/actual history; atomic, idempotent closures."""
    def __init__(self, members: tuple[ScenarioMember, ...], start_date: date):
        self.members = members
        self.next_date = start_date
        self.expectations = {m.id: {role: Fraction() for role in ROLES} for m in members}
        self.history: tuple[HistoricalServiceInput, ...] = ()
        self.closures: dict[str, str] = {}

    def balances(self) -> list[dict[str, Any]]:
        rows = []
        for member in self.members:
            expected = dict(self.expectations[member.id])
            expected["total"] = sum(expected.values(), Fraction())
            credit = {role: sum(h.credit.member_id == member.id and h.credit.role == role
                                for h in self.history) for role in ROLES}
            actual = {role: sum(h.actual.member_id == member.id and h.actual.role == role
                                for h in self.history) for role in ROLES}
            credit["total"] = sum(credit.values())
            actual["total"] = sum(actual.values())
            rows.append({"memberId": member.id, "name": member.name,
                         "expected": {key: fraction_json(value) for key, value in expected.items()},
                         "credits": credit, "executed": actual,
                         "balance": {key: fraction_json(Fraction(credit[key]) - value)
                                     for key, value in expected.items()}})
        return rows

    def state_hash(self) -> str:
        return digest({"balances": self.balances(), "nextDate": self.next_date.isoformat(),
                       "history": [{side: {"memberId": getattr(item, side).member_id,
                                            "date": getattr(item, side).date.isoformat(),
                                            "role": getattr(item, side).role}
                                    for side in ("credit", "actual")} for item in self.history]})

    def close(self, execution: PeriodExecution, expectations: Mapping[str, Mapping[str, Fraction]]) -> bool:
        scenario = execution.scenario
        key = scenario.start_date.isoformat()
        payload_hash = digest({"scenario": _scenario_fingerprint(scenario),
                               "services": [s.json() for s in execution.services],
                               "expectations": {mid: {role: fraction_json(Fraction(row[role]))
                                                       for role in ROLES}
                                                for mid, row in expectations.items()},
                               "events": [asdict(event) for event in execution.events.values()]})
        if key in self.closures:
            if self.closures[key] != payload_hash:
                raise IntegrationError("Encerramento já registrado com outro conteúdo.")
            return False
        if scenario.start_date != self.next_date or scenario.end_date != self.next_date + timedelta(days=9):
            raise IntegrationError("Os períodos devem ser consecutivos e ter dez dias.")
        if scenario.historical_services != self.history:
            raise IntegrationError("O histórico usado na geração está desatualizado.")
        ids = {member.id for member in scenario.members}
        if set(expectations) != ids or not ids.issubset(self.expectations):
            raise IntegrationError("Expectativas não correspondem aos participantes.")
        for member in scenario.members:
            if dict(scenario.historical_expectations[member.id]) != self.expectations[member.id]:
                raise IntegrationError("A expectativa histórica usada na geração está desatualizada.")
        validate_services(scenario, execution.services)
        for role in ROLES:
            if any(Fraction(row[role]) < 0 for row in expectations.values()):
                raise IntegrationError("Expectativa negativa no encerramento.")
            if sum((Fraction(row[role]) for row in expectations.values()), Fraction()) != 10:
                raise IntegrationError("As expectativas devem conservar dez vagas por função.")
        updated = {mid: dict(row) for mid, row in self.expectations.items()}
        for member_id, row in expectations.items():
            for role in ROLES:
                updated[member_id][role] += Fraction(row[role])
        self.expectations = updated
        self.history += tuple(service.historical() for service in execution.services)
        self.next_date = scenario.end_date + timedelta(days=1)
        self.closures[key] = payload_hash
        return True


def build_continuity_fixture(start: date, with_changes: bool) -> tuple[tuple[ScenarioMember, ...], tuple[ScenarioUnavailability, ...]]:
    members = tuple(ScenarioMember(
        id=f"00000000-0000-4000-8000-{index:012d}",
        name=f"FICTÍCIO CONTINUIDADE {index:02d}", can_auxiliary=True, can_driver=index <= 14,
        entry_date=start - timedelta(days=365),
    ) for index in range(1, 17))
    unavailable: tuple[ScenarioUnavailability, ...] = ()
    if with_changes:
        members += (ScenarioMember(
            id="00000000-0000-4000-8000-000000000017", name="FICTÍCIO INGRESSO 17",
            can_auxiliary=True, can_driver=True, entry_date=start + timedelta(days=14),
        ),)
        unavailable = (ScenarioUnavailability(members[1].id, start + timedelta(days=8),
                                             start + timedelta(days=12)),)
    return members, unavailable


def apply_demo_changes(execution: PeriodExecution, period_index: int) -> list[str]:
    """Find deterministic feasible examples, never silently violate rest to force one."""
    kinds = ("sale", "swap", "medical") if period_index == 1 else ()
    notes = []
    touched: set[str] = set()
    for kind in kinds:
        applied = False
        for service in execution.services:
            if service.slot_id in touched:
                continue
            options = (
                [ServiceChange(f"p{period_index}-{kind}", kind, service.slot_id,
                               other_slot_id=other.slot_id)
                 for other in execution.services if other.slot_id not in touched]
                if kind == "swap" else
                [ServiceChange(f"p{period_index}-{kind}", kind, service.slot_id,
                               replacement_id=member.id) for member in execution.scenario.members]
            )
            for change in options:
                try:
                    execution.apply(change)
                except IntegrationError:
                    continue
                assert execution.apply(change) is False
                touched.update((change.slot_id, change.other_slot_id))
                applied = True
                break
            if applied:
                break
        if not applied:
            notes.append(f"Não houve exemplo viável de {kind} nesta execução; nenhuma regra foi relaxada.")
    return notes


def run_continuity_simulation(payload: Mapping[str, Any], *, runner: Callable = run_integration) -> dict[str, Any]:
    if set(payload) != {"start_date", "mode", "scenario"}:
        raise IntegrationError("Campos inválidos para a simulação de continuidade.")
    try:
        start = date.fromisoformat(payload["start_date"])
        end = start + timedelta(days=29)
    except (TypeError, ValueError, OverflowError) as error:
        raise IntegrationError("Data inicial inválida.") from error
    if start.isoformat() != payload["start_date"] or start.year < 1900 or start.year > 9998:
        raise IntegrationError("Data inicial fora da faixa da simulação.")
    if payload["mode"] not in ("certified", "operational_provisional") or payload["scenario"] not in ("standard", "changes"):
        raise IntegrationError("Modo ou cenário inválido.")
    started = perf_counter()
    members, unavailable = build_continuity_fixture(start, payload["scenario"] == "changes")
    ledger = SimulationLedger(members, start)
    periods = []
    for index in range(1, 4):
        first = start + timedelta(days=(index - 1) * 10)
        last = first + timedelta(days=9)
        participants = tuple(member for member in members if member.entry_date <= last)
        scenario = IntegrationScenario(
            id=f"continuity-{first.isoformat()}", start_date=first, end_date=last,
            members=participants, historical_services=ledger.history,
            historical_expectations={m.id: dict(ledger.expectations[m.id]) for m in participants},
            unavailabilities=tuple(item for item in unavailable if item.member_id in {m.id for m in participants}),
            poc_config=FourPhaseConfig(time_limit_seconds=60, pricing_time_limit_seconds=10,
                                       pricing_solver="HIGHS", marginal_scale=10**6,
                                       master_solver_tolerance=1e-8),
            motor_time_limit_seconds=30, motor_mode=payload["mode"], operational_time_limit_seconds=10,
        )
        before, input_hash = ledger.balances(), ledger.state_hash()
        try:
            report = runner(scenario)
        except InfeasibleScheduleError as error:
            report = {"status": "NO_VALID_SCALE", "motor": {"status": "NOT_RUN"},
                      "poc": {"status": "NOT_RUN"}, "diagnostics": [str(error)]}
        motor = report["motor"]
        response = motor.get("response") or {}
        period = {"index": index, "startDate": first.isoformat(), "endDate": last.isoformat(),
                  "status": "BLOCKED", "resultStatus": report["status"],
                  "engineStatus": motor["status"], "pocStatus": report["poc"]["status"],
                  "lastCertifiedPhase": motor.get("last_certified_phase", 0),
                  "masterSolverTolerance": scenario.poc_config.master_solver_tolerance,
                  "certificationGapTolerance": scenario.poc_config.gap_tolerance,
                  "inputHash": input_hash, "outputHash": input_hash, "before": before,
                  "after": before, "services": [], "events": [], "duplicateCloseIgnored": False,
                  "diagnostics": list(report["diagnostics"]) + response.get("warnings", [])}
        usable = (report["status"] == "FULLY_CERTIFIED_NUMERICALLY" and motor["status"] == "OPTIMAL") or (
            report["status"] == "PROVISIONAL_VALID_SCALE" and motor["status"] in {"FEASIBLE", "UNKNOWN"})
        if not usable or not report.get("operational_validation", {}).get("valid"):
            periods.append(period)
            break
        request = load_request(report["request"])
        if (request.period.start_date != first or request.period.end_date != last or
            {m.id for m in request.members} != {m.id for m in participants}):
            raise IntegrationError("O resultado não corresponde ao período solicitado.")
        services = tuple(SimulatedService(date.fromisoformat(day["date"]), role,
                                         day[role]["member_id"], day[role]["member_id"], day[role]["member_id"])
                         for day in response["days"] for role in ROLES)
        execution = PeriodExecution(scenario, services)
        if payload["scenario"] == "changes":
            period["diagnostics"].extend(apply_demo_changes(execution, index))
        expectations = {mid: {role: row[role] for role in ROLES}
                        for mid, row in expected_opportunities(request).items()}
        ledger.close(execution, expectations)
        output_hash = ledger.state_hash()
        repeated = ledger.close(execution, expectations)
        if repeated or ledger.state_hash() != output_hash:
            raise IntegrationError("A repetição do encerramento alterou o histórico.")
        period.update(status="CLOSED", after=ledger.balances(), outputHash=output_hash,
                      services=[s.json() for s in execution.services], duplicateCloseIgnored=True,
                      events=[{"id": event.id, "kind": event.kind, "slotId": event.slot_id,
                               "otherSlotId": event.other_slot_id, "replacementId": event.replacement_id}
                              for event in execution.events.values()])
        periods.append(period)
    closed = sum(period["status"] == "CLOSED" for period in periods)
    return {"schemaVersion": 1, "simulationOnly": True, "scenario": payload["scenario"],
            "mode": payload["mode"], "startDate": start.isoformat(), "endDate": end.isoformat(),
            "status": "COMPLETED" if closed == 3 else "STOPPED", "closedPeriods": closed,
            "periods": periods, "finalBalances": ledger.balances(),
            "members": [{"id": m.id, "name": m.name, "entryDate": m.entry_date.isoformat(),
                         "canAuxiliary": m.can_auxiliary, "canDriver": m.can_driver,
                         "unavailabilities": [{"startDate": u.start_date.isoformat(), "endDate": u.end_date.isoformat()}
                                              for u in unavailable if u.member_id == m.id]}
                        for m in members], "elapsedSeconds": perf_counter() - started}


def _scenario_fingerprint(scenario: IntegrationScenario) -> dict[str, Any]:
    return {
        "id": scenario.id,
        "startDate": scenario.start_date.isoformat(),
        "endDate": scenario.end_date.isoformat(),
        "members": [
            {
                "id": member.id,
                "name": member.name,
                "canAuxiliary": member.can_auxiliary,
                "canDriver": member.can_driver,
                "entryDate": member.entry_date.isoformat(),
                "active": member.active,
            }
            for member in scenario.members
        ],
        "historicalServices": [
            {
                "credit": {
                    "memberId": service.credit.member_id,
                    "date": service.credit.date.isoformat(),
                    "role": service.credit.role,
                },
                "actual": {
                    "memberId": service.actual.member_id,
                    "date": service.actual.date.isoformat(),
                    "role": service.actual.role,
                },
            }
            for service in scenario.historical_services
        ],
        "historicalExpectations": {
            member_id: {
                role: fraction_json(Fraction(value))
                for role, value in values.items()
            }
            for member_id, values in scenario.historical_expectations.items()
        },
        "unavailabilities": [
            {
                "memberId": item.member_id,
                "startDate": item.start_date.isoformat(),
                "endDate": item.end_date.isoformat(),
                "kind": item.kind,
            }
            for item in scenario.unavailabilities
        ],
        "pocConfig": asdict(scenario.poc_config),
        "expectationScale": scenario.expectation_scale,
        "motorMode": scenario.motor_mode,
        "motorTimeLimitSeconds": scenario.motor_time_limit_seconds,
        "operationalTimeLimitSeconds": scenario.operational_time_limit_seconds,
    }
