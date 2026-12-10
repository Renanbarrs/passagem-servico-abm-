from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal
from fractions import Fraction
from itertools import product
from math import ceil, floor

import pytest

from fairness_poc.balanced_marginals import (
    MarginalConversionError,
    convert_marginals_by_flow,
    validate_balanced_conversion,
)
from fairness_poc.rational_weights import (
    WeightReconstructionError,
    reconstruct_rational_weights,
    validate_rational_reconstruction,
)

ROLES = ("auxiliary", "driver")
START = date(2026, 10, 1)


def _uniform_marginals(
    members: tuple[str, ...], days: int
) -> dict[tuple[str, date, str], Fraction]:
    result = {}
    for day_index in range(days):
        service_date = START + timedelta(days=day_index)
        for role in ROLES:
            for member_id in members:
                result[(member_id, service_date, role)] = Fraction(1, len(members))
    return result


def test_uniform_three_member_conversion_conserves_each_daily_role_exactly():
    members = ("A", "B", "C")
    result = convert_marginals_by_flow(
        _uniform_marginals(members, 1), members, (START,), scale=10
    )

    assert sum(result.integer_cells[(member, START, "auxiliary")] for member in members) == 10
    assert sum(result.integer_cells[(member, START, "driver")] for member in members) == 10
    assert all(result.daily_totals[(member, START)] in {6, 7} for member in members)
    assert validate_balanced_conversion(result) == ()


def test_fractional_cells_round_up_and_down_with_floor_ceil_bounds():
    members = ("A", "B", "C")
    marginals = _uniform_marginals(members, 1)
    result = convert_marginals_by_flow(marginals, members, (START,), scale=10)

    values = [
        result.integer_cells[(member, START, "auxiliary")] for member in members
    ]
    assert sorted(values) == [3, 3, 4]
    assert all(
        result.cell_errors[(member, START, "auxiliary")] < Fraction(1, 10)
        for member in members
    )


def test_auxiliary_only_and_role_specific_eligibility_are_supported():
    members = ("AUX", "DUAL1", "DUAL2")
    marginals = {
        ("AUX", START, "auxiliary"): Fraction(1, 2),
        ("DUAL1", START, "auxiliary"): Fraction(1, 2),
        ("DUAL2", START, "auxiliary"): Fraction(0),
        ("AUX", START, "driver"): Fraction(0),
        ("DUAL1", START, "driver"): Fraction(1, 2),
        ("DUAL2", START, "driver"): Fraction(1, 2),
    }

    result = convert_marginals_by_flow(marginals, members, (START,), scale=10)

    assert result.integer_cells[("AUX", START, "driver")] == 0
    assert sum(
        result.integer_cells[(member, START, "auxiliary")] for member in members
    ) == 10
    assert sum(
        result.integer_cells[(member, START, "driver")] for member in members
    ) == 10


def test_marginal_total_includes_both_roles_and_is_derived_not_rounded_separately():
    members = ("A", "B", "C")
    marginals = {
        ("A", START, "auxiliary"): Fraction(1, 2),
        ("B", START, "auxiliary"): Fraction(1, 2),
        ("C", START, "auxiliary"): Fraction(0),
        ("A", START, "driver"): Fraction(0),
        ("B", START, "driver"): Fraction(1, 2),
        ("C", START, "driver"): Fraction(1, 2),
    }
    result = convert_marginals_by_flow(marginals, members, (START,), scale=5)

    for member in members:
        assert result.daily_totals[(member, START)] == sum(
            result.integer_cells[(member, START, role)] for role in ROLES
        )
    assert result.accumulated_units[("B", "total")] == sum(
        result.accumulated_units[("B", role)] for role in ROLES
    )


def test_equal_cost_solutions_use_stable_lexicographic_tie_break():
    members = ("A", "B", "C")
    marginals = _uniform_marginals(members, 1)
    first = convert_marginals_by_flow(marginals, members, (START,), scale=1)
    reversed_members = tuple(reversed(members))
    reordered = convert_marginals_by_flow(
        marginals, reversed_members, (START,), scale=1
    )

    first_by_key = {
        (member, role): first.integer_cells[(member, START, role)]
        for member in members
        for role in ROLES
    }
    reordered_by_key = {
        (member, role): reordered.integer_cells[(member, START, role)]
        for member in members
        for role in ROLES
    }
    assert first_by_key == reordered_by_key
    assert first_by_key[("A", "auxiliary")] == 0
    assert first_by_key[("A", "driver")] == 0


def test_flow_matches_exhaustive_minimum_cost_and_lexicographic_oracle():
    members = ("A", "B", "C")
    marginals = _uniform_marginals(members, 1)
    scale = 1
    result = convert_marginals_by_flow(marginals, members, (START,), scale=scale)
    coordinates = [
        (member, role)
        for member in members
        for role in ROLES
        if (marginals[(member, START, role)] * scale).denominator != 1
    ]
    feasible = []
    for bits in product((0, 1), repeat=len(coordinates)):
        candidate = dict(zip(coordinates, bits))
        units = {
            (member, role): (marginals[(member, START, role)] * scale).numerator
            // (marginals[(member, START, role)] * scale).denominator
            + candidate.get((member, role), 0)
            for member in members
            for role in ROLES
        }
        if any(
            sum(units[(member, role)] for member in members) != scale
            for role in ROLES
        ):
            continue
        totals_valid = True
        for member in members:
            total_target = sum(
                (marginals[(member, START, role)] for role in ROLES),
                Fraction(),
            ) * scale
            actual_total = sum(units[(member, role)] for role in ROLES)
            if not floor(total_target) <= actual_total <= ceil(total_target):
                totals_valid = False
                break
        if not totals_valid:
            continue
        cost = sum(
            (
                Fraction(units[(member, role)])
                - marginals[(member, START, role)] * scale
            )
            ** 2
            for member in members
            for role in ROLES
        )
        tie_vector = tuple(candidate.get(coordinate, 0) for coordinate in coordinates)
        feasible.append((cost, tie_vector, units))

    oracle = min(feasible, key=lambda item: (item[0], item[1]))
    actual = {
        (member, role): result.integer_cells[(member, START, role)]
        for member in members
        for role in ROLES
    }
    assert result.rounding_objective == oracle[0]
    assert actual == oracle[2]


def test_reordering_dates_and_members_does_not_change_converted_coordinates():
    members = ("A", "B", "C")
    dates = (START, START + timedelta(days=1))
    marginals = _uniform_marginals(members, 2)
    first = convert_marginals_by_flow(marginals, members, dates, scale=10)
    second = convert_marginals_by_flow(
        marginals,
        tuple(reversed(members)),
        tuple(reversed(dates)),
        roles=tuple(reversed(ROLES)),
        scale=10,
    )

    assert first.integer_cells == second.integer_cells


def test_uniform_conversion_for_ten_and_twenty_day_periods_and_error_bounds():
    members = ("A", "B", "C")
    for day_count in (10, 20):
        marginals = _uniform_marginals(members, day_count)
        dates = tuple(START + timedelta(days=index) for index in range(day_count))
        result = convert_marginals_by_flow(marginals, members, dates, scale=10**6)

        assert all(
            sum(result.integer_cells[(member, day, role)] for member in members)
            == 10**6
            for day in dates
            for role in ROLES
        )
        assert all(
            error <= Fraction(day_count, 10**6)
            for error in result.accumulated_errors.values()
        )
        assert result.cp_sat_safe


@pytest.mark.parametrize("headcount", [16, 20, 30])
@pytest.mark.parametrize("day_count", [10, 20])
def test_conversion_benchmarks_team_sizes_and_period_lengths(headcount, day_count):
    members = tuple(f"M{index:02}" for index in range(headcount))
    dates = tuple(START + timedelta(days=index) for index in range(day_count))
    marginals = {
        (member, service_date, role): Fraction(1, headcount)
        for member in members
        for service_date in dates
        for role in ROLES
    }

    result = convert_marginals_by_flow(marginals, members, dates, scale=10**6)

    assert validate_balanced_conversion(result) == ()
    assert all(
        sum(result.integer_cells[(member, service_date, role)] for member in members)
        == 10**6
        for service_date in dates
        for role in ROLES
    )


def test_accumulation_error_remains_bounded_over_a_longer_horizon():
    members = ("A", "B", "C")
    day_count = 120
    dates = tuple(START + timedelta(days=index) for index in range(day_count))
    marginals = {
        (member, service_date, role): Fraction(1, 3)
        for member in members
        for service_date in dates
        for role in ROLES
    }

    result = convert_marginals_by_flow(marginals, members, dates, scale=10**6)

    assert max(result.accumulated_errors.values()) <= Fraction(day_count, 10**6)


def test_ineligible_dates_are_zero_and_weekly_and_accumulated_are_sums_of_cells():
    members = ("A", "B", "C")
    dates = (START, START + timedelta(days=1))
    marginals = _uniform_marginals(members, 2)
    blocked = dates[0]
    for role in ROLES:
        marginals[("C", blocked, role)] = Fraction(0)
        marginals[("A", blocked, role)] = Fraction(1, 2)
        marginals[("B", blocked, role)] = Fraction(1, 2)
    result = convert_marginals_by_flow(marginals, members, dates, scale=100)

    assert result.integer_cells[("C", blocked, "auxiliary")] == 0
    week_start = date.fromordinal(START.toordinal() - START.weekday())
    for member in members:
        for role in ROLES:
            assert result.weekly_units[(member, week_start, role)] == sum(
                result.integer_cells[(member, day, role)] for day in dates
            )
            assert result.accumulated_units[(member, role)] == sum(
                result.integer_cells[(member, day, role)] for day in dates
            )


def test_invalid_role_conservation_is_rejected_as_infeasible_input():
    members = ("A", "B")
    marginals = {
        ("A", START, "auxiliary"): Fraction(1, 4),
        ("B", START, "auxiliary"): Fraction(1, 2),
        ("A", START, "driver"): Fraction(1, 2),
        ("B", START, "driver"): Fraction(1, 2),
    }
    with pytest.raises(MarginalConversionError, match="somam"):
        convert_marginals_by_flow(marginals, members, (START,), scale=10)


def test_cp_sat_integer_bound_is_checked_before_returning_result():
    with pytest.raises(MarginalConversionError, match="excede"):
        convert_marginals_by_flow(
            _uniform_marginals(("A", "B"), 1),
            ("A", "B"),
            (START,),
            scale=100,
            cp_sat_safe_limit=100,
        )


def test_independent_validator_detects_tampered_output():
    members = ("A", "B")
    marginals = {
        (member, START, role): Fraction(1, 2)
        for member in members
        for role in ROLES
    }
    result = convert_marginals_by_flow(marginals, members, (START,), scale=10)
    tampered = dict(result.integer_cells)
    tampered[("A", START, "auxiliary")] += 1
    changed = replace(result, integer_cells=tampered)

    assert validate_balanced_conversion(changed)


def test_reconstructs_weights_that_sum_exactly_to_one():
    result = reconstruct_rational_weights(
        [0.25, 0.75],
        ["scale-b", "scale-a"],
        [[1, 0], [0, 1]],
    )

    assert sum(result.exact_weights, Fraction()) == 1
    assert result.exact_weights == (Fraction(1, 4), Fraction(3, 4))
    assert validate_rational_reconstruction(
        result, [[1, 0], [0, 1]]
    ) == ()


def test_projects_weights_within_tolerance_explicitly_and_records_errors():
    result = reconstruct_rational_weights(
        [0.500000002, 0.5],
        ["a", "b"],
        [[1, 0], [0, 1]],
        sum_tolerance=1e-8,
        max_weight_error=1e-8,
        max_marginal_error=1e-8,
    )

    assert result.normalization_applied
    assert result.original_sum == Decimal("1.000000002")
    assert sum(result.integer_weights) == 10**12
    assert result.max_weight_error > 0
    assert result.max_marginal_error > 0


def test_largest_remainder_ties_use_stable_column_id_after_reordering():
    first = reconstruct_rational_weights(
        [1 / 3, 1 / 3, 1 / 3],
        ["c", "a", "b"],
        [[0], [0], [0]],
        denominator=2,
        sum_tolerance=1e-12,
        max_weight_error=1,
        max_marginal_error=1,
    )
    second = reconstruct_rational_weights(
        [1 / 3, 1 / 3, 1 / 3],
        ["b", "c", "a"],
        [[0], [0], [0]],
        denominator=2,
        sum_tolerance=1e-12,
        max_weight_error=1,
        max_marginal_error=1,
    )
    first_by_id = dict(zip(first.column_ids, first.integer_weights))
    second_by_id = dict(zip(second.column_ids, second.integer_weights))

    assert first_by_id == second_by_id
    assert first_by_id["a"] == 1


def test_reconstructs_same_id_weights_after_reordering_columns():
    first = reconstruct_rational_weights(
        [0.2, 0.3, 0.5],
        ["c", "a", "b"],
        [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    )
    second = reconstruct_rational_weights(
        [0.5, 0.2, 0.3],
        ["b", "c", "a"],
        [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    )

    assert dict(zip(first.column_ids, first.exact_weights)) == dict(
        zip(second.column_ids, second.exact_weights)
    )


@pytest.mark.parametrize(
    "weights,match",
    [
        ([-0.1, 1.1], "negativos"),
        ([float("nan"), 1.0], "finito"),
        ([float("inf"), 0.0], "finito"),
        ([0.25, 0.25], "excede a tolerância"),
        ([0.5, 0.5], "Erro máximo de peso"),
    ],
)
def test_invalid_weight_inputs_are_rejected(weights, match):
    kwargs = {}
    if weights == [0.5, 0.5]:
        kwargs = {
            "denominator": 1,
            "max_weight_error": 0,
            "max_marginal_error": 1,
        }
    with pytest.raises(WeightReconstructionError, match=match):
        reconstruct_rational_weights(
            weights,
            ["a", "b"],
            [[1, 0], [0, 1]],
            **kwargs,
        )


def test_reconstruction_rejects_marginal_error_above_limit():
    with pytest.raises(WeightReconstructionError, match="marginal"):
        reconstruct_rational_weights(
            [0.5000002, 0.5],
            ["a", "b"],
            [[1, 0], [0, 1]],
            sum_tolerance=1e-6,
            max_weight_error=1e-5,
            max_marginal_error=1e-9,
        )


def test_reconstruction_validator_rejects_mismatched_columns():
    result = reconstruct_rational_weights(
        [0.5, 0.5], ["a", "b"], [[1, 0], [0, 1]]
    )

    violations = validate_rational_reconstruction(result, [[1, 0], [1, 0]])
    assert violations
