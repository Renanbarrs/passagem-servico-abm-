from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date
from fractions import Fraction

from .models import (
    GenerationRequest,
    MemberFairness,
    Role,
)

PREFERRED_SERVICE_INTERVAL_DAYS = 8


def build_fairness_report(
    request: GenerationRequest,
    generated: list[tuple[date, Role, str]],
    expected_period: dict[str, dict[str, Fraction]],
    expected_weekly: dict[date, dict[str, dict[str, Fraction]]],
) -> tuple[tuple[MemberFairness, ...], dict[str, Fraction]]:
    historical_total: Counter[str] = Counter()
    historical_roles: dict[str, Counter[str]] = {
        member.id: Counter() for member in request.members
    }
    for service in request.historical_services:
        historical_total[service.credit.member_id] += 1
        historical_roles[service.credit.member_id][service.credit.role] += 1

    generated_total: Counter[str] = Counter()
    generated_roles: dict[str, Counter[str]] = {
        member.id: Counter() for member in request.members
    }
    weekly_total: dict[date, Counter[str]] = defaultdict(Counter)
    weekly_roles: dict[date, dict[str, Counter[str]]] = defaultdict(
        lambda: {
            member.id: Counter() for member in request.members
        }
    )
    generated_dates: dict[str, list[date]] = {
        member.id: [] for member in request.members
    }
    for _, role, member_id in generated:
        generated_total[member_id] += 1
        generated_roles[member_id][role] += 1
    for service_date, role, member_id in generated:
        week_start = date.fromordinal(
            service_date.toordinal() - service_date.weekday()
        )
        weekly_total[week_start][member_id] += 1
        weekly_roles[week_start][member_id][role] += 1
        generated_dates[member_id].append(service_date)

    report: list[MemberFairness] = []
    total_deviation = Fraction()
    function_deviation = Fraction()
    weekly_total_deviation = Fraction()
    weekly_function_deviation = Fraction()
    spacing_penalty = 0
    for member in request.members:
        baseline = request.fairness_baseline[member.id]
        historical_expected = {
            "total": baseline.expected_total,
            "auxiliary": baseline.expected_auxiliary,
            "driver": baseline.expected_driver,
        }
        expected = expected_period[member.id]
        projected_expected = {
            key: historical_expected[key] + expected[key]
            for key in historical_expected
        }
        historical_credits = {
            "total": historical_total[member.id],
            "auxiliary": historical_roles[member.id]["auxiliary"],
            "driver": historical_roles[member.id]["driver"],
        }
        generated_credits = {
            "total": generated_total[member.id],
            "auxiliary": generated_roles[member.id]["auxiliary"],
            "driver": generated_roles[member.id]["driver"],
        }
        projected_credits = {
            key: historical_credits[key] + generated_credits[key]
            for key in historical_credits
        }
        deviation = {
            key: abs(Fraction(projected_credits[key]) - projected_expected[key])
            for key in projected_credits
        }
        total_deviation += deviation["total"]
        function_deviation += deviation["auxiliary"] + deviation["driver"]
        report.append(
            MemberFairness(
                member_id=member.id,
                member_name=member.name,
                historical_credits=historical_credits,
                generated_credits=generated_credits,
                expected_period=expected,
                projected_expected=projected_expected,
                projected_credits=projected_credits,
                absolute_deviation=deviation,
            )
        )

    for week_start, members_expected in expected_weekly.items():
        for member in request.members:
            total_expected = members_expected.get(member.id, {}).get(
                "total",
                Fraction(),
            )
            weekly_total_deviation += abs(
                Fraction(weekly_total[week_start][member.id]) - total_expected
            )
            for role in ("auxiliary", "driver"):
                role_expected = members_expected.get(member.id, {}).get(
                    role,
                    Fraction(),
                )
                weekly_function_deviation += abs(
                    Fraction(weekly_roles[week_start][member.id][role])
                    - role_expected
                )

    for member in request.members:
        historical_dates = [
            service.actual.date
            for service in request.historical_services
            if service.actual.member_id == member.id
        ]
        scheduled_dates = sorted(generated_dates[member.id])
        for index, first_date in enumerate(scheduled_dates):
            for second_date in scheduled_dates[index + 1 :]:
                gap = (second_date - first_date).days
                if gap < PREFERRED_SERVICE_INTERVAL_DAYS:
                    spacing_penalty += PREFERRED_SERVICE_INTERVAL_DAYS - gap
            for actual_date in historical_dates:
                gap = abs((first_date - actual_date).days)
                if gap < PREFERRED_SERVICE_INTERVAL_DAYS:
                    spacing_penalty += PREFERRED_SERVICE_INTERVAL_DAYS - gap

    return tuple(report), {
        "total": total_deviation,
        "functions": function_deviation,
        "weekly_total": weekly_total_deviation,
        "weekly_functions": weekly_function_deviation,
        "spacing_penalty": Fraction(spacing_penalty),
    }


def expected_opportunities(
    request: GenerationRequest,
) -> dict[str, dict[str, Fraction]]:
    expected = {
        member.id: {
            "total": Fraction(),
            "auxiliary": Fraction(),
            "driver": Fraction(),
        }
        for member in request.members
    }
    for marginal in request.daily_marginals:
        auxiliary = Fraction(
            marginal.auxiliary_units, request.expectation_scale
        )
        driver = Fraction(marginal.driver_units, request.expectation_scale)
        expected[marginal.member_id]["auxiliary"] += auxiliary
        expected[marginal.member_id]["driver"] += driver
        expected[marginal.member_id]["total"] += auxiliary + driver
    return expected


def weekly_expected_opportunities(
    request: GenerationRequest,
) -> dict[date, dict[str, dict[str, Fraction]]]:
    expected: dict[date, dict[str, dict[str, Fraction]]] = defaultdict(dict)
    for marginal in request.daily_marginals:
        week_start = date.fromordinal(
            marginal.date.toordinal() - marginal.date.weekday()
        )
        member_expected = expected[week_start].setdefault(
            marginal.member_id,
            {
                "total": Fraction(),
                "auxiliary": Fraction(),
                "driver": Fraction(),
            },
        )
        auxiliary = Fraction(
            marginal.auxiliary_units, request.expectation_scale
        )
        driver = Fraction(marginal.driver_units, request.expectation_scale)
        member_expected["auxiliary"] += auxiliary
        member_expected["driver"] += driver
        member_expected["total"] += auxiliary + driver
    return dict(expected)


def historical_credit_counts(request: GenerationRequest) -> dict[str, dict[str, int]]:
    counts = {
        member.id: {"total": 0, "auxiliary": 0, "driver": 0}
        for member in request.members
    }
    for service in request.historical_services:
        member_counts = counts[service.credit.member_id]
        member_counts["total"] += 1
        member_counts[service.credit.role] += 1
    return counts
