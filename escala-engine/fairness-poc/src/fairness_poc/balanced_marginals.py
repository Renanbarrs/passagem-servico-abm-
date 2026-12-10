from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from fractions import Fraction
from math import lcm
from typing import Mapping, Sequence

from ortools.graph.python import min_cost_flow

RoleCoordinate = tuple[str, date, str]
WeeklyCoordinate = tuple[str, date, str]
AccumulatedCoordinate = tuple[str, str]


class MarginalConversionError(ValueError):
    pass


SAFE_INT64_LIMIT = 2**62


@dataclass(frozen=True)
class BalancedMarginalConversion:
    scale: int
    members: tuple[str, ...]
    dates: tuple[date, ...]
    roles: tuple[str, ...]
    original_marginals: dict[RoleCoordinate, Fraction]
    integer_cells: dict[RoleCoordinate, int]
    daily_totals: dict[tuple[str, date], int]
    weekly_units: dict[WeeklyCoordinate, int]
    accumulated_units: dict[AccumulatedCoordinate, int]
    cell_errors: dict[RoleCoordinate, Fraction]
    accumulated_errors: dict[AccumulatedCoordinate, Fraction]
    rounding_objective: Fraction
    role_conservation_valid: bool
    total_identity_valid: bool
    cp_sat_safe: bool
    cp_sat_safe_bound: int
    cp_sat_safe_limit: int
    lexicographic_tie_break: bool


def convert_marginals_by_flow(
    marginals: Mapping[RoleCoordinate, int | Fraction],
    members: Sequence[str],
    dates: Sequence[date],
    roles: Sequence[str] = ("auxiliary", "driver"),
    *,
    scale: int = 10**6,
    cp_sat_safe_limit: int = 2**62,
) -> BalancedMarginalConversion:
    """Convert exact daily marginals to balanced integer units by min-cost flow.

    The implementation requires exact rational inputs, normally recalculated
    from a validated rational mixture. It is intentionally not wired into the
    existing PoC execution pipeline.
    """
    if isinstance(scale, bool) or not isinstance(scale, int) or scale <= 0:
        raise MarginalConversionError("Q deve ser um inteiro positivo.")
    if (
        isinstance(cp_sat_safe_limit, bool)
        or not isinstance(cp_sat_safe_limit, int)
        or cp_sat_safe_limit <= 0
    ):
        raise MarginalConversionError("O limite seguro do CP-SAT deve ser positivo.")
    effective_safe_limit = min(cp_sat_safe_limit, SAFE_INT64_LIMIT)
    member_ids = tuple(sorted(members))
    service_dates = tuple(sorted(dates))
    requested_roles = tuple(roles)
    role_names = ("auxiliary", "driver")
    if not member_ids or not service_dates or not role_names:
        raise MarginalConversionError("Informe militares, datas e funções.")
    if len(set(member_ids)) != len(member_ids):
        raise MarginalConversionError("Os IDs dos militares devem ser únicos.")
    if len(set(service_dates)) != len(service_dates):
        raise MarginalConversionError("As datas devem ser únicas.")
    if set(requested_roles) != set(role_names) or len(requested_roles) != len(role_names):
        raise MarginalConversionError(
            "As funções devem ser exatamente 'auxiliary' e 'driver'."
        )
    if any(not isinstance(member_id, str) or not member_id for member_id in member_ids):
        raise MarginalConversionError("Cada militar deve ter ID estável não vazio.")
    if any(not isinstance(service_date, date) for service_date in service_dates):
        raise MarginalConversionError("Todas as datas devem ser objetos date.")

    member_set, date_set, role_set = set(member_ids), set(service_dates), set(role_names)
    if any(not isinstance(key, tuple) or len(key) != 3 for key in marginals):
        raise MarginalConversionError(
            "Cada coordenada de marginal deve ser (militar, data, função)."
        )
    unknown = {
        key
        for key in marginals
        if key[0] not in member_set or key[1] not in date_set or key[2] not in role_set
    }
    if unknown:
        raise MarginalConversionError(
            f"Marginais referenciam coordenadas desconhecidas: {sorted(unknown, key=str)[:3]}."
        )

    exact: dict[RoleCoordinate, Fraction] = {}
    for service_date in service_dates:
        for member_id in member_ids:
            for role in role_names:
                value = marginals.get((member_id, service_date, role), Fraction())
                if isinstance(value, bool) or not isinstance(value, (int, Fraction)):
                    raise MarginalConversionError(
                        "As marginais devem ser inteiros ou Fractions exatos; "
                        "floats precisam ser reconstruídos antes da conversão."
                    )
                fraction = Fraction(value)
                if fraction < 0 or fraction > 1:
                    raise MarginalConversionError(
                        f"Marginal fora de [0, 1]: {member_id}/{service_date}/{role}={fraction}."
                    )
                exact[(member_id, service_date, role)] = fraction

        for role in role_names:
            role_sum = sum(
                (exact[(member_id, service_date, role)] for member_id in member_ids),
                Fraction(),
            )
            if role_sum != 1:
                raise MarginalConversionError(
                    f"As marginais de {role} em {service_date} somam {role_sum}, não 1."
                )
        for member_id in member_ids:
            total = sum(
                (exact[(member_id, service_date, role)] for role in role_names),
                Fraction(),
            )
            if total > 1:
                raise MarginalConversionError(
                    f"Marginal total diária excede 1 para {member_id}/{service_date}: {total}."
                )

    integer_cells: dict[RoleCoordinate, int] = {}
    objective = Fraction()
    for service_date in service_dates:
        day_marginals = {
            (member_id, role): exact[(member_id, service_date, role)]
            for member_id in member_ids
            for role in role_names
        }
        selected, day_objective = _convert_one_day(
            member_ids,
            role_names,
            day_marginals,
            scale,
        )
        objective += day_objective
        for (member_id, role), units in selected.items():
            integer_cells[(member_id, service_date, role)] = units

    daily_totals = {
        (member_id, service_date): sum(
            integer_cells[(member_id, service_date, role)] for role in role_names
        )
        for service_date in service_dates
        for member_id in member_ids
    }
    weekly_units: dict[WeeklyCoordinate, int] = {}
    accumulated_units: dict[AccumulatedCoordinate, int] = {}
    for member_id in member_ids:
        for role in role_names:
            accumulated_units[(member_id, role)] = sum(
                integer_cells[(member_id, service_date, role)]
                for service_date in service_dates
            )
            for service_date in service_dates:
                week_start = date.fromordinal(
                    service_date.toordinal() - service_date.weekday()
                )
                key = (member_id, week_start, role)
                weekly_units[key] = weekly_units.get(key, 0) + integer_cells[
                    (member_id, service_date, role)
                ]
        accumulated_units[(member_id, "total")] = sum(
            accumulated_units[(member_id, role)] for role in role_names
        )
        weekly_starts = {
            date.fromordinal(service_date.toordinal() - service_date.weekday())
            for service_date in service_dates
        }
        for week_start in weekly_starts:
            weekly_units[(member_id, week_start, "total")] = sum(
                weekly_units.get((member_id, week_start, role), 0)
                for role in role_names
            )

    cell_errors = {
        coordinate: abs(Fraction(units, scale) - exact[coordinate])
        for coordinate, units in integer_cells.items()
    }
    accumulated_errors: dict[AccumulatedCoordinate, Fraction] = {}
    for member_id in member_ids:
        for role in (*role_names, "total"):
            converted = Fraction(accumulated_units[(member_id, role)], scale)
            original = sum(
                (
                    exact[(member_id, service_date, role)]
                    for service_date in service_dates
                ),
                Fraction(),
            ) if role != "total" else sum(
                (
                    exact[(member_id, service_date, current_role)]
                    for service_date in service_dates
                    for current_role in role_names
                ),
                Fraction(),
            )
            accumulated_errors[(member_id, role)] = abs(converted - original)

    safe_bound = 2 * len(member_ids) * len(service_dates) * scale
    if safe_bound >= effective_safe_limit:
        raise MarginalConversionError(
            f"Limite conservador de inteiros {safe_bound} excede "
            f"o limite seguro configurado {effective_safe_limit}."
        )

    result = BalancedMarginalConversion(
        scale=scale,
        members=member_ids,
        dates=service_dates,
        roles=role_names,
        original_marginals=exact,
        integer_cells=integer_cells,
        daily_totals=daily_totals,
        weekly_units=weekly_units,
        accumulated_units=accumulated_units,
        cell_errors=cell_errors,
        accumulated_errors=accumulated_errors,
        rounding_objective=objective,
        role_conservation_valid=True,
        total_identity_valid=True,
        cp_sat_safe=True,
        cp_sat_safe_bound=safe_bound,
        cp_sat_safe_limit=effective_safe_limit,
        lexicographic_tie_break=True,
    )
    violations = validate_balanced_conversion(result)
    if violations:
        raise MarginalConversionError(
            "A validação independente da conversão falhou: " + "; ".join(violations)
        )
    return result


def validate_balanced_conversion(
    result: BalancedMarginalConversion,
) -> tuple[str, ...]:
    """Recheck the output from its inputs without calling the flow solver."""
    violations: list[str] = []
    scale = result.scale
    if scale <= 0:
        return ("Q não é positivo.",)
    if len(set(result.members)) != len(result.members):
        violations.append("IDs de militares duplicados no resultado.")
    if len(set(result.dates)) != len(result.dates):
        violations.append("Datas duplicadas no resultado.")
    if len(set(result.roles)) != len(result.roles):
        violations.append("Funções duplicadas no resultado.")
    for service_date in result.dates:
        for role in result.roles:
            original_role_sum = sum(
                (
                    result.original_marginals[(member_id, service_date, role)]
                    for member_id in result.members
                ),
                Fraction(),
            )
            if original_role_sum != 1:
                violations.append(
                    f"Marginais originais de {role}/{service_date} não somam 1."
                )
            units = sum(
                result.integer_cells.get((member_id, service_date, role), -1)
                for member_id in result.members
            )
            if units != scale:
                violations.append(
                    f"Conservação falhou para {role}/{service_date}: {units} != {scale}."
                )
        for member_id in result.members:
            cell_total = sum(
                result.integer_cells.get((member_id, service_date, role), -1)
                for role in result.roles
            )
            if cell_total != result.daily_totals.get((member_id, service_date)):
                violations.append(f"Total diário inconsistente para {member_id}/{service_date}.")
            original_total = sum(
                (
                    result.original_marginals[(member_id, service_date, role)]
                    for role in result.roles
                ),
                Fraction(),
            )
            if original_total > 1:
                violations.append(
                    f"Marginal total original excede 1 para {member_id}/{service_date}."
                )
            lower = _floor(original_total * scale)
            upper = _ceil(original_total * scale)
            if not lower <= cell_total <= upper:
                violations.append(
                    f"Total diário fora de floor/ceil para {member_id}/{service_date}."
                )
            for role in result.roles:
                coordinate = (member_id, service_date, role)
                units = result.integer_cells.get(coordinate, -1)
                marginal = result.original_marginals[coordinate]
                if not _floor(marginal * scale) <= units <= _ceil(marginal * scale):
                    violations.append(f"Célula fora de floor/ceil: {coordinate}.")
                if abs(Fraction(units, scale) - marginal) >= Fraction(1, scale):
                    violations.append(f"Erro de célula não é menor que 1/Q: {coordinate}.")
                if result.cell_errors.get(coordinate) != abs(
                    Fraction(units, scale) - marginal
                ):
                    violations.append(f"Erro de célula registrado incorretamente: {coordinate}.")

    for member_id in result.members:
        for role in result.roles:
            independently_accumulated = sum(
                result.integer_cells[(member_id, service_date, role)]
                for service_date in result.dates
            )
            if independently_accumulated != result.accumulated_units.get((member_id, role)):
                violations.append(f"Acumulado incorreto para {member_id}/{role}.")
        role_sum = sum(
            result.accumulated_units.get((member_id, role), -1)
            for role in result.roles
        )
        if role_sum != result.accumulated_units.get((member_id, "total")):
            violations.append(f"Identidade total/funções incorreta para {member_id}.")
        for role in (*result.roles, "total"):
            error = result.accumulated_errors.get((member_id, role))
            original = sum(
                (
                    result.original_marginals[(member_id, service_date, role)]
                    for service_date in result.dates
                ),
                Fraction(),
            ) if role != "total" else sum(
                (
                    result.original_marginals[(member_id, service_date, current_role)]
                    for service_date in result.dates
                    for current_role in result.roles
                ),
                Fraction(),
            )
            expected_error = abs(
                Fraction(result.accumulated_units[(member_id, role)], scale)
                - original
            )
            if error != expected_error:
                violations.append(f"Erro acumulado registrado incorretamente para {member_id}/{role}.")
            if error is None or error > Fraction(len(result.dates), scale):
                violations.append(f"Erro acumulado excede D/Q para {member_id}/{role}.")

    for key, units in result.weekly_units.items():
        member_id, week_start, role = key
        dates_in_week = tuple(
            service_date
            for service_date in result.dates
            if date.fromordinal(service_date.toordinal() - service_date.weekday())
            == week_start
        )
        roles = result.roles if role == "total" else (role,)
        expected = sum(
            result.integer_cells[(member_id, service_date, current_role)]
            for service_date in dates_in_week
            for current_role in roles
        )
        if units != expected:
            violations.append(f"Acumulado semanal incorreto para {key}.")
    independently_computed_objective = sum(
        (
            (
                Fraction(result.integer_cells[coordinate])
                - result.original_marginals[coordinate] * scale
            ) ** 2
            for coordinate in result.integer_cells
        ),
        Fraction(),
    )
    if independently_computed_objective != result.rounding_objective:
        violations.append("Objetivo quadrático de arredondamento registrado incorretamente.")
    safe_bound = 2 * len(result.members) * len(result.dates) * scale
    if result.cp_sat_safe_bound != safe_bound:
        violations.append("Limite seguro de inteiros registrado incorretamente.")
    if result.cp_sat_safe_limit != min(result.cp_sat_safe_limit, SAFE_INT64_LIMIT):
        violations.append("Limite seguro configurado é inválido.")
    if result.cp_sat_safe != (safe_bound < result.cp_sat_safe_limit):
        violations.append("Status de segurança de inteiros inconsistente.")
    return tuple(violations)


def _convert_one_day(
    members: tuple[str, ...],
    roles: tuple[str, ...],
    marginals: Mapping[tuple[str, str], Fraction],
    scale: int,
) -> tuple[dict[tuple[str, str], int], Fraction]:
    floors: dict[tuple[str, str], int] = {}
    fractions: dict[tuple[str, str], Fraction] = {}
    for member_id in members:
        for role in roles:
            scaled = marginals[(member_id, role)] * scale
            floor = _floor(scaled)
            floors[(member_id, role)] = floor
            fractions[(member_id, role)] = scaled - floor

    role_needs = {
        role: scale - sum(floors[(member_id, role)] for member_id in members)
        for role in roles
    }
    if any(need < 0 for need in role_needs.values()):
        raise MarginalConversionError("Marginais excedem a conservação diária.")

    total_bounds: dict[str, tuple[int, int]] = {}
    for member_id in members:
        base = sum(floors[(member_id, role)] for role in roles)
        total = sum((marginals[(member_id, role)] for role in roles), Fraction()) * scale
        total_bounds[member_id] = (_floor(total) - base, _ceil(total) - base)
        lower, upper = total_bounds[member_id]
        if lower < 0 or upper < lower or upper > len(roles):
            raise MarginalConversionError(
                f"Limites totais incompatíveis para {member_id}: {lower}..{upper}."
            )

    candidates = [
        (member_id, role)
        for member_id in members
        for role in roles
        if fractions[(member_id, role)] > 0
    ]
    denominator = lcm(
        *(fraction.denominator for fraction in fractions.values())
    ) if fractions else 1
    if denominator <= 0:
        denominator = 1
    exact_costs = {
        coordinate: (1 - 2 * fractions[coordinate]) * denominator
        for coordinate in candidates
    }
    if any(cost.denominator != 1 for cost in exact_costs.values()):
        raise MarginalConversionError("Não foi possível escalar os custos como inteiros exatos.")
    costs = {coordinate: int(cost) for coordinate, cost in exact_costs.items()}
    if 2 * max(1, len(candidates)) * denominator >= SAFE_INT64_LIMIT:
        raise MarginalConversionError(
            "Custos inteiros do fluxo excedem o limite seguro de 64 bits."
        )

    initial = _solve_day_flow(
        members, roles, candidates, role_needs, total_bounds, costs, {}, denominator
    )
    if initial is None:
        raise MarginalConversionError("O fluxo inteiro das marginais é inviável.")
    selected_ups, optimum_cost = initial
    fixed: dict[tuple[str, str], int] = {}
    incumbent = set(selected_ups)
    for coordinate in sorted(candidates, key=lambda item: (item[0], roles.index(item[1]))):
        if coordinate not in incumbent:
            fixed[coordinate] = 0
            continue
        trial_fixed = dict(fixed)
        trial_fixed[coordinate] = 0
        trial = _solve_day_flow(
            members,
            roles,
            candidates,
            role_needs,
            total_bounds,
            costs,
            trial_fixed,
            denominator,
        )
        if trial is not None and trial[1] == optimum_cost:
            fixed[coordinate] = 0
            incumbent = set(trial[0])
        else:
            fixed[coordinate] = 1

    final = _solve_day_flow(
        members,
        roles,
        candidates,
        role_needs,
        total_bounds,
        costs,
        fixed,
        denominator,
    )
    if final is None or final[1] != optimum_cost:
        raise MarginalConversionError("Falha ao confirmar o desempate lexicográfico.")
    selected_ups = set(final[0])
    output = {
        (member_id, role): floors[(member_id, role)]
        + int((member_id, role) in selected_ups)
        for member_id in members
        for role in roles
    }
    objective = sum(
        (
            (Fraction(output[coordinate]) - marginals[coordinate] * scale) ** 2
            for coordinate in output
        ),
        Fraction(),
    )
    return output, objective


def _solve_day_flow(
    members: tuple[str, ...],
    roles: tuple[str, ...],
    candidates: list[tuple[str, str]],
    role_needs: Mapping[str, int],
    total_bounds: Mapping[str, tuple[int, int]],
    costs: Mapping[tuple[str, str], int],
    fixed: Mapping[tuple[str, str], int],
    cost_denominator: int,
) -> tuple[set[tuple[str, str]], int] | None:
    fixed_role = {role: 0 for role in roles}
    fixed_member = {member_id: 0 for member_id in members}
    for (member_id, role), value in fixed.items():
        if value not in (0, 1) or (member_id, role) not in candidates:
            if value:
                return None
            continue
        fixed_role[role] += value
        fixed_member[member_id] += value

    remaining_role = {role: role_needs[role] - fixed_role[role] for role in roles}
    if any(need < 0 for need in remaining_role.values()):
        return None
    lower: dict[str, int] = {}
    upper: dict[str, int] = {}
    for member_id in members:
        low, high = total_bounds[member_id]
        low_remaining = max(0, low - fixed_member[member_id])
        high_remaining = high - fixed_member[member_id]
        if high_remaining < low_remaining:
            return None
        lower[member_id] = low_remaining
        upper[member_id] = high_remaining

    total_remaining = sum(remaining_role.values())
    additional_required = total_remaining - sum(lower.values())
    if additional_required < 0:
        return None

    flow = min_cost_flow.SimpleMinCostFlow()
    role_node = {role: index for index, role in enumerate(roles)}
    member_offset = len(roles)
    member_node = {
        member_id: member_offset + index for index, member_id in enumerate(members)
    }
    sink = member_offset + len(members)
    for role, node in role_node.items():
        flow.set_node_supply(node, remaining_role[role])
    for member_id, node in member_node.items():
        flow.set_node_supply(node, -lower[member_id])
    flow.set_node_supply(sink, -additional_required)

    arc_coordinates: dict[int, tuple[str, str]] = {}
    for member_id in members:
        for role in roles:
            coordinate = (member_id, role)
            if coordinate not in candidates or coordinate in fixed:
                continue
            # Adding one constant unit to each selected edge preserves the
            # objective because each role has a fixed number of upward rounds.
            nonnegative_cost = costs[coordinate] + cost_denominator
            arc = flow.add_arc_with_capacity_and_unit_cost(
                role_node[role], member_node[member_id], 1, nonnegative_cost
            )
            arc_coordinates[arc] = coordinate
    for member_id in members:
        capacity = upper[member_id] - lower[member_id]
        if capacity < 0:
            return None
        flow.add_arc_with_capacity_and_unit_cost(
            member_node[member_id], sink, capacity, 0
        )

    status = flow.solve()
    if status != flow.OPTIMAL:
        return None
    selected = {
        coordinate
        for arc, coordinate in arc_coordinates.items()
        if flow.flow(arc) == 1
    }
    selected.update(coordinate for coordinate, value in fixed.items() if value == 1)
    exact_cost = sum(costs[coordinate] for coordinate in selected)
    return selected, exact_cost


def _floor(value: Fraction) -> int:
    return value.numerator // value.denominator


def _ceil(value: Fraction) -> int:
    return -((-value.numerator) // value.denominator)
