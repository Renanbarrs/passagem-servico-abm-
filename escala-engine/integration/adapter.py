from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from fractions import Fraction
import json
import math
from pathlib import Path
from time import perf_counter
from typing import Any, Callable, Literal, Mapping
from uuid import UUID

from jsonschema import Draft202012Validator, FormatChecker, ValidationError

from abm_schedule_engine import generate_schedule, load_request
from abm_schedule_engine.fairness import expected_opportunities
from abm_schedule_engine.models import GenerationRequest, GenerationResult
from abm_schedule_engine.serialization import result_to_dict
from abm_schedule_engine.validation import InputValidationError
from fairness_poc.__main__ import (
    InfeasibleScheduleError,
    Member as PocMember,
    Problem as PocProblem,
    Scenario as PocScenario,
    build_problem,
)
from fairness_poc.four_phase import (
    PHASE_NAMES as L2_PHASE_NAMES,
    FourPhaseConfig,
    run_four_phase_column_generation,
)

Role = Literal["auxiliary", "driver"]
ROLES: tuple[Role, Role] = ("auxiliary", "driver")
L1_PHASES = (
    "total_accumulated",
    "functions_accumulated",
    "total_weekly",
    "functions_weekly",
    "spacing",
)
L1_OBJECTIVES = (
    ("total_accumulated", "J1_total_accumulated"),
    ("functions_accumulated", "J2_functions_accumulated"),
    ("total_weekly", "J3_total_weekly"),
    ("functions_weekly", "J4_functions_weekly"),
    ("spacing", "P8"),
)
ROOT = Path(__file__).resolve().parents[1]
REQUEST_SCHEMA = ROOT / "schemas" / "generation-request.schema.json"
RESULT_SCHEMA = ROOT / "schemas" / "generation-result.schema.json"


class IntegrationError(ValueError):
    """A contract or independent-validation failure in the experimental adapter."""


@dataclass(frozen=True)
class ScenarioMember:
    id: str
    name: str
    can_auxiliary: bool
    can_driver: bool
    entry_date: date
    active: bool = True


@dataclass(frozen=True)
class ScenarioUnavailability:
    member_id: str
    start_date: date
    end_date: date
    kind: str = "vacation"
    notes: str = "Dado fictício de teste."


@dataclass(frozen=True)
class HistoricalSide:
    member_id: str
    date: date
    role: Role


@dataclass(frozen=True)
class HistoricalServiceInput:
    credit: HistoricalSide
    actual: HistoricalSide


@dataclass(frozen=True)
class IntegrationScenario:
    id: str
    start_date: date
    end_date: date
    members: tuple[ScenarioMember, ...]
    historical_services: tuple[HistoricalServiceInput, ...]
    historical_expectations: Mapping[str, Mapping[str, int | Fraction]]
    unavailabilities: tuple[ScenarioUnavailability, ...] = ()
    expectation_scale: int = 10**6
    poc_config: FourPhaseConfig = field(default_factory=FourPhaseConfig)
    motor_time_limit_seconds: float = 60.0
    motor_mode: Literal["certified", "operational_provisional"] = "certified"
    operational_time_limit_seconds: float = 10.0


def build_demo_scenario(
    *,
    vacation: bool = False,
    mid_period_entrant: bool = False,
) -> IntegrationScenario:
    start = date(2026, 10, 1)
    original_entry_date = date(2025, 1, 1)
    members = [
        ScenarioMember(
            id=f"D{index:02}",
            name=f"MILITAR FICTÍCIO {index:02}",
            can_auxiliary=True,
            can_driver=True,
            entry_date=original_entry_date,
        )
        for index in range(1, 15)
    ]
    members.extend(
        ScenarioMember(
            id=f"A{index:02}",
            name=f"MILITAR FICTÍCIO {14 + index:02}",
            can_auxiliary=True,
            can_driver=False,
            entry_date=original_entry_date,
        )
        for index in range(1, 3)
    )
    if mid_period_entrant:
        members.append(
            ScenarioMember(
                id="D15",
                name="MILITAR FICTÍCIO 17",
                can_auxiliary=True,
                can_driver=True,
                entry_date=start + timedelta(days=5),
            )
        )

    historical_services = (
        HistoricalServiceInput(
            credit=HistoricalSide("D01", date(2026, 9, 27), "driver"),
            actual=HistoricalSide("D02", date(2026, 9, 28), "driver"),
        ),
        HistoricalServiceInput(
            credit=HistoricalSide("D02", date(2026, 9, 23), "auxiliary"),
            actual=HistoricalSide("A01", date(2026, 9, 23), "auxiliary"),
        ),
        HistoricalServiceInput(
            credit=HistoricalSide("D04", date(2026, 9, 18), "driver"),
            actual=HistoricalSide("D04", date(2026, 9, 18), "driver"),
        ),
        HistoricalServiceInput(
            credit=HistoricalSide("A01", date(2026, 9, 14), "auxiliary"),
            actual=HistoricalSide("A02", date(2026, 9, 14), "auxiliary"),
        ),
        HistoricalServiceInput(
            credit=HistoricalSide("A02", date(2026, 9, 10), "auxiliary"),
            actual=HistoricalSide("D03", date(2026, 9, 10), "auxiliary"),
        ),
        HistoricalServiceInput(
            credit=HistoricalSide("D05", date(2026, 9, 6), "driver"),
            actual=HistoricalSide("D06", date(2026, 9, 6), "driver"),
        ),
        HistoricalServiceInput(
            credit=HistoricalSide("D08", date(2026, 9, 2), "auxiliary"),
            actual=HistoricalSide("D08", date(2026, 9, 2), "auxiliary"),
        ),
    )
    historical_credits = {
        member.id: {"auxiliary": 0, "driver": 0} for member in members
    }
    for service in historical_services:
        historical_credits[service.credit.member_id][service.credit.role] += 1
    expectations: dict[str, dict[str, Fraction]] = {
        member.id: {
            role: Fraction(historical_credits[member.id][role])
            for role in ROLES
        }
        for member in members
    }
    expectations["D01"]["auxiliary"] += 1
    expectations["A01"]["auxiliary"] += 1

    unavailabilities = (
        (
            ScenarioUnavailability(
                member_id="A02",
                start_date=start + timedelta(days=2),
                end_date=start + timedelta(days=4),
                kind="vacation",
                notes="Férias fictícias; retorno em 2026-10-06.",
            ),
        )
        if vacation
        else ()
    )
    return IntegrationScenario(
        id="demo-16-militares-10-dias",
        start_date=start,
        end_date=start + timedelta(days=9),
        members=tuple(members),
        historical_services=historical_services,
        historical_expectations=expectations,
        unavailabilities=unavailabilities,
        poc_config=FourPhaseConfig(
            time_limit_seconds=60.0,
            max_iterations_per_phase=200,
            pricing_time_limit_seconds=20.0,
            pricing_solver="HIGHS",
            marginal_scale=10**6,
        ),
        motor_time_limit_seconds=60.0,
    )


def build_portal_simulation_scenario(
    payload: Mapping[str, Any],
) -> IntegrationScenario:
    expected_keys = {"start_date", "end_date", "mode", "members", "unavailabilities"}
    if not isinstance(payload, Mapping) or set(payload) != expected_keys:
        raise IntegrationError("A solicitação da simulação contém campos inválidos.")

    start_date = _parse_iso_date(payload["start_date"], "data inicial")
    end_date = _parse_iso_date(payload["end_date"], "data final")
    if (end_date - start_date).days != 9:
        raise IntegrationError("A simulação deve abranger exatamente dez dias.")

    mode = payload["mode"]
    if not isinstance(mode, str) or mode not in {
        "certified",
        "operational_provisional",
    }:
        raise IntegrationError("Modo de geração inválido.")

    raw_members = payload["members"]
    if not isinstance(raw_members, list) or not 1 <= len(raw_members) <= 64:
        raise IntegrationError("Selecione entre 1 e 64 militares fictícios.")

    members: list[ScenarioMember] = []
    for raw_member in raw_members:
        member_keys = {
            "id",
            "name",
            "can_auxiliary",
            "can_driver",
            "entry_date",
        }
        if not isinstance(raw_member, Mapping) or set(raw_member) != member_keys:
            raise IntegrationError("Um militar da simulação contém campos inválidos.")
        member_id = raw_member["id"]
        name = raw_member["name"]
        if not isinstance(member_id, str) or not _is_uuid(member_id):
            raise IntegrationError("O identificador do militar deve ser um UUID.")
        if not isinstance(name, str) or not name.upper().startswith("FICTÍCIO "):
            raise IntegrationError(
                "A simulação aceita somente nomes de guerra iniciados por FICTÍCIO."
            )
        if type(raw_member["can_auxiliary"]) is not bool or type(
            raw_member["can_driver"]
        ) is not bool:
            raise IntegrationError("As habilitações devem ser booleanas.")
        members.append(
            ScenarioMember(
                id=str(UUID(member_id)),
                name=name,
                can_auxiliary=raw_member["can_auxiliary"],
                can_driver=raw_member["can_driver"],
                entry_date=_parse_iso_date(
                    raw_member["entry_date"], "data de ingresso"
                ),
            )
        )

    if len({member.id for member in members}) != len(members):
        raise IntegrationError("A seleção contém UUIDs duplicados.")

    member_ids = {member.id for member in members}
    raw_unavailabilities = payload["unavailabilities"]
    if not isinstance(raw_unavailabilities, list):
        raise IntegrationError("As indisponibilidades devem ser uma lista.")
    unavailabilities: list[ScenarioUnavailability] = []
    for item in raw_unavailabilities:
        if not isinstance(item, Mapping) or set(item) != {
            "member_id",
            "start_date",
            "end_date",
        }:
            raise IntegrationError(
                "Uma indisponibilidade da simulação contém campos inválidos."
            )
        member_id = item["member_id"]
        if not isinstance(member_id, str) or not _is_uuid(member_id):
            raise IntegrationError(
                "O identificador da indisponibilidade deve ser um UUID."
            )
        member_id = str(UUID(member_id))
        if member_id not in member_ids:
            raise IntegrationError(
                "Uma indisponibilidade referencia militar não selecionado."
            )
        unavailabilities.append(
            ScenarioUnavailability(
                member_id=member_id,
                start_date=_parse_iso_date(
                    item["start_date"], "início da indisponibilidade"
                ),
                end_date=_parse_iso_date(
                    item["end_date"], "fim da indisponibilidade"
                ),
                kind="other",
                notes="",
            )
        )

    return IntegrationScenario(
        id=f"portal-simulation-{start_date.isoformat()}",
        start_date=start_date,
        end_date=end_date,
        members=tuple(members),
        historical_services=(),
        historical_expectations={
            member.id: {role: Fraction() for role in ROLES}
            for member in members
        },
        unavailabilities=tuple(unavailabilities),
        poc_config=FourPhaseConfig(
            time_limit_seconds=30.0,
            pricing_time_limit_seconds=10.0,
            pricing_solver="HIGHS",
            marginal_scale=10**6,
        ),
        motor_time_limit_seconds=30.0,
        motor_mode=mode,
        operational_time_limit_seconds=10.0,
    )


def build_poc_problem(scenario: IntegrationScenario) -> PocProblem:
    _validate_scenario(scenario)
    unavailable: dict[str, list[tuple[date, date]]] = {
        member.id: [] for member in scenario.members
    }
    for item in scenario.unavailabilities:
        unavailable[item.member_id].append((item.start_date, item.end_date))
    for member in scenario.members:
        if not member.active:
            unavailable[member.id].append((scenario.start_date, scenario.end_date))

    poc_scenario = PocScenario(
        id=scenario.id,
        title=f"Cenário fictício {len(scenario.members)} militares",
        members=tuple(
            PocMember(
                id=member.id,
                can_auxiliary=member.can_auxiliary,
                can_driver=member.can_driver,
                entry_date=member.entry_date,
            )
            for member in scenario.members
        ),
        unavailable={
            member_id: tuple(sorted(ranges))
            for member_id, ranges in unavailable.items()
            if ranges
        },
        historical_actual=tuple(
            sorted(
                (service.actual.member_id, service.actual.date)
                for service in scenario.historical_services
            )
        ),
    )
    day_count = (scenario.end_date - scenario.start_date).days + 1
    try:
        return build_problem(
            poc_scenario,
            period_start=scenario.start_date,
            day_count=day_count,
        )
    except InfeasibleScheduleError:
        raise


def run_integration(
    scenario: IntegrationScenario,
    *,
    poc_runner: Callable[..., dict[str, Any]] = run_four_phase_column_generation,
    engine_runner: Callable[..., GenerationResult] = generate_schedule,
) -> dict[str, Any]:
    started = perf_counter()
    _validate_scenario(scenario)
    if scenario.expectation_scale != scenario.poc_config.marginal_scale:
        raise IntegrationError(
            "Q incompatível: expectation_scale deve ser igual a "
            "FourPhaseConfig.marginal_scale."
        )
    poc_problem = build_poc_problem(scenario)
    credits = _historical_credits(scenario)

    poc_started = perf_counter()
    poc_result = poc_runner(
        poc_problem,
        scenario.poc_config,
        historical_credits=credits,
        historical_expectations=scenario.historical_expectations,
        convert_after_certification=True,
    )
    poc_elapsed = perf_counter() - poc_started
    report: dict[str, Any] = {
        "schema_version": 1,
        "scenario_id": scenario.id,
        "status": "BLOCKED_POC_NOT_CERTIFIED",
        "period": {
            "start_date": scenario.start_date.isoformat(),
            "end_date": scenario.end_date.isoformat(),
            "dates": [
                day.isoformat() for day in _days(scenario.start_date, scenario.end_date)
            ],
        },
        "participants": [_member_report(member) for member in scenario.members],
        "poc": _poc_summary(poc_result),
        "motor": {"status": "NOT_RUN"},
        "request": None,
        "justice_by_member": [],
        "operational_validation": {"valid": False, "violations": []},
        "timings_seconds": {
            "poc_total": poc_elapsed,
            "poc_column_generation": float(
                poc_result.get("timings_seconds", {}).get("column_generation", 0.0)
            ),
            "rational_reconstruction": float(
                poc_result.get("timings_seconds", {}).get(
                    "rational_reconstruction", 0.0
                )
            ),
            "integer_conversion": float(
                poc_result.get("timings_seconds", {}).get("integer_conversion", 0.0)
            ),
            "json_preparation": 0.0,
            "motor": 0.0,
            "independent_validation": 0.0,
            "total": 0.0,
        },
        "diagnostics": [],
        "interpretation": (
            "Uma escala concreta é uma solução entre as designações possíveis; "
            "não se afirma que cada designação individual seja obrigatória."
        ),
    }

    certificate_issues = _poc_certificate_issues(poc_result, scenario.poc_config)
    if certificate_issues:
        report["diagnostics"].extend(certificate_issues)
        report["poc"]["certification_issues"] = certificate_issues
        report["timings_seconds"]["total"] = perf_counter() - started
        return report

    alignment_issues = _poc_alignment_issues(poc_problem, scenario, poc_result)
    if alignment_issues:
        report["status"] = "BLOCKED_CONTRACT_MISMATCH"
        report["diagnostics"].extend(alignment_issues)
        report["timings_seconds"]["total"] = perf_counter() - started
        return report

    json_started = perf_counter()
    try:
        request_payload = _build_request_payload(scenario, poc_result)
        _validate_schema(request_payload, REQUEST_SCHEMA)
        request = load_request(request_payload)
    except (IntegrationError, InputValidationError, ValidationError) as error:
        report["status"] = "BLOCKED_INVALID_MOTOR_REQUEST"
        report["diagnostics"].append(str(error))
        report["timings_seconds"]["json_preparation"] = (
            perf_counter() - json_started
        )
        report["timings_seconds"]["total"] = perf_counter() - started
        return report
    report["timings_seconds"]["json_preparation"] = perf_counter() - json_started

    motor_started = perf_counter()
    engine_result = engine_runner(
        request,
        max_time_seconds=scenario.motor_time_limit_seconds,
        mode=scenario.motor_mode,
        operational_time_seconds=scenario.operational_time_limit_seconds,
    )
    report["timings_seconds"]["motor"] = perf_counter() - motor_started
    engine_payload = result_to_dict(engine_result)
    _validate_schema(engine_payload, RESULT_SCHEMA)

    validation_started = perf_counter()
    operational = _independent_schedule_validation(request, engine_result)
    objective_issues = _independent_objective_validation(request, engine_result)
    certification_issues = _engine_certification_issues(engine_result)
    report["timings_seconds"]["independent_validation"] = (
        perf_counter() - validation_started
    )
    report["operational_validation"] = operational
    report["operational_validation"]["objective_issues"] = objective_issues
    report["operational_validation"]["certification_issues"] = certification_issues
    report["request"] = request_payload
    report["motor"] = {
        "status": engine_result.status,
        "response": engine_payload,
        "last_certified_phase": engine_result.solver.get(
            "last_certified_phase", 0
        ),
        "phase_statuses": engine_result.solver.get("phase_statuses", {}),
    }
    report["justice_by_member"] = _justice_report(
        request, engine_result, poc_result
    )

    any_issues = (
        not operational["valid"] or objective_issues or certification_issues
    )
    if any_issues:
        report["status"] = "BLOCKED_ENGINE_VALIDATION"
        report["diagnostics"].extend(
            operational["violations"] + objective_issues + certification_issues
        )
    elif engine_result.status == "OPTIMAL":
        report["status"] = "FULLY_CERTIFIED_NUMERICALLY"
    elif engine_result.status in {"FEASIBLE", "UNKNOWN"} and engine_result.assignments:
        report["status"] = "PROVISIONAL_VALID_SCALE"
    elif engine_result.status == "UNKNOWN":
        report["status"] = "NO_VALID_SCALE"
    else:
        report["status"] = "MOTOR_INFEASIBLE_OR_INVALID"
    report["timings_seconds"]["total"] = perf_counter() - started
    return report


def run_portal_simulation(payload: Mapping[str, Any]) -> dict[str, Any]:
    scenario = build_portal_simulation_scenario(payload)
    try:
        report = run_integration(scenario)
    except InfeasibleScheduleError as error:
        return {
            "status": "NO_VALID_SCALE",
            "poc_status": "NOT_RUN",
            "engine_status": "NOT_RUN",
            "days": [],
            "solver": {},
            "diagnostics": [str(error)],
            "warnings": [],
            "timings_seconds": {},
        }

    motor = report["motor"]
    response = motor.get("response") or {}
    usable = (
        report["status"] == "FULLY_CERTIFIED_NUMERICALLY"
        and motor["status"] == "OPTIMAL"
    ) or (
        report["status"] == "PROVISIONAL_VALID_SCALE"
        and motor["status"] in {"FEASIBLE", "UNKNOWN"}
    )
    return {
        "status": report["status"],
        "poc_status": report["poc"]["status"],
        "engine_status": motor["status"],
        "days": response.get("days", []) if usable else [],
        "solver": response.get("solver", {}),
        "diagnostics": report["diagnostics"] + response.get("diagnostics", []),
        "warnings": response.get("warnings", []),
        "timings_seconds": report["timings_seconds"],
    }


def _validate_scenario(scenario: IntegrationScenario) -> None:
    if not scenario.id:
        raise IntegrationError("O cenário deve ter ID estável.")
    if scenario.end_date < scenario.start_date:
        raise IntegrationError("A data final não pode anteceder a inicial.")
    if not scenario.members:
        raise IntegrationError("Informe ao menos um militar.")
    ids = [member.id for member in scenario.members]
    if len(set(ids)) != len(ids) or any(not item or "/" in item for item in ids):
        raise IntegrationError("IDs devem ser únicos, não vazios e sem '/'.")
    member_by_id = {member.id: member for member in scenario.members}
    for member in scenario.members:
        if not member.name:
            raise IntegrationError(f"{member.id}: nome fictício obrigatório.")
        if member.can_driver and not member.can_auxiliary:
            raise IntegrationError(
                f"{member.id}: habilitação de Condutor exige Auxiliar."
            )
        if member.entry_date > scenario.end_date:
            raise IntegrationError(
                f"{member.id}: ingresso posterior ao período solicitado."
            )
    if (
        isinstance(scenario.expectation_scale, bool)
        or not isinstance(scenario.expectation_scale, int)
        or scenario.expectation_scale <= 0
    ):
        raise IntegrationError("Q deve ser um inteiro positivo.")
    if not math.isfinite(scenario.motor_time_limit_seconds) or (
        scenario.motor_time_limit_seconds <= 0
    ):
        raise IntegrationError("O orçamento do motor deve ser positivo.")
    if scenario.motor_mode not in {"certified", "operational_provisional"}:
        raise IntegrationError("Modo do motor inválido.")
    if not math.isfinite(scenario.operational_time_limit_seconds) or (
        scenario.operational_time_limit_seconds <= 0
    ):
        raise IntegrationError("O orçamento operacional deve ser positivo.")
    unknown_expectation_ids = (
        set(scenario.historical_expectations) - set(member_by_id)
    )
    if unknown_expectation_ids:
        raise IntegrationError(
            f"Baseline referencia IDs desconhecidos: {sorted(unknown_expectation_ids)}."
        )
    for member in scenario.members:
        row = scenario.historical_expectations.get(member.id, {})
        if set(row) - set(ROLES):
            raise IntegrationError(
                f"Baseline de {member.id} contém função desconhecida."
            )
        if member.entry_date >= scenario.start_date and any(
            _fraction(row.get(role, 0), f"{member.id}.{role}") for role in ROLES
        ):
            raise IntegrationError(
                f"Baseline histórico de {member.id} deve ser zero, pois "
                "ingressa no início ou depois do período."
            )
        for role in ROLES:
            _fraction(row.get(role, 0), f"{member.id}.{role}")

    for item in scenario.unavailabilities:
        if item.member_id not in member_by_id:
            raise IntegrationError(
                f"Indisponibilidade referencia ID desconhecido: {item.member_id}."
            )
        if item.end_date < item.start_date:
            raise IntegrationError("Intervalo de indisponibilidade invertido.")
        if item.kind not in {
            "vacation",
            "leave",
            "absence",
            "course",
            "manual",
            "other",
        }:
            raise IntegrationError(f"Tipo de indisponibilidade inválido: {item.kind}.")

    credited_slots: set[tuple[date, Role]] = set()
    credited_member_days: set[tuple[str, date]] = set()
    actual_slots: set[tuple[date, Role]] = set()
    actual_member_days: set[tuple[str, date]] = set()
    for item in scenario.historical_services:
        for side, label in ((item.credit, "credit"), (item.actual, "actual")):
            if side.member_id not in member_by_id:
                raise IntegrationError(
                    f"Histórico {label} referencia ID desconhecido: {side.member_id}."
                )
            if side.role not in ROLES:
                raise IntegrationError(f"Função inválida no histórico {label}.")
            if side.date >= scenario.start_date:
                raise IntegrationError(
                    f"Histórico {label} deve anteceder o início do período."
                )
            if side.date < member_by_id[side.member_id].entry_date:
                raise IntegrationError(
                    f"Histórico {label} antecede o ingresso de {side.member_id}."
                )
        credit_slot = (item.credit.date, item.credit.role)
        credit_member_day = (item.credit.member_id, item.credit.date)
        actual_slot = (item.actual.date, item.actual.role)
        actual_member_day = (item.actual.member_id, item.actual.date)
        if credit_slot in credited_slots or credit_member_day in credited_member_days:
            raise IntegrationError("Histórico credit contém vaga/militar-dia duplicado.")
        if actual_slot in actual_slots or actual_member_day in actual_member_days:
            raise IntegrationError("Histórico actual contém vaga/militar-dia duplicado.")
        credited_slots.add(credit_slot)
        credited_member_days.add(credit_member_day)
        actual_slots.add(actual_slot)
        actual_member_days.add(actual_member_day)


def _historical_credits(
    scenario: IntegrationScenario,
) -> dict[str, dict[str, int]]:
    credits = {member.id: {role: 0 for role in ROLES} for member in scenario.members}
    for service in scenario.historical_services:
        credits[service.credit.member_id][service.credit.role] += 1
    return credits


def _poc_certificate_issues(
    result: Mapping[str, Any],
    config: FourPhaseConfig,
) -> list[str]:
    issues: list[str] = []
    if result.get("status") != "FULLY_CERTIFIED_NUMERICALLY":
        issues.append(
            "PoC não certificou a cadeia completa; a geração no motor foi bloqueada."
        )
    if result.get("all_phases_certified") is not True:
        issues.append("PoC não informa as quatro fases certificadas.")
    phases = result.get("phase_certificates")
    if not isinstance(phases, list) or len(phases) != len(L2_PHASE_NAMES):
        issues.append("O certificado da PoC não contém exatamente quatro fases.")
        return issues
    certified_objectives: dict[str, float] = {}
    for index, (phase, expected_name) in enumerate(zip(phases, L2_PHASE_NAMES)):
        if not isinstance(phase, Mapping):
            issues.append(f"Registro da fase L2 {expected_name} está malformado.")
            continue
        if phase.get("name") != expected_name or phase.get("certified") is not True:
            issues.append(f"Fase L2 {expected_name} não está certificada.")
        independent = phase.get("independent_validation", {})
        if independent.get("valid") is not True:
            issues.append(
                f"Verificação independente da fase L2 {expected_name} falhou."
            )
        if (
            phase.get("master_status") != "optimal"
            or phase.get("pricing_status") != "OPTIMAL"
        ):
            issues.append(
                f"Mestre ou pricing da fase L2 {expected_name} não está OPTIMAL."
            )
        gap = phase.get("global_gap_upper_bound")
        if (
            not isinstance(gap, (int, float))
            or not math.isfinite(gap)
            or gap > config.gap_tolerance
        ):
            issues.append(f"Gap da fase L2 {expected_name} excede a tolerância.")
        lock_map = phase.get("locks", {})
        expected_locks = set(L2_PHASE_NAMES[:index])
        if set(lock_map) != expected_locks:
            issues.append(f"Locks anteriores inconsistentes na fase {expected_name}.")
        for lock_name, lock in lock_map.items():
            if not isinstance(lock, Mapping):
                issues.append(f"Lock {lock_name} está malformado.")
                continue
            if lock.get("violation", math.inf) > config.lock_feasibility_tolerance:
                issues.append(
                    f"Lock {lock_name} foi violado na fase L2 {expected_name}."
                )
            if (
                lock_name not in certified_objectives
                or lock.get("certified_objective")
                != certified_objectives.get(lock_name)
            ):
                issues.append(
                    f"Lock {lock_name} não preserva o ótimo certificado anterior."
                )
        objective = phase.get("normalized_objective")
        if not isinstance(objective, (int, float)) or not math.isfinite(objective):
            issues.append(f"Objetivo inválido na fase L2 {expected_name}.")
        else:
            certified_objectives[expected_name] = float(objective)

    if result.get("rational_mixture_valid") is not True:
        issues.append("Mistura racional da PoC não foi validada.")
    if result.get("operational_scale_valid") is not True:
        issues.append("Marginais convertidas da PoC não foram validadas.")
    if result.get("conversion_preserves_objectives") is not True:
        issues.append("A conversão inteira não preserva os objetivos L2.")
    reconstruction = result.get("rational_reconstruction", {})
    if not isinstance(reconstruction, Mapping):
        issues.append("PoC não forneceu uma reconstrução racional utilizável.")
        reconstruction = {}
    if reconstruction.get("valid") is not True:
        issues.append("Reconstrução racional não passou na validação independente.")
    conversion = result.get("integer_conversion", {})
    if not isinstance(conversion, Mapping):
        issues.append("PoC não forneceu um relatório de conversão utilizável.")
        conversion = {}
    if (
        conversion.get("role_conservation_valid") is not True
        or conversion.get("total_identity_valid") is not True
        or conversion.get("cp_sat_safe") is not True
    ):
        issues.append("Conversão inteira não preserva os invariantes exigidos.")
    for field_name in ("rational_lock_checks", "converted_lock_checks"):
        checks = result.get(field_name, {})
        if not isinstance(checks, Mapping):
            issues.append(f"{field_name} não é um mapa de validações.")
            continue
        if set(checks) != set(L2_PHASE_NAMES):
            issues.append(f"{field_name} não valida os quatro locks L2.")
        elif any(
            not isinstance(item, Mapping) or item.get("valid") is not True
            for item in checks.values()
        ):
            issues.append(f"Falha nos locks independentes: {field_name}.")
    return issues


def _poc_alignment_issues(
    problem: PocProblem,
    scenario: IntegrationScenario,
    result: Mapping[str, Any],
) -> list[str]:
    issues: list[str] = []
    snapshot = result.get("input_snapshot")
    if not isinstance(snapshot, Mapping):
        return ["PoC não forneceu snapshot para comparar IDs e datas."]
    expected_dates = [day.isoformat() for day in _days(scenario.start_date, scenario.end_date)]
    if snapshot.get("days") != expected_dates:
        issues.append("Datas do certificado PoC diferem do período do motor.")
    expected_members = {
        member.id: {
            "id": member.id,
            "can_auxiliary": member.can_auxiliary,
            "can_driver": member.can_driver,
            "entry_date": member.entry_date.isoformat(),
        }
        for member in scenario.members
    }
    actual_members = {
        member["id"]: member for member in snapshot.get("members", [])
    }
    if actual_members != expected_members:
        issues.append("IDs, habilitações ou ingressos diferem entre PoC e motor.")
    expected_actual = sorted(
        (
            {"member_id": item.actual.member_id, "date": item.actual.date.isoformat()}
            for item in scenario.historical_services
        ),
        key=lambda item: (item["member_id"], item["date"]),
    )
    if snapshot.get("historical_actual") != expected_actual:
        issues.append("Histórico actual do certificado PoC diverge do JSON v2.")
    expected_coordinates = [
        (member_id, service_date.isoformat(), role)
        for member_id, service_date, role in problem.coordinates
    ]
    if snapshot.get("coordinate_order") != expected_coordinates:
        issues.append("Ordem/identidade das coordenadas diverge do problema certificado.")
    expected_unavailable: dict[str, list[dict[str, str]]] = {
        member.id: [] for member in scenario.members
    }
    for item in scenario.unavailabilities:
        expected_unavailable[item.member_id].append(
            {"start": item.start_date.isoformat(), "end": item.end_date.isoformat()}
        )
    for member in scenario.members:
        if not member.active:
            expected_unavailable[member.id].append(
                {
                    "start": scenario.start_date.isoformat(),
                    "end": scenario.end_date.isoformat(),
                }
            )
    expected_unavailable = {
        member_id: sorted(ranges, key=lambda value: (value["start"], value["end"]))
        for member_id, ranges in expected_unavailable.items()
        if ranges
    }
    if snapshot.get("unavailable") != expected_unavailable:
        issues.append("Indisponibilidades do certificado PoC divergem do JSON v2.")
    expected_history = _history_snapshot(
        _historical_credits(scenario), {member.id for member in scenario.members}
    )
    expected_expectations = _history_snapshot(
        scenario.historical_expectations, {member.id for member in scenario.members}
    )
    if snapshot.get("credits") != expected_history:
        issues.append("Créditos históricos K do certificado PoC divergiram.")
    if snapshot.get("expectations") != expected_expectations:
        issues.append("Expectativas históricas B do certificado PoC divergiram.")
    if result.get("scenario") != scenario.id:
        issues.append("ID do cenário PoC diverge da configuração de integração.")
    if {member.id for member in problem.scenario.members} != {
        member.id for member in scenario.members
    }:
        issues.append("IDs de militares divergiram no problema PoC construído.")
    return issues


def _history_snapshot(
    values: Mapping[str, Mapping[str, int | Fraction]],
    member_ids: set[str] | None = None,
) -> dict[str, dict[str, tuple[int, int]]]:
    ids = set(values) | (member_ids or set())
    return {
        member_id: {
            role: (
                _fraction(
                    values.get(member_id, {}).get(role, 0),
                    f"{member_id}.{role}",
                ).numerator,
                _fraction(
                    values.get(member_id, {}).get(role, 0),
                    f"{member_id}.{role}",
                ).denominator,
            )
            for role in ROLES
        }
        for member_id in sorted(ids)
    }


def _build_request_payload(
    scenario: IntegrationScenario,
    poc_result: Mapping[str, Any],
) -> dict[str, Any]:
    conversion = poc_result["integer_conversion"]
    if conversion.get("scale") != scenario.expectation_scale:
        raise IntegrationError("Escala Q da conversão PoC diverge do cenário.")
    members = {member.id: member for member in scenario.members}
    days = _days(scenario.start_date, scenario.end_date)
    integer_cells = _decode_integer_cells(
        conversion.get("integer_cells", {}),
        set(members),
        set(days),
    )
    for service_date in days:
        for role in ROLES:
            units = sum(
                integer_cells[(member_id, service_date, role)]
                for member_id in members
            )
            if units != scenario.expectation_scale:
                raise IntegrationError(
                    f"Marginais {role}/{service_date} somam {units}, "
                    f"não Q={scenario.expectation_scale}."
                )
        for member_id in members:
            if sum(
                integer_cells[(member_id, service_date, role)] for role in ROLES
            ) > scenario.expectation_scale:
                raise IntegrationError(
                    f"Marginal diária total de {member_id}/{service_date} excede Q."
                )

    baseline: dict[str, dict[str, Any]] = {}
    for member in scenario.members:
        auxiliary = _fraction(
            scenario.historical_expectations.get(member.id, {}).get("auxiliary", 0),
            f"{member.id}.auxiliary",
        )
        driver = _fraction(
            scenario.historical_expectations.get(member.id, {}).get("driver", 0),
            f"{member.id}.driver",
        )
        baseline[member.id] = {
            "expected_total": _fraction_json(auxiliary + driver),
            "expected_auxiliary": _fraction_json(auxiliary),
            "expected_driver": _fraction_json(driver),
        }

    return {
        "schema_version": 2,
        "period": {
            "start_date": scenario.start_date.isoformat(),
            "end_date": scenario.end_date.isoformat(),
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
            for member in scenario.members
        ],
        "unavailabilities": [
            {
                "member_id": item.member_id,
                "start_date": item.start_date.isoformat(),
                "end_date": item.end_date.isoformat(),
                "kind": item.kind,
                "notes": item.notes,
            }
            for item in scenario.unavailabilities
        ],
        "fairness_baseline": baseline,
        "historical_services": [
            {
                "credit": _historical_side_json(item.credit),
                "actual": _historical_side_json(item.actual),
            }
            for item in scenario.historical_services
        ],
        "expectations": {
            "scale": scenario.expectation_scale,
            "daily_marginals": [
                {
                    "date": service_date.isoformat(),
                    "member_id": member_id,
                    "auxiliary_units": integer_cells[
                        (member_id, service_date, "auxiliary")
                    ],
                    "driver_units": integer_cells[
                        (member_id, service_date, "driver")
                    ],
                }
                for service_date in days
                for member_id in sorted(members)
            ],
        },
    }


def _decode_integer_cells(
    values: Mapping[str, Any],
    member_ids: set[str],
    days: set[date],
) -> dict[tuple[str, date, Role], int]:
    cells: dict[tuple[str, date, Role], int] = {}
    for encoded, units in values.items():
        parts = encoded.rsplit("/", 2)
        if len(parts) != 3:
            raise IntegrationError(f"Coordenada de conversão inválida: {encoded}.")
        member_id, date_text, role = parts
        try:
            service_date = date.fromisoformat(date_text)
        except ValueError as error:
            raise IntegrationError(
                f"Data na coordenada convertida inválida: {date_text}."
            ) from error
        if member_id not in member_ids:
            raise IntegrationError(
                f"Conversão referencia ID inexistente: {member_id}."
            )
        if service_date not in days:
            raise IntegrationError(
                f"Conversão referencia data fora do período: {date_text}."
            )
        if role not in ROLES:
            raise IntegrationError(f"Função convertida desconhecida: {role}.")
        if isinstance(units, bool) or not isinstance(units, int) or units < 0:
            raise IntegrationError("Unidades convertidas devem ser inteiros não negativos.")
        coordinate = (member_id, service_date, role)
        if coordinate in cells:
            raise IntegrationError(f"Célula convertida duplicada: {encoded}.")
        cells[coordinate] = units
    expected = {
        (member_id, service_date, role)
        for member_id in member_ids
        for service_date in days
        for role in ROLES
    }
    if set(cells) != expected:
        missing = expected - set(cells)
        extra = set(cells) - expected
        raise IntegrationError(
            f"Conversão não cobre o contrato denso (faltam {len(missing)}, "
            f"sobram {len(extra)} células)."
        )
    return cells


def _independent_schedule_validation(
    request: GenerationRequest,
    result: GenerationResult,
) -> dict[str, Any]:
    violations: list[str] = []
    if result.status not in {"OPTIMAL", "FEASIBLE", "UNKNOWN"} or not result.assignments:
        if result.assignments:
            violations.append("Status sem escala operacional contém designações.")
        return {"valid": not violations, "violations": violations}

    days = _days(request.period.start_date, request.period.end_date)
    expected_slots = {(day, role) for day in days for role in ROLES}
    by_slot: dict[tuple[date, Role], list[Any]] = defaultdict(list)
    by_member: dict[str, list[date]] = defaultdict(list)
    member_by_id = {member.id: member for member in request.members}
    unavailability = {
        member.id: [item for item in request.unavailabilities if item.member_id == member.id]
        for member in request.members
    }
    historical_actual = {
        member.id: [
            service.actual.date
            for service in request.historical_services
            if service.actual.member_id == member.id
        ]
        for member in request.members
    }
    for assignment in result.assignments:
        by_slot[(assignment.date, assignment.role)].append(assignment)
        member = member_by_id.get(assignment.member_id)
        if member is None:
            violations.append(f"ID de designação desconhecido: {assignment.member_id}.")
            continue
        if assignment.date not in days:
            violations.append(f"Designação fora do período: {assignment.date}.")
        if (assignment.role == "auxiliary" and not member.can_auxiliary) or (
            assignment.role == "driver" and not member.can_driver
        ):
            violations.append(
                f"{assignment.member_id} não tem habilitação para {assignment.role}."
            )
        if member.entry_date > assignment.date or not member.active:
            violations.append(f"{assignment.member_id} não está ativo/elegível.")
        if any(
            item.start_date <= assignment.date <= item.end_date
            for item in unavailability[assignment.member_id]
        ):
            violations.append(
                f"{assignment.member_id} está indisponível em {assignment.date}."
            )
        by_member[assignment.member_id].append(assignment.date)
        if any(
            abs((assignment.date - actual_date).days) < 4
            for actual_date in historical_actual[assignment.member_id]
        ):
            violations.append(
                f"Descanso histórico violado por {assignment.member_id}."
            )
    if set(by_slot) != expected_slots or any(len(items) != 1 for items in by_slot.values()):
        violations.append("A escala não contém exatamente uma vaga por função/data.")
    for day in days:
        assigned_today = [
            assignment.member_id
            for assignment in result.assignments
            if assignment.date == day
        ]
        if len(assigned_today) != len(set(assigned_today)):
            violations.append(f"Militar ocupa duas funções em {day}.")
    for member_id, assigned_dates in by_member.items():
        ordered = sorted(assigned_dates)
        if any((later - earlier).days < 4 for earlier, later in zip(ordered, ordered[1:])):
            violations.append(f"Descanso mínimo violado por {member_id}.")
    return {"valid": not violations, "violations": violations}


def _independent_objective_validation(
    request: GenerationRequest,
    result: GenerationResult,
) -> list[str]:
    if not result.assignments:
        return []
    member_ids = {member.id for member in request.members}
    if any(
        assignment.member_id not in member_ids or assignment.role not in ROLES
        for assignment in result.assignments
    ):
        return ["Não foi possível recalcular objetivos: designação tem ID/função inválidos."]
    expected = expected_opportunities(request)
    historical = {member.id: {"auxiliary": 0, "driver": 0} for member in request.members}
    generated = {member.id: {"auxiliary": 0, "driver": 0} for member in request.members}
    for service in request.historical_services:
        historical[service.credit.member_id][service.credit.role] += 1
    for assignment in result.assignments:
        generated[assignment.member_id][assignment.role] += 1

    j1 = Fraction()
    j2 = Fraction()
    for member in request.members:
        baseline = request.fairness_baseline[member.id]
        expected_member = expected[member.id]
        historic_total = historical[member.id]["auxiliary"] + historical[member.id]["driver"]
        generated_total = generated[member.id]["auxiliary"] + generated[member.id]["driver"]
        j1 += abs(
            Fraction(historic_total + generated_total)
            - baseline.expected_total
            - expected_member["total"]
        )
        for role in ROLES:
            baseline_role = getattr(baseline, f"expected_{role}")
            j2 += abs(
                Fraction(historical[member.id][role] + generated[member.id][role])
                - baseline_role
                - expected_member[role]
            )

    weekly_expected: dict[date, dict[str, dict[str, Fraction]]] = defaultdict(
        lambda: defaultdict(lambda: {"auxiliary": Fraction(), "driver": Fraction()})
    )
    weekly_generated: dict[date, dict[str, Counter[str]]] = defaultdict(
        lambda: defaultdict(Counter)
    )
    for marginal in request.daily_marginals:
        week_start = marginal.date - timedelta(days=marginal.date.weekday())
        weekly_expected[week_start][marginal.member_id]["auxiliary"] += Fraction(
            marginal.auxiliary_units, request.expectation_scale
        )
        weekly_expected[week_start][marginal.member_id]["driver"] += Fraction(
            marginal.driver_units, request.expectation_scale
        )
    generated_dates: dict[str, list[date]] = defaultdict(list)
    for assignment in result.assignments:
        week_start = assignment.date - timedelta(days=assignment.date.weekday())
        weekly_generated[week_start][assignment.member_id][assignment.role] += 1
        generated_dates[assignment.member_id].append(assignment.date)

    j3 = Fraction()
    j4 = Fraction()
    for week_start in set(weekly_expected) | set(weekly_generated):
        for member in request.members:
            expected_roles = weekly_expected[week_start][member.id]
            generated_roles = weekly_generated[week_start][member.id]
            total_expected = expected_roles["auxiliary"] + expected_roles["driver"]
            total_generated = generated_roles["auxiliary"] + generated_roles["driver"]
            j3 += abs(Fraction(total_generated) - total_expected)
            for role in ROLES:
                j4 += abs(Fraction(generated_roles[role]) - expected_roles[role])

    p8 = 0
    for member in request.members:
        new_dates = sorted(generated_dates[member.id])
        actual_dates = [
            service.actual.date
            for service in request.historical_services
            if service.actual.member_id == member.id
        ]
        for index, first in enumerate(new_dates):
            for second in new_dates[index + 1 :]:
                p8 += max(0, 8 - (second - first).days)
            for actual in actual_dates:
                p8 += max(0, 8 - abs((first - actual).days))
    independently_computed = {
        "J1_total_accumulated": j1,
        "J2_functions_accumulated": j2,
        "J3_total_weekly": j3,
        "J4_functions_weekly": j4,
        "P8": Fraction(p8),
    }
    issues: list[str] = []
    if result.objective is None:
        return ["Escala válida sem métricas de objetivo na resposta."]
    for name, value in independently_computed.items():
        if result.objective.get(name) != value:
            issues.append(
                f"Objetivo {name} difere do recálculo independente: "
                f"{result.objective.get(name)} != {value}."
            )
    issues.extend(_engine_certification_issues(result, independently_computed))
    return issues


def _engine_certification_issues(
    result: GenerationResult,
    independently_computed: Mapping[str, Fraction] | None = None,
) -> list[str]:
    issues: list[str] = []
    statuses = result.solver.get("phase_statuses", {})
    last_certified = result.solver.get("last_certified_phase", 0)
    prefix = 0
    not_run_seen = False
    for index, phase in enumerate(L1_PHASES, start=1):
        status = statuses.get(phase)
        if status == "OPTIMAL":
            if not_run_seen:
                issues.append("Fase L1 certificada depois de uma fase não executada.")
            prefix += 1
            record = result.solver.get("phase_results", {}).get(phase, {})
            optimum = record.get("certified_optimum")
            candidate = record.get("candidate_objective")
            if optimum is None or candidate != optimum:
                issues.append(f"Ótimo CP-SAT da fase {phase} não está consistente.")
            if independently_computed is not None:
                objective_name = dict(L1_OBJECTIVES)[phase]
                scale = 1 if phase == "spacing" else result.solver.get(
                    "objective_scale", 0
                )
                scaled = independently_computed[objective_name] * scale
                if scaled.denominator != 1 or optimum != scaled.numerator:
                    issues.append(
                        f"Certificado da fase {phase} diverge do recálculo independente."
                    )
        elif status == "NOT_RUN":
            not_run_seen = True
        else:
            if index != prefix + 1:
                issues.append("Sequência L1 não parou na primeira fase não certificada.")
    if last_certified != prefix:
        issues.append(
            f"last_certified_phase={last_certified} diverge do prefixo ótimo {prefix}."
        )
    if result.status == "OPTIMAL" and (
        prefix != len(L1_PHASES) or any(statuses.get(phase) != "OPTIMAL" for phase in L1_PHASES)
    ):
        issues.append("Status OPTIMAL sem cinco fases L1 certificadas.")
    if result.status in {"FEASIBLE", "UNKNOWN"} and prefix == len(L1_PHASES):
        issues.append(
            f"Status {result.status} contradiz cinco fases L1 certificadas."
        )
    return issues


def _justice_report(
    request: GenerationRequest,
    result: GenerationResult,
    poc_result: Mapping[str, Any],
) -> list[dict[str, Any]]:
    poc_cells = _decode_integer_cells(
        poc_result["integer_conversion"]["integer_cells"],
        {member.id for member in request.members},
        set(_days(request.period.start_date, request.period.end_date)),
    )
    generated_dates: dict[str, dict[str, list[str]]] = {
        member.id: {"auxiliary": [], "driver": []} for member in request.members
    }
    for assignment in result.assignments:
        generated_dates[assignment.member_id][assignment.role].append(
            assignment.date.isoformat()
        )
    fairness = {item.member_id: item for item in result.fairness}
    rows = []
    for member in request.members:
        fairness_row = fairness.get(member.id)
        if fairness_row is None:
            continue
        generated_expectations = {
            role: sum(
                poc_cells[(member.id, day, role)]
                for day in _days(request.period.start_date, request.period.end_date)
            )
            for role in ROLES
        }
        generated_count = {
            role: len(generated_dates[member.id][role]) for role in ROLES
        }
        rows.append(
            {
                "member_id": member.id,
                "name": member.name,
                "historical_credits_K": fairness_row.historical_credits,
                "historical_expectations_B": {
                    "auxiliary": _fraction_json(
                        request.fairness_baseline[member.id].expected_auxiliary
                    ),
                    "driver": _fraction_json(
                        request.fairness_baseline[member.id].expected_driver
                    ),
                    "total": _fraction_json(
                        request.fairness_baseline[member.id].expected_total
                    ),
                },
                "new_expectations_E": {
                    role: _fraction_json(Fraction(units, request.expectation_scale))
                    for role, units in generated_expectations.items()
                }
                | {
                    "total": _fraction_json(
                        Fraction(sum(generated_expectations.values()), request.expectation_scale)
                    )
                },
                "assigned_X": {
                    **generated_count,
                    "total": sum(generated_count.values()),
                    "dates": generated_dates[member.id],
                },
                "difference_X_minus_E": {
                    role: _fraction_json(
                        Fraction(generated_count[role])
                        - Fraction(generated_expectations[role], request.expectation_scale)
                    )
                    for role in ROLES
                }
                | {
                    "total": _fraction_json(
                        Fraction(sum(generated_count.values()))
                        - Fraction(
                            sum(generated_expectations.values()),
                            request.expectation_scale,
                        )
                    )
                },
                "projected_credits_K_plus_X": fairness_row.projected_credits,
                "projected_expectations_B_plus_E": {
                    key: _fraction_json(value)
                    for key, value in fairness_row.projected_expected.items()
                },
                "cumulative_absolute_deviation": {
                    key: _fraction_json(value)
                    for key, value in fairness_row.absolute_deviation.items()
                },
            }
        )
    return rows


def _poc_summary(result: Mapping[str, Any]) -> dict[str, Any]:
    phase_certificates = result.get("phase_certificates", [])
    if not isinstance(phase_certificates, list):
        phase_certificates = []
    return {
        "status": result.get("status", "UNKNOWN"),
        "formula_version": result.get("formula_version"),
        "certificate_version": result.get("certificate_version"),
        "all_phases_certified": result.get("all_phases_certified", False),
        "stopping_reason": result.get("stopping_reason"),
        "input_sha256": result.get("input_sha256"),
        "configuration": result.get("configuration"),
        "solver_versions": result.get("solver_versions"),
        "input_snapshot": result.get("input_snapshot"),
        "phase_certificates": [
            {
                "phase": item.get("name"),
                "certified": item.get("certified"),
                "termination_reason": item.get("termination_reason"),
                "master_status": item.get("master_status"),
                "pricing_status": item.get("pricing_status"),
                "objective_original_units": item.get("objective_original_units"),
                "normalization": item.get("normalization"),
                "normalized_objective": item.get("normalized_objective"),
                "global_lower_bound": item.get("global_lower_bound"),
                "global_gap_upper_bound": item.get("global_gap_upper_bound"),
                "iterations": item.get("iterations"),
                "locks": item.get("locks", {}),
                "timing": item.get("timing"),
                "independent_validation": item.get("independent_validation"),
            }
            for item in phase_certificates
            if isinstance(item, Mapping)
        ],
        "rational_mixture_valid": result.get("rational_mixture_valid"),
        "mixture_validation": result.get("mixture_validation"),
        "rational_reconstruction": result.get("rational_reconstruction"),
        "rational_marginals": result.get("rational_marginals"),
        "rational_lock_checks": result.get("rational_lock_checks"),
        "operational_scale_valid": result.get("operational_scale_valid"),
        "integer_conversion": result.get("integer_conversion"),
        "converted_lock_checks": result.get("converted_lock_checks"),
        "conversion_objective_drift": result.get("conversion_objective_drift"),
        "conversion_preserves_objectives": result.get(
            "conversion_preserves_objectives"
        ),
    }


def _validate_schema(payload: Any, schema_path: Path) -> None:
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(payload)


def _member_report(member: ScenarioMember) -> dict[str, Any]:
    return {
        "id": member.id,
        "name": member.name,
        "active": member.active,
        "can_auxiliary": member.can_auxiliary,
        "can_driver": member.can_driver,
        "entry_date": member.entry_date.isoformat(),
    }


def _historical_side_json(side: HistoricalSide) -> dict[str, str]:
    return {
        "member_id": side.member_id,
        "date": side.date.isoformat(),
        "role": side.role,
    }


def _fraction(value: int | Fraction, label: str) -> Fraction:
    if isinstance(value, bool) or not isinstance(value, (int, Fraction)):
        raise IntegrationError(f"{label} deve ser inteiro ou Fraction exato.")
    fraction = Fraction(value)
    if fraction < 0:
        raise IntegrationError(f"{label} não pode ser negativo.")
    return fraction


def _fraction_json(value: Fraction) -> dict[str, int]:
    return {"numerator": value.numerator, "denominator": value.denominator}


def _days(start: date, end: date) -> tuple[date, ...]:
    return tuple(start + timedelta(days=offset) for offset in range((end - start).days + 1))


def _is_uuid(value: str) -> bool:
    try:
        UUID(value)
    except ValueError:
        return False
    return True


def _parse_iso_date(value: Any, label: str) -> date:
    if not isinstance(value, str):
        raise IntegrationError(f"A {label} deve usar o formato AAAA-MM-DD.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError as error:
        raise IntegrationError(
            f"A {label} deve usar o formato AAAA-MM-DD."
        ) from error
    if parsed.isoformat() != value:
        raise IntegrationError(f"A {label} deve usar o formato AAAA-MM-DD.")
    return parsed
