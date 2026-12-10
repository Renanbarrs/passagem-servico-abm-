from __future__ import annotations

from datetime import date, timedelta
from fractions import Fraction
from typing import Any

from .models import (
    Credit,
    DailyMarginal,
    Execution,
    FairnessBaseline,
    GenerationRequest,
    HistoricalService,
    Member,
    Period,
    Role,
    Unavailability,
)

SCHEMA_VERSION = 2
ROLES = {"auxiliary", "driver"}
UNAVAILABILITY_KINDS = {
    "vacation",
    "leave",
    "absence",
    "course",
    "manual",
    "other",
}


class InputValidationError(ValueError):
    pass


def load_request(payload: Any) -> GenerationRequest:
    data = _object(payload, "request")
    _require_keys(
        data,
        "request",
        {
            "schema_version",
            "period",
            "members",
            "unavailabilities",
            "fairness_baseline",
            "historical_services",
            "expectations",
        },
    )
    if (
        isinstance(data.get("schema_version"), bool)
        or data.get("schema_version") != SCHEMA_VERSION
    ):
        raise InputValidationError(
            f"schema_version deve ser {SCHEMA_VERSION}."
        )

    period_data = _object(data.get("period"), "period")
    _require_keys(period_data, "period", {"start_date", "end_date"})
    period = Period(
        start_date=_date(period_data.get("start_date"), "period.start_date"),
        end_date=_date(period_data.get("end_date"), "period.end_date"),
    )
    if period.end_date < period.start_date:
        raise InputValidationError(
            "period.end_date não pode ser anterior a period.start_date."
        )

    members_data = _array(data.get("members"), "members")
    members = tuple(
        _member(item, f"members[{index}]")
        for index, item in enumerate(members_data)
    )
    if not members:
        raise InputValidationError("Informe ao menos um militar.")

    member_ids = [member.id for member in members]
    if len(set(member_ids)) != len(member_ids):
        raise InputValidationError("Os IDs dos militares devem ser únicos.")
    member_by_id = {member.id: member for member in members}

    unavailabilities_data = _array(
        data.get("unavailabilities"), "unavailabilities"
    )
    unavailabilities = tuple(
        _unavailability(item, f"unavailabilities[{index}]")
        for index, item in enumerate(unavailabilities_data)
    )
    for item in unavailabilities:
        if item.member_id not in member_by_id:
            raise InputValidationError(
                f"Indisponibilidade referencia militar desconhecido: {item.member_id}."
            )

    baseline_data = _object(
        data.get("fairness_baseline"), "fairness_baseline"
    )
    if set(baseline_data) != set(member_ids):
        raise InputValidationError(
            "fairness_baseline deve ter exatamente uma entrada por militar."
        )
    fairness_baseline = {
        member_id: _baseline(value, f"fairness_baseline.{member_id}")
        for member_id, value in baseline_data.items()
    }
    for member in members:
        if member.entry_date >= period.start_date:
            baseline = fairness_baseline[member.id]
            if any(
                (
                    baseline.expected_total,
                    baseline.expected_auxiliary,
                    baseline.expected_driver,
                )
            ):
                raise InputValidationError(
                    f"fairness_baseline.{member.id} deve ser zero, pois a data de entrada "
                    "é igual ou posterior ao início do período."
                )

    history_data = _array(
        data.get("historical_services"), "historical_services"
    )
    historical_services = tuple(
        _historical_service(item, f"historical_services[{index}]")
        for index, item in enumerate(history_data)
    )
    for item in historical_services:
        for member_id, service_date in (
            (item.credit.member_id, item.credit.date),
            (item.actual.member_id, item.actual.date),
        ):
            if member_id not in member_by_id:
                raise InputValidationError(
                    f"Histórico referencia militar desconhecido: {member_id}."
                )
            if service_date < member_by_id[member_id].entry_date:
                raise InputValidationError(
                    f"O histórico do militar {member_id} antecede sua entrada na escala."
                )
        if (
            item.credit.date >= period.start_date
            or item.actual.date >= period.start_date
        ):
            raise InputValidationError(
                "O histórico informado deve anteceder o início do período solicitado."
            )
    _validate_historical_assignments(historical_services)

    expectations_data = _object(data.get("expectations"), "expectations")
    _require_keys(
        expectations_data,
        "expectations",
        {"scale", "daily_marginals"},
    )
    expectation_scale = _positive_integer(
        expectations_data.get("scale"), "expectations.scale"
    )
    daily_marginals = _daily_marginals(
        expectations_data.get("daily_marginals"),
        period,
        members,
        unavailabilities,
        historical_services,
        expectation_scale,
    )

    return GenerationRequest(
        period=period,
        members=members,
        unavailabilities=unavailabilities,
        fairness_baseline=fairness_baseline,
        historical_services=historical_services,
        expectation_scale=expectation_scale,
        daily_marginals=daily_marginals,
    )


def _validate_historical_assignments(
    services: tuple[HistoricalService, ...],
) -> None:
    credited_slots: set[tuple[date, Role]] = set()
    credited_member_days: set[tuple[str, date]] = set()
    actual_slots: set[tuple[date, Role]] = set()
    actual_member_days: set[tuple[str, date]] = set()

    for service in services:
        credit_slot = (service.credit.date, service.credit.role)
        if credit_slot in credited_slots:
            raise InputValidationError(
                "O histórico de créditos contém mais de uma pessoa na mesma vaga e data."
            )
        credited_slots.add(credit_slot)

        credit_member_day = (service.credit.member_id, service.credit.date)
        if credit_member_day in credited_member_days:
            raise InputValidationError(
                "O histórico de créditos atribui mais de uma função ao mesmo militar na mesma data."
            )
        credited_member_days.add(credit_member_day)

        actual_slot = (service.actual.date, service.actual.role)
        if actual_slot in actual_slots:
            raise InputValidationError(
                "O histórico de execuções contém mais de uma pessoa na mesma vaga e data."
            )
        actual_slots.add(actual_slot)

        actual_member_day = (service.actual.member_id, service.actual.date)
        if actual_member_day in actual_member_days:
            raise InputValidationError(
                "O histórico de execuções atribui mais de uma função ao mesmo militar na mesma data."
            )
        actual_member_days.add(actual_member_day)


def _member(value: Any, path: str) -> Member:
    data = _object(value, path)
    _require_keys(
        data,
        path,
        {
            "id",
            "name",
            "active",
            "can_auxiliary",
            "can_driver",
            "entry_date",
        },
    )
    member = Member(
        id=_nonempty_string(data.get("id"), f"{path}.id"),
        name=_nonempty_string(data.get("name"), f"{path}.name"),
        active=_boolean(data.get("active"), f"{path}.active"),
        can_auxiliary=_boolean(
            data.get("can_auxiliary"), f"{path}.can_auxiliary"
        ),
        can_driver=_boolean(data.get("can_driver"), f"{path}.can_driver"),
        entry_date=_date(data.get("entry_date"), f"{path}.entry_date"),
    )
    if member.can_driver and not member.can_auxiliary:
        raise InputValidationError(
            f"{path}: quem pode ser Condutor também deve poder ser Auxiliar."
        )
    if member.active and not (member.can_auxiliary or member.can_driver):
        raise InputValidationError(
            f"{path}: militar ativo precisa estar habilitado para ao menos uma função."
        )
    return member


def _unavailability(value: Any, path: str) -> Unavailability:
    data = _object(value, path)
    _require_keys(
        data,
        path,
        {"member_id", "start_date", "end_date", "kind", "notes"},
    )
    start_date = _date(data.get("start_date"), f"{path}.start_date")
    end_date = _date(data.get("end_date"), f"{path}.end_date")
    if end_date < start_date:
        raise InputValidationError(
            f"{path}.end_date não pode ser anterior à data inicial."
        )
    kind = _nonempty_string(data.get("kind"), f"{path}.kind")
    if kind not in UNAVAILABILITY_KINDS:
        raise InputValidationError(
            f"{path}.kind deve ser um destes valores: "
            f"{', '.join(sorted(UNAVAILABILITY_KINDS))}."
        )
    notes = data["notes"]
    if not isinstance(notes, str):
        raise InputValidationError(f"{path}.notes deve ser texto.")
    return Unavailability(
        member_id=_nonempty_string(data.get("member_id"), f"{path}.member_id"),
        start_date=start_date,
        end_date=end_date,
        kind=kind,
        notes=notes,
    )


def _baseline(value: Any, path: str) -> FairnessBaseline:
    data = _object(value, path)
    _require_keys(
        data,
        path,
        {"expected_total", "expected_auxiliary", "expected_driver"},
    )
    baseline = FairnessBaseline(
        expected_total=_fraction(data.get("expected_total"), f"{path}.expected_total"),
        expected_auxiliary=_fraction(
            data.get("expected_auxiliary"), f"{path}.expected_auxiliary"
        ),
        expected_driver=_fraction(
            data.get("expected_driver"), f"{path}.expected_driver"
        ),
    )
    if baseline.expected_total != (
        baseline.expected_auxiliary + baseline.expected_driver
    ):
        raise InputValidationError(
            f"{path}.expected_total deve ser a soma exata das expectativas por função."
        )
    return baseline


def _daily_marginals(
    value: Any,
    period: Period,
    members: tuple[Member, ...],
    unavailabilities: tuple[Unavailability, ...],
    historical_services: tuple[HistoricalService, ...],
    scale: int,
) -> tuple[DailyMarginal, ...]:
    records = _array(value, "expectations.daily_marginals")
    days = _days_between(period.start_date, period.end_date)
    member_by_id = {member.id: member for member in members}
    unavailable_by_member = {
        member.id: [
            item for item in unavailabilities if item.member_id == member.id
        ]
        for member in members
    }
    actual_dates_by_member = {
        member.id: [
            service.actual.date
            for service in historical_services
            if service.actual.member_id == member.id
        ]
        for member in members
    }
    parsed: dict[tuple[date, str], DailyMarginal] = {}
    for index, value in enumerate(records):
        path = f"expectations.daily_marginals[{index}]"
        data = _object(value, path)
        _require_keys(
            data,
            path,
            {
                "date",
                "member_id",
                "auxiliary_units",
                "driver_units",
            },
        )
        service_date = _date(data.get("date"), f"{path}.date")
        member_id = _nonempty_string(
            data.get("member_id"), f"{path}.member_id"
        )
        if service_date not in days:
            raise InputValidationError(
                f"{path}.date deve estar dentro do período solicitado."
            )
        if member_id not in member_by_id:
            raise InputValidationError(
                f"{path}.member_id referencia militar desconhecido: {member_id}."
            )
        key = (service_date, member_id)
        if key in parsed:
            raise InputValidationError(
                f"Há marginais diárias duplicadas para {member_id} em "
                f"{service_date.isoformat()}."
            )
        units: dict[str, int] = {}
        for role in ("auxiliary", "driver"):
            field = f"{role}_units"
            units[role] = _nonnegative_integer(data.get(field), f"{path}.{field}")
            if units[role] > scale:
                raise InputValidationError(
                    f"{path}.{field} não pode exceder expectations.scale."
                )
        if units["auxiliary"] + units["driver"] > scale:
            raise InputValidationError(
                f"{path}: a marginal total diária não pode exceder uma designação."
            )
        parsed[key] = DailyMarginal(
            date=service_date,
            member_id=member_id,
            auxiliary_units=units["auxiliary"],
            driver_units=units["driver"],
        )

    expected_keys = {
        (service_date, member.id)
        for service_date in days
        for member in members
    }
    if set(parsed) != expected_keys:
        missing = len(expected_keys - set(parsed))
        raise InputValidationError(
            "expectations.daily_marginals deve conter exatamente uma linha "
            f"por militar e data; faltam {missing} linha(s)."
        )

    for service_date in days:
        role_totals = {"auxiliary": 0, "driver": 0}
        role_eligibility = {"auxiliary": 0, "driver": 0}
        for member in members:
            marginal = parsed[(service_date, member.id)]
            availability = unavailable_by_member[member.id]
            actual_dates = actual_dates_by_member[member.id]
            for role in ("auxiliary", "driver"):
                permitted = (
                    member.can_auxiliary if role == "auxiliary" else member.can_driver
                )
                eligible = (
                    member.active
                    and permitted
                    and member.entry_date <= service_date
                    and not any(
                        item.start_date <= service_date <= item.end_date
                        for item in availability
                    )
                    and not any(
                        abs((service_date - actual_date).days) < 4
                        for actual_date in actual_dates
                    )
                )
                units = getattr(marginal, f"{role}_units")
                if not eligible and units:
                    raise InputValidationError(
                        f"A marginal {role} de {member.id} em "
                        f"{service_date.isoformat()} deve ser zero, pois o militar "
                        "não está elegível nessa data."
                    )
                role_eligibility[role] += int(eligible)
                role_totals[role] += units
        for role in ("auxiliary", "driver"):
            required_total = scale if role_eligibility[role] else 0
            if role_totals[role] != required_total:
                raise InputValidationError(
                    f"As marginais {role} de {service_date.isoformat()} devem "
                    f"somar {required_total} unidades (escala {scale})."
                )

    return tuple(
        sorted(parsed.values(), key=lambda item: (item.date, item.member_id))
    )


def _days_between(start_date: date, end_date: date) -> list[date]:
    return [
        start_date + timedelta(days=offset)
        for offset in range((end_date - start_date).days + 1)
    ]


def _historical_service(value: Any, path: str) -> HistoricalService:
    data = _object(value, path)
    _require_keys(data, path, {"credit", "actual"})
    credit_data = _object(data.get("credit"), f"{path}.credit")
    _require_keys(credit_data, f"{path}.credit", {"date", "role", "member_id"})
    actual_data = _object(data.get("actual"), f"{path}.actual")
    _require_keys(actual_data, f"{path}.actual", {"date", "role", "member_id"})
    return HistoricalService(
        credit=Credit(
            date=_date(credit_data.get("date"), f"{path}.credit.date"),
            role=_role(credit_data.get("role"), f"{path}.credit.role"),
            member_id=_nonempty_string(
                credit_data.get("member_id"), f"{path}.credit.member_id"
            ),
        ),
        actual=Execution(
            date=_date(actual_data.get("date"), f"{path}.actual.date"),
            role=_role(actual_data.get("role"), f"{path}.actual.role"),
            member_id=_nonempty_string(
                actual_data.get("member_id"), f"{path}.actual.member_id"
            ),
        ),
    )


def _fraction(value: Any, path: str) -> Fraction:
    data = _object(value, path)
    _require_keys(data, path, {"numerator", "denominator"})
    numerator = data.get("numerator")
    denominator = data.get("denominator")
    if (
        isinstance(numerator, bool)
        or not isinstance(numerator, int)
        or numerator < 0
    ):
        raise InputValidationError(f"{path}.numerator deve ser inteiro não negativo.")
    if (
        isinstance(denominator, bool)
        or not isinstance(denominator, int)
        or denominator <= 0
    ):
        raise InputValidationError(f"{path}.denominator deve ser inteiro positivo.")
    return Fraction(numerator, denominator)


def _nonnegative_integer(value: Any, path: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise InputValidationError(f"{path} deve ser inteiro não negativo.")
    if value >= 2**62:
        raise InputValidationError(f"{path} excede o limite seguro de inteiros.")
    return value


def _positive_integer(value: Any, path: str) -> int:
    parsed = _nonnegative_integer(value, path)
    if parsed == 0:
        raise InputValidationError(f"{path} deve ser inteiro positivo.")
    return parsed


def _role(value: Any, path: str) -> Role:
    if not isinstance(value, str) or value not in ROLES:
        raise InputValidationError(
            f"{path} deve ser 'auxiliary' ou 'driver'."
        )
    return value


def _date(value: Any, path: str) -> date:
    if not isinstance(value, str):
        raise InputValidationError(f"{path} deve ser uma data ISO YYYY-MM-DD.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError as error:
        raise InputValidationError(
            f"{path} deve ser uma data válida no formato YYYY-MM-DD."
        ) from error
    if parsed.isoformat() != value:
        raise InputValidationError(
            f"{path} deve ser uma data ISO no formato YYYY-MM-DD."
        )
    return parsed


def _object(value: Any, path: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise InputValidationError(f"{path} deve ser um objeto JSON.")
    return value


def _require_keys(data: dict[str, Any], path: str, expected: set[str]) -> None:
    missing = expected - data.keys()
    unexpected = data.keys() - expected
    if missing:
        raise InputValidationError(
            f"{path} não contém os campos obrigatórios: {', '.join(sorted(missing))}."
        )
    if unexpected:
        raise InputValidationError(
            f"{path} contém campos não permitidos: {', '.join(sorted(unexpected))}."
        )


def _array(value: Any, path: str) -> list[Any]:
    if not isinstance(value, list):
        raise InputValidationError(f"{path} deve ser uma lista JSON.")
    return value


def _boolean(value: Any, path: str) -> bool:
    if not isinstance(value, bool):
        raise InputValidationError(f"{path} deve ser booleano.")
    return value


def _nonempty_string(value: Any, path: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise InputValidationError(f"{path} deve ser texto não vazio.")
    return value.strip()
