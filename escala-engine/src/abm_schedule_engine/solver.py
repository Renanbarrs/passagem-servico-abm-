from __future__ import annotations

from datetime import date, timedelta
from fractions import Fraction
from math import isfinite, lcm
from time import monotonic
from typing import Callable, Literal

from ortools.sat.python import cp_model

from .fairness import (
    PREFERRED_SERVICE_INTERVAL_DAYS,
    build_fairness_report,
    expected_opportunities,
    historical_credit_counts,
    weekly_expected_opportunities,
)
from .models import (
    Assignment,
    GenerationRequest,
    GenerationResult,
    Member,
    Role,
)

MIN_REST_DAYS_BETWEEN_SERVICES = 4
ROLES: tuple[Role, Role] = ("auxiliary", "driver")
INT64_SAFE_LIMIT = 2**62
PHASE_NAMES = (
    "total_accumulated",
    "functions_accumulated",
    "total_weekly",
    "functions_weekly",
    "spacing",
)
OperationalMode = Literal["certified", "operational_provisional"]


def generate_schedule(
    request: GenerationRequest,
    max_time_seconds: float = 30.0,
    *,
    mode: OperationalMode = "certified",
    operational_time_seconds: float = 10.0,
) -> GenerationResult:
    if not isfinite(max_time_seconds) or max_time_seconds <= 0:
        raise ValueError("max_time_seconds deve ser maior que zero.")
    if mode not in {"certified", "operational_provisional"}:
        raise ValueError("mode deve ser 'certified' ou 'operational_provisional'.")
    if not isfinite(operational_time_seconds) or operational_time_seconds <= 0:
        raise ValueError("operational_time_seconds deve ser maior que zero.")

    days = _days_between(request.period.start_date, request.period.end_date)
    members = {member.id: member for member in request.members}
    unavailable = {
        member.id: [
            item
            for item in request.unavailabilities
            if item.member_id == member.id
        ]
        for member in request.members
    }
    eligible_by_day: dict[date, dict[str, set[str]]] = {}
    diagnostics: list[str] = []
    for service_date in days:
        eligible_by_day[service_date] = {
            role: {
                member.id
                for member in request.members
                if _eligible(member, role, service_date, unavailable[member.id])
            }
            for role in ROLES
        }
        for role in ROLES:
            if not eligible_by_day[service_date][role]:
                diagnostics.append(
                    f"Não há militar elegível para {role} em {service_date.isoformat()}."
                )

    expected = expected_opportunities(request)
    weekly_expected = weekly_expected_opportunities(request)
    objective_scale = _objective_scale(request)
    if objective_scale >= INT64_SAFE_LIMIT:
        return _result_without_solution(
            request,
            "MODEL_INVALID",
            diagnostics
            + [
                "A escala inteira comum das expectativas excede o limite seguro do CP-SAT."
            ],
        )

    historical = historical_credit_counts(request)
    if not _objectives_are_safe(
        request,
        expected,
        weekly_expected,
        objective_scale,
        days,
        PREFERRED_SERVICE_INTERVAL_DAYS,
    ):
        return _result_without_solution(
            request,
            "MODEL_INVALID",
            diagnostics
            + [
                "O limite superior de algum objetivo excede a faixa segura de inteiros do CP-SAT."
            ],
        )

    model_build_started = monotonic()
    model = cp_model.CpModel()
    assignments: dict[tuple[str, date, Role], cp_model.IntVar] = {}
    duty_assignments: dict[tuple[str, date], cp_model.IntVar] = {}
    for service_date in days:
        for role in ROLES:
            for member_id in sorted(eligible_by_day[service_date][role]):
                assignments[(member_id, service_date, role)] = model.NewBoolVar(
                    f"x_{member_id}_{service_date.isoformat()}_{role}"
                )
            model.Add(
                sum(
                    assignments[(member_id, service_date, role)]
                    for member_id in eligible_by_day[service_date][role]
                )
                == 1
            )

        for member_id in members:
            auxiliary = assignments.get((member_id, service_date, "auxiliary"))
            driver = assignments.get((member_id, service_date, "driver"))
            if auxiliary is not None and driver is not None:
                model.Add(auxiliary + driver <= 1)

    _add_rest_constraints(
        model,
        assignments,
        days,
        request,
        members,
    )

    candidate_dates: dict[str, dict[str, set[date]]] = {
        member.id: {"total": set(), **{role: set() for role in ROLES}}
        for member in request.members
    }
    for member_id, service_date, role in assignments:
        candidate_dates[member_id]["total"].add(service_date)
        candidate_dates[member_id][role].add(service_date)
    historical_actual_dates: dict[str, set[date]] = {
        member.id: {
            service.actual.date
            for service in request.historical_services
            if service.actual.member_id == member.id
        }
        for member in request.members
    }
    maximum_generated_assignments = {
        member.id: {
            metric: _maximum_rest_compatible_count(
                candidate_dates[member.id][metric],
                historical_actual_dates[member.id],
            )
            for metric in ("total", *ROLES)
        }
        for member in request.members
    }

    total_deviations: list[cp_model.IntVar] = []
    function_deviations: list[cp_model.IntVar] = []
    weekly_total_deviations: list[cp_model.IntVar] = []
    weekly_function_deviations: list[cp_model.IntVar] = []
    for member in request.members:
        for metric, role in (("total", None), *[(role, role) for role in ROLES]):
            generated_terms = [
                variable
                for (member_id, _, assigned_role), variable in assignments.items()
                if member_id == member.id and (role is None or assigned_role == role)
            ]
            baseline = request.fairness_baseline[member.id]
            target_expected = (
                baseline.expected_total
                if metric == "total"
                else getattr(baseline, f"expected_{metric}")
            ) + expected[member.id][metric]
            target_scaled = _scale_fraction(target_expected, objective_scale)
            realized_before_period = historical[member.id][metric]
            realized_expression = realized_before_period * objective_scale + (
                sum(generated_terms) * objective_scale
            )
            realized_upper = (
                realized_before_period
                + maximum_generated_assignments[member.id][metric]
            ) * objective_scale
            deviation = model.NewIntVar(
                0,
                max(target_scaled, realized_upper),
                f"deviation_{member.id}_{metric}",
            )
            model.AddAbsEquality(
                deviation,
                realized_expression - target_scaled,
            )
            if metric == "total":
                total_deviations.append(deviation)
            else:
                function_deviations.append(deviation)

    days_by_week: dict[date, list[date]] = {}
    for service_date in days:
        week_start = date.fromordinal(
            service_date.toordinal() - service_date.weekday()
        )
        days_by_week.setdefault(week_start, []).append(service_date)

    for week_start, week_days in days_by_week.items():
        week_expected = weekly_expected.get(week_start, {})
        for member in request.members:
            member_expected = week_expected.get(member.id, {})
            for metric, role in (("total", None), *[(role, role) for role in ROLES]):
                generated_terms = [
                    variable
                    for (member_id, service_date, assigned_role), variable
                    in assignments.items()
                    if member_id == member.id
                    and service_date in week_days
                    and (role is None or assigned_role == role)
                ]
                target_scaled = _scale_fraction(
                    member_expected.get(metric, Fraction()),
                    objective_scale,
                )
                deviation = model.NewIntVar(
                    0,
                    max(target_scaled, len(week_days) * objective_scale),
                    f"weekly_deviation_{member.id}_{week_start.isoformat()}_{metric}",
                )
                model.AddAbsEquality(
                    deviation,
                    sum(generated_terms) * objective_scale - target_scaled,
                )
                if metric == "total":
                    weekly_total_deviations.append(deviation)
                else:
                    weekly_function_deviations.append(deviation)

    phase_objective_terms = (
        len(total_deviations),
        len(function_deviations),
        len(weekly_total_deviations),
        len(weekly_function_deviations),
        0,
    )
    phases = (
        ("total_accumulated", sum(total_deviations), objective_scale, phase_objective_terms[0]),
        ("functions_accumulated", sum(function_deviations), objective_scale, phase_objective_terms[1]),
        ("total_weekly", sum(weekly_total_deviations), objective_scale, phase_objective_terms[2]),
        ("functions_weekly", sum(weekly_function_deviations), objective_scale, phase_objective_terms[3]),
        ("spacing", None, 1, phase_objective_terms[4]),
    )
    (
        phase_status,
        phase_reports,
        final_solver,
        final_status,
        warnings,
        phase_diagnostics,
        elapsed,
        solver_runs,
        heuristic_phase_status,
        heuristic_phase_reports,
        heuristic_elapsed,
    ) = _solve_lexicographic_phases(
        model,
        phases,
        max_time_seconds,
        mode=mode,
        operational_time_seconds=operational_time_seconds,
        request=request,
        assignments=assignments,
        days=days,
        members=members,
        initial_model_build_seconds=monotonic() - model_build_started,
        spacing_objective_builder=lambda hint_solver: _add_spacing_objective(
            model,
            request,
            assignments,
            duty_assignments,
            members,
            hint_solver,
        ),
    )
    diagnostics.extend(phase_diagnostics)
    if final_solver is not None:
        try:
            public_assignments = _assignments_from_solver(
                final_solver, assignments, days, members
            )
        except ValueError as error:
            public_assignments = ()
            schedule_issues = [str(error)]
        else:
            schedule_issues = _solution_validation_issues(
                request, public_assignments
            )
        if schedule_issues:
            diagnostics.extend(schedule_issues)
            final_solver = None
            final_status = "MODEL_INVALID"
    model_build_seconds = float(
        phase_reports.get(PHASE_NAMES[0], {}).get(
            "model_build_seconds", monotonic() - model_build_started
        )
        or 0.0
    )
    if final_solver is None:
        return _result_without_solution(
            request,
            final_status,
            diagnostics,
            warnings=warnings,
            solver={
                "phase_statuses": phase_status,
                "phase_results": phase_reports,
                "last_certified_phase": _certified_prefix_length(phase_status),
                "operational_mode": mode,
                "operational_time_seconds": operational_time_seconds,
                "heuristic_phase_statuses": heuristic_phase_status,
                "heuristic_phase_results": heuristic_phase_reports,
                "expectation_scale": request.expectation_scale,
                "objective_scale": objective_scale,
                "max_time_seconds": max_time_seconds,
                "num_search_workers": 1,
                "random_seed": 0,
                "wall_time_seconds": elapsed + heuristic_elapsed,
                "model_build_seconds": model_build_seconds,
                "total_optimization_seconds": (
                    elapsed + heuristic_elapsed + model_build_seconds
                ),
            },
        )

    generated = [
        (assignment.date, assignment.role, assignment.member_id)
        for assignment in public_assignments
    ]

    fairness, objective_components = build_fairness_report(
        request,
        generated,
        expected,
        weekly_expected,
    )
    objective_components.update(
        {
            "J1_total_accumulated": objective_components["total"],
            "J2_functions_accumulated": objective_components["functions"],
            "J3_total_weekly": objective_components["weekly_total"],
            "J4_functions_weekly": objective_components["weekly_functions"],
            "P8": objective_components["spacing_penalty"],
        }
    )
    final_objective_values = {
        "total_accumulated": int(
            objective_components["J1_total_accumulated"] * objective_scale
        ),
        "functions_accumulated": int(
            objective_components["J2_functions_accumulated"] * objective_scale
        ),
        "total_weekly": int(
            objective_components["J3_total_weekly"] * objective_scale
        ),
        "functions_weekly": int(
            objective_components["J4_functions_weekly"] * objective_scale
        ),
        "spacing": int(objective_components["P8"]),
    }
    for phase_name, objective_value in final_objective_values.items():
        if phase_name in phase_reports:
            phase_reports[phase_name]["final_schedule_objective"] = objective_value
        if phase_name in heuristic_phase_reports:
            heuristic_phase_reports[phase_name][
                "final_schedule_objective"
            ] = objective_value
    run_statistics = [_solver_statistics(item) for item in solver_runs]
    solver_statistics: dict[str, object] = _solver_statistics(final_solver)
    solver_statistics.update(
        {
            "phase_statuses": phase_status,
            "phase_results": phase_reports,
            "last_certified_phase": _certified_prefix_length(phase_status),
            "operational_mode": mode,
            "operational_time_seconds": operational_time_seconds,
            "operational_heuristic_wall_time_seconds": heuristic_elapsed,
            "heuristic_phase_statuses": heuristic_phase_status,
            "heuristic_phase_results": heuristic_phase_reports,
            "expectation_scale": request.expectation_scale,
            "objective_scale": objective_scale,
            "max_time_seconds": max_time_seconds,
            "num_search_workers": 1,
            "random_seed": 0,
            "wall_time_seconds": elapsed + heuristic_elapsed,
            "model_build_seconds": model_build_seconds,
            "total_optimization_seconds": (
                elapsed + heuristic_elapsed + model_build_seconds
            ),
            "branches": sum(item["branches"] for item in run_statistics),
            "conflicts": sum(item["conflicts"] for item in run_statistics),
            "primary_status": phase_status[PHASE_NAMES[0]],
            "weekly_status": (
                "OPTIMAL"
                if phase_status[PHASE_NAMES[2]] == phase_status[PHASE_NAMES[3]] == "OPTIMAL"
                else phase_status[PHASE_NAMES[2]]
                if phase_status[PHASE_NAMES[2]] != "OPTIMAL"
                else phase_status[PHASE_NAMES[3]]
            ),
            "spacing_status": phase_status[PHASE_NAMES[4]],
            "spacing_objective_value": (
                phase_reports.get("spacing", {}).get("candidate_objective")
            ),
        }
    )
    return GenerationResult(
        status=final_status,
        period=request.period,
        assignments=tuple(public_assignments),
        fairness=fairness,
        objective=objective_components,
        diagnostics=tuple(diagnostics),
        warnings=tuple(warnings),
        solver=solver_statistics,
    )


def _solve_lexicographic_phases(
    model: cp_model.CpModel,
    phases: tuple[
        tuple[str, cp_model.LinearExpr | None, int, int], ...
    ],
    max_time_seconds: float,
    *,
    mode: OperationalMode,
    operational_time_seconds: float,
    request: GenerationRequest,
    assignments: dict[tuple[str, date, Role], cp_model.IntVar],
    days: list[date],
    members: dict[str, Member],
    initial_model_build_seconds: float,
    spacing_objective_builder: Callable[
        [cp_model.CpSolver | None], tuple[cp_model.LinearExpr, int]
    ],
) -> tuple[
    dict[str, str],
    dict[str, dict[str, float | int | str | None]],
    cp_model.CpSolver | None,
    str,
    list[str],
    list[str],
    float,
    list[cp_model.CpSolver],
    dict[str, str],
    dict[str, dict[str, float | int | str | None]],
    float,
]:
    started_at = monotonic()
    statuses = {name: "NOT_RUN" for name, _, _, _ in phases}
    reports: dict[str, dict[str, float | int | str | None]] = {}
    solvers: list[cp_model.CpSolver] = []
    incumbent_solver: cp_model.CpSolver | None = None
    warnings: list[str] = []
    diagnostics: list[str] = []
    final_status = "UNKNOWN"
    previous_phase_end: float | None = None
    heuristic_start_index: int | None = None
    provisional_lock_index: int | None = None

    for index, (name, objective, _, expression_terms) in enumerate(phases):
        remaining = max_time_seconds - (monotonic() - started_at)
        if remaining <= 0:
            if mode == "operational_provisional":
                warnings.append(
                    f"O limite certificado foi atingido antes da fase "
                    f"{index + 1}; a escala permanece provisória."
                )
            else:
                warnings.append(
                    f"O limite global foi atingido antes da fase {index + 1}; "
                    "a escala disponível permanece provisória."
                )
            heuristic_start_index = index
            break
        if incumbent_solver is not None:
            _add_model_hints(model, incumbent_solver)
        if objective is None:
            objective, expression_terms = spacing_objective_builder(
                incumbent_solver
            )
        model.Minimize(objective)
        validation_error = model.Validate()
        if validation_error:
            statuses[name] = "MODEL_INVALID"
            diagnostics.append(
                f"Fase {index + 1} ({name}): {validation_error}"
            )
            final_status = "MODEL_INVALID"
            incumbent_solver = None
            break
        phase_build_seconds = (
            initial_model_build_seconds
            if previous_phase_end is None
            else max(0.0, monotonic() - previous_phase_end)
        )
        remaining = max_time_seconds - (monotonic() - started_at)
        if remaining <= 0:
            if mode == "operational_provisional":
                warnings.append(
                    f"O limite certificado foi atingido durante a preparação "
                    f"da fase {index + 1}; a escala permanece provisória."
                )
            else:
                warnings.append(
                    f"O limite global foi atingido durante a preparação da fase "
                    f"{index + 1}; a escala disponível permanece provisória."
                )
            heuristic_start_index = index
            break
        proto = model.Proto()
        variable_count = len(proto.variables)
        constraint_count = len(proto.constraints)
        justice_deviation_count = sum(
            "deviation_" in variable.name for variable in proto.variables
        )
        accumulated_deviation_domain_uppers = [
            list(variable.domain)[-1]
            for variable in proto.variables
            if variable.name.startswith("deviation_")
        ]
        weekly_deviation_domain_uppers = [
            list(variable.domain)[-1]
            for variable in proto.variables
            if variable.name.startswith("weekly_deviation_")
        ]
        spacing_pair_count = sum(
            variable.name.startswith("close_pair_")
            for variable in proto.variables
        )
        solver = _new_solver(remaining)
        solvers.append(solver)
        status_code = solver.Solve(model)
        previous_phase_end = monotonic()
        status = solver.StatusName(status_code)
        statuses[name] = status
        report: dict[str, float | int | str | None] = {
            "status": status,
            "wall_time_seconds": solver.WallTime(),
            "model_build_seconds": phase_build_seconds,
            "remaining_budget_seconds": remaining,
            "model_variables": variable_count,
            "model_constraints": constraint_count,
            "solution_hint_variables": len(proto.solution_hint.vars),
            "duty_variables": sum(
                variable.name.startswith("duty_")
                for variable in proto.variables
            ),
            "justice_deviation_variables": justice_deviation_count,
            "accumulated_deviation_domain_upper_sum": sum(
                accumulated_deviation_domain_uppers
            ),
            "accumulated_deviation_domain_upper_max": max(
                accumulated_deviation_domain_uppers,
                default=0,
            ),
            "weekly_deviation_domain_upper_sum": sum(
                weekly_deviation_domain_uppers
            ),
            "weekly_deviation_domain_upper_max": max(
                weekly_deviation_domain_uppers,
                default=0,
            ),
            "spacing_pair_variables": spacing_pair_count,
            "objective_expression_terms": expression_terms,
            "branches": solver.NumBranches(),
            "conflicts": solver.NumConflicts(),
            "best_objective_bound": (
                solver.BestObjectiveBound()
                if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE)
                else None
            ),
            "candidate_objective": (
                solver.Value(objective)
                if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE)
                else None
            ),
            "certified_optimum": None,
        }
        candidate = report["candidate_objective"]
        bound = report["best_objective_bound"]
        report["absolute_gap"] = (
            abs(candidate - bound)
            if candidate is not None and bound is not None
            else None
        )
        report["relative_gap"] = (
            report["absolute_gap"] / max(abs(candidate), 1)
            if report["absolute_gap"] is not None and candidate is not None
            else None
        )
        reports[name] = report
        if status_code == cp_model.OPTIMAL:
            optimum = solver.Value(objective)
            report["certified_optimum"] = optimum
            incumbent_solver = solver
            final_status = "OPTIMAL"
            if index + 1 < len(phases):
                model.Add(objective == optimum)
            continue
        if status_code == cp_model.FEASIBLE:
            incumbent_solver = solver
            final_status = "FEASIBLE"
            if mode == "operational_provisional":
                warnings.append(
                    f"A fase {index + 1} ({name}) encontrou uma escala válida, "
                    "mas não provou seu ótimo; a sequência certificada foi "
                    "interrompida."
                )
            else:
                warnings.append(
                    f"A fase {index + 1} ({name}) encontrou uma escala válida, "
                    "mas não provou seu ótimo; as fases seguintes não foram executadas."
                )
            heuristic_start_index = index + 1
            provisional_lock_index = index
            break
        if status_code == cp_model.UNKNOWN:
            final_status = "FEASIBLE" if incumbent_solver is not None else "UNKNOWN"
            if mode == "operational_provisional":
                warnings.append(
                    f"A fase {index + 1} ({name}) terminou sem prova de ótimo; "
                    "a sequência certificada foi interrompida."
                )
            else:
                warnings.append(
                    f"A fase {index + 1} ({name}) terminou sem prova de ótimo; "
                    "as fases seguintes não foram executadas."
                )
            if incumbent_solver is not None:
                heuristic_start_index = index + 1
                provisional_lock_index = index
            break
        if status_code == cp_model.INFEASIBLE:
            final_status = "INFEASIBLE"
            diagnostics.append(
                f"O CP-SAT provou inviabilidade na fase {index + 1} ({name}); "
                "nenhuma escala completa pode ser apresentada como válida."
            )
            incumbent_solver = None
            break
        final_status = "MODEL_INVALID"
        diagnostics.append(
            f"O CP-SAT rejeitou o modelo na fase {index + 1} ({name})."
        )
        incumbent_solver = None
        break

    certified_elapsed = monotonic() - started_at
    heuristic_statuses = {name: "NOT_RUN" for name, _, _, _ in phases}
    heuristic_reports: dict[
        str, dict[str, float | int | str | None]
    ] = {}
    heuristic_elapsed = 0.0
    if (
        mode == "operational_provisional"
        and incumbent_solver is not None
        and heuristic_start_index is not None
        and heuristic_start_index < len(phases)
    ):
        (
            incumbent_solver,
            heuristic_statuses,
            heuristic_reports,
            heuristic_elapsed,
            heuristic_warnings,
            heuristic_diagnostics,
            heuristic_solvers,
        ) = _solve_provisional_phases(
            model,
            phases,
            heuristic_start_index,
            provisional_lock_index,
            incumbent_solver,
            operational_time_seconds,
            spacing_objective_builder,
            request,
            assignments,
            days,
            members,
        )
        solvers.extend(heuristic_solvers)
        warnings.extend(heuristic_warnings)
        diagnostics.extend(heuristic_diagnostics)

    if all(status == "OPTIMAL" for status in statuses.values()):
        final_status = "OPTIMAL"
    elif incumbent_solver is not None and final_status == "OPTIMAL":
        final_status = "FEASIBLE"
    return (
        statuses,
        reports,
        incumbent_solver,
        final_status,
        warnings,
        diagnostics,
        certified_elapsed,
        solvers,
        heuristic_statuses,
        heuristic_reports,
        heuristic_elapsed,
    )


def _solve_provisional_phases(
    model: cp_model.CpModel,
    phases: tuple[
        tuple[str, cp_model.LinearExpr | None, int, int], ...
    ],
    start_index: int,
    provisional_lock_index: int | None,
    incumbent_solver: cp_model.CpSolver,
    budget_seconds: float,
    spacing_objective_builder: Callable[
        [cp_model.CpSolver | None], tuple[cp_model.LinearExpr, int]
    ],
    request: GenerationRequest,
    assignments: dict[tuple[str, date, Role], cp_model.IntVar],
    days: list[date],
    members: dict[str, Member],
) -> tuple[
    cp_model.CpSolver,
    dict[str, str],
    dict[str, dict[str, float | int | str | None]],
    float,
    list[str],
    list[str],
    list[cp_model.CpSolver],
]:
    started_at = monotonic()
    statuses = {name: "NOT_RUN" for name, _, _, _ in phases}
    reports: dict[str, dict[str, float | int | str | None]] = {}
    warnings = [
        "Continuação operacional heurística: nenhuma fase executada neste "
        "modo é considerada certificada."
    ]
    diagnostics: list[str] = []
    solvers: list[cp_model.CpSolver] = []

    if provisional_lock_index is not None:
        lock_name, lock_objective, _, _ = phases[provisional_lock_index]
        if lock_objective is None:
            raise RuntimeError(
                f"Não há expressão de objetivo para o limite provisório {lock_name}."
            )
        model.Add(lock_objective <= incumbent_solver.Value(lock_objective))

    for index in range(start_index, len(phases)):
        name, objective, _, expression_terms = phases[index]
        if objective is None:
            _add_model_hints(model, incumbent_solver)
            objective, expression_terms = spacing_objective_builder(
                incumbent_solver
            )
        else:
            _add_model_hints(model, incumbent_solver)
        remaining = budget_seconds - (monotonic() - started_at)
        if remaining <= 0:
            warnings.append(
                f"O orçamento heurístico terminou antes de {name}; "
                "a última escala operacionalmente válida foi preservada."
            )
            break
        model.Minimize(objective)
        validation_error = model.Validate()
        if validation_error:
            statuses[name] = "HEURISTIC_MODEL_INVALID"
            diagnostics.append(
                f"Modelo heurístico da fase {name} inválido: {validation_error}"
            )
            break

        proto = model.Proto()
        prior_phase_ceilings = {
            previous_name: incumbent_solver.Value(previous_objective)
            for previous_name, previous_objective, _, _ in phases[:index]
            if previous_objective is not None
        }
        remaining = budget_seconds - (monotonic() - started_at)
        if remaining <= 0:
            warnings.append(
                f"O orçamento heurístico terminou durante a preparação de {name}; "
                "a última escala operacionalmente válida foi preservada."
            )
            break
        phases_remaining = len(phases) - index
        phase_time_limit = remaining / phases_remaining
        solver = _new_solver(phase_time_limit)
        solvers.append(solver)
        status_code = solver.Solve(model)
        solver_status = solver.StatusName(status_code)
        status = (
            f"HEURISTIC_{solver_status}"
            if solver_status
            in {"OPTIMAL", "FEASIBLE", "UNKNOWN", "INFEASIBLE", "MODEL_INVALID"}
            else "HEURISTIC_MODEL_INVALID"
        )
        statuses[name] = status
        candidate = (
            solver.Value(objective)
            if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE)
            else None
        )
        report: dict[str, float | int | str | None] = {
            "status": status,
            "solver_status": solver_status,
            "execution_mode": "HEURISTIC",
            "optimality_scope": "bounded_heuristic_subproblem_only",
            "wall_time_seconds": solver.WallTime(),
            "remaining_budget_seconds": remaining,
            "phase_time_limit_seconds": phase_time_limit,
            "model_variables": len(proto.variables),
            "model_constraints": len(proto.constraints),
            "solution_hint_variables": len(proto.solution_hint.vars),
            "objective_expression_terms": expression_terms,
            "prior_phase_objective_ceilings": prior_phase_ceilings,
            "branches": solver.NumBranches(),
            "conflicts": solver.NumConflicts(),
            "best_objective_bound": (
                solver.BestObjectiveBound()
                if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE)
                else None
            ),
            "candidate_objective": candidate,
            "certified_optimum": None,
            "absolute_gap": None,
            "relative_gap": None,
        }
        bound = report["best_objective_bound"]
        report["absolute_gap"] = (
            abs(candidate - bound)
            if candidate is not None and bound is not None
            else None
        )
        report["relative_gap"] = (
            report["absolute_gap"] / max(abs(candidate), 1)
            if report["absolute_gap"] is not None and candidate is not None
            else None
        )
        reports[name] = report

        if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            try:
                candidate_assignments = _assignments_from_solver(
                    solver, assignments, days, members
                )
            except ValueError as error:
                candidate_assignments = ()
                issues = [str(error)]
            else:
                issues = _solution_validation_issues(
                    request, candidate_assignments
                )
            if issues:
                statuses[name] = "HEURISTIC_REJECTED"
                report["status"] = "HEURISTIC_REJECTED"
                diagnostics.extend(issues)
                warnings.append(
                    f"A candidata heurística de {name} foi rejeitada; "
                    "a última escala operacionalmente válida foi preservada."
                )
                break
            incumbent_solver = solver
            model.Add(objective <= solver.Value(objective))
            continue
        if status_code == cp_model.UNKNOWN:
            warnings.append(
                f"A fase heurística {name} não encontrou solução; "
                "a última escala operacionalmente válida foi preservada."
            )
            break
        diagnostics.append(
            f"A fase heurística {name} terminou como {solver_status}; "
            "a escala provisória anterior foi preservada."
        )
        break

    return (
        incumbent_solver,
        statuses,
        reports,
        monotonic() - started_at,
        warnings,
        diagnostics,
        solvers,
    )


def _new_solver(max_time_seconds: float) -> cp_model.CpSolver:
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max_time_seconds
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0
    return solver


def _assignments_from_solver(
    solver: cp_model.CpSolver,
    variables: dict[tuple[str, date, Role], cp_model.IntVar],
    days: list[date],
    members: dict[str, Member],
) -> tuple[Assignment, ...]:
    result: list[Assignment] = []
    for service_date in days:
        for role in ROLES:
            selected = [
                member_id
                for (member_id, candidate_date, candidate_role), variable
                in variables.items()
                if candidate_date == service_date
                and candidate_role == role
                and solver.Value(variable)
            ]
            if len(selected) != 1:
                raise ValueError(
                    f"A solução não tem exatamente uma designação de {role} "
                    f"em {service_date.isoformat()}."
                )
            member = members.get(selected[0])
            if member is None:
                raise ValueError(
                    f"A solução referencia militar desconhecido: {selected[0]}."
                )
            result.append(
                Assignment(
                    date=service_date,
                    role=role,
                    member_id=member.id,
                    member_name=member.name,
                )
            )
    return tuple(result)


def _solution_validation_issues(
    request: GenerationRequest,
    assignments: tuple[Assignment, ...],
) -> list[str]:
    issues: list[str] = []
    members = {member.id: member for member in request.members}
    unavailable = {
        member_id: [
            item
            for item in request.unavailabilities
            if item.member_id == member_id
        ]
        for member_id in members
    }
    expected_dates = set(
        _days_between(request.period.start_date, request.period.end_date)
    )
    slots: set[tuple[date, Role]] = set()
    member_days: set[tuple[str, date]] = set()
    dates_by_member: dict[str, list[date]] = {member_id: [] for member_id in members}

    for assignment in assignments:
        slot = (assignment.date, assignment.role)
        if slot in slots:
            issues.append(
                f"Designação duplicada de {assignment.role} em "
                f"{assignment.date.isoformat()}."
            )
        slots.add(slot)
        if assignment.date not in expected_dates:
            issues.append(
                f"Designação fora do período: {assignment.date.isoformat()}."
            )
        member = members.get(assignment.member_id)
        if member is None:
            issues.append(
                f"Designação referencia militar desconhecido: {assignment.member_id}."
            )
            continue
        if not _eligible(
            member, assignment.role, assignment.date, unavailable[member.id]
        ):
            issues.append(
                f"Militar {member.id} inelegível para {assignment.role} em "
                f"{assignment.date.isoformat()}."
            )
        member_day = (member.id, assignment.date)
        if member_day in member_days:
            issues.append(
                f"Militar {member.id} recebeu duas funções em "
                f"{assignment.date.isoformat()}."
            )
        member_days.add(member_day)
        dates_by_member[member.id].append(assignment.date)
        for service in request.historical_services:
            if service.actual.member_id == member.id and abs(
                (assignment.date - service.actual.date).days
            ) < MIN_REST_DAYS_BETWEEN_SERVICES:
                issues.append(
                    f"Militar {member.id} viola o descanso histórico em "
                    f"{assignment.date.isoformat()}."
                )

    expected_slots = {
        (service_date, role)
        for service_date in expected_dates
        for role in ROLES
    }
    if slots != expected_slots:
        issues.append("A escala não contém exatamente uma vaga por data e função.")
    for member_id, service_dates in dates_by_member.items():
        ordered_dates = sorted(service_dates)
        for first, second in zip(ordered_dates, ordered_dates[1:]):
            if (second - first).days < MIN_REST_DAYS_BETWEEN_SERVICES:
                issues.append(
                    f"Militar {member_id} viola o descanso mínimo entre "
                    f"{first.isoformat()} e {second.isoformat()}."
                )
    return issues


def _certified_prefix_length(statuses: dict[str, str]) -> int:
    prefix = 0
    for phase in PHASE_NAMES:
        if statuses.get(phase) != "OPTIMAL":
            break
        prefix += 1
    return prefix


def _add_model_hints(
    model: cp_model.CpModel,
    source_solver: cp_model.CpSolver,
) -> None:
    model.ClearHints()
    for index in range(len(model.Proto().variables)):
        variable = model.GetIntVarFromProtoIndex(index)
        model.AddHint(variable, source_solver.Value(variable))


def _add_spacing_objective(
    model: cp_model.CpModel,
    request: GenerationRequest,
    assignments: dict[tuple[str, date, Role], cp_model.IntVar],
    duty_assignments: dict[tuple[str, date], cp_model.IntVar],
    members: dict[str, object],
    hint_solver: cp_model.CpSolver | None,
) -> tuple[cp_model.LinearExpr, int]:
    terms: list[cp_model.LinearExpr] = []
    hinted_duties: dict[tuple[str, date], int] = {}
    for member_id, service_date, _ in assignments:
        key = (member_id, service_date)
        if key in duty_assignments:
            continue
        member_roles = [
            assignments[(member_id, service_date, role)]
            for role in ROLES
            if (member_id, service_date, role) in assignments
        ]
        duty = model.NewBoolVar(
            f"duty_{member_id}_{service_date.isoformat()}"
        )
        model.Add(duty == sum(member_roles))
        duty_assignments[key] = duty
        if hint_solver is not None:
            hint_value = sum(
                hint_solver.Value(assignments[(member_id, service_date, role)])
                for role in ROLES
                if (member_id, service_date, role) in assignments
            )
            model.AddHint(duty, hint_value)
            hinted_duties[key] = hint_value

    for member_id in sorted(members):
        member_dates = sorted(
            service_date
            for candidate_id, service_date in duty_assignments
            if candidate_id == member_id
        )
        for index, first_date in enumerate(member_dates):
            for second_date in member_dates[index + 1 :]:
                gap = (second_date - first_date).days
                if gap >= PREFERRED_SERVICE_INTERVAL_DAYS:
                    continue
                first_duty = duty_assignments[(member_id, first_date)]
                second_duty = duty_assignments[(member_id, second_date)]
                both_days = model.NewBoolVar(
                    f"close_pair_{member_id}_{first_date.isoformat()}_{second_date.isoformat()}"
                )
                model.AddMinEquality(both_days, [first_duty, second_duty])
                if hint_solver is not None:
                    model.AddHint(
                        both_days,
                        hinted_duties[(member_id, first_date)]
                        * hinted_duties[(member_id, second_date)],
                    )
                terms.append(
                    (PREFERRED_SERVICE_INTERVAL_DAYS - gap) * both_days
                )

        prior_actual_dates = sorted(
            {
                service.actual.date
                for service in request.historical_services
                if service.actual.member_id == member_id
            }
        )
        for service_date in member_dates:
            penalty = sum(
                PREFERRED_SERVICE_INTERVAL_DAYS - abs((service_date - actual_date).days)
                for actual_date in prior_actual_dates
                if abs((service_date - actual_date).days)
                < PREFERRED_SERVICE_INTERVAL_DAYS
            )
            if penalty:
                terms.append(penalty * duty_assignments[(member_id, service_date)])
    return sum(terms), len(terms)


def _eligible(member, role: Role, service_date: date, unavailable) -> bool:
    permitted = (
        member.can_auxiliary if role == "auxiliary" else member.can_driver
    )
    return (
        member.active
        and permitted
        and member.entry_date <= service_date
        and not any(
            item.start_date <= service_date <= item.end_date
            for item in unavailable
        )
    )


def _maximum_rest_compatible_count(
    candidate_dates: set[date],
    historical_actual_dates: set[date],
) -> int:
    available_dates = sorted(
        service_date
        for service_date in candidate_dates
        if all(
            abs((service_date - actual_date).days) >= MIN_REST_DAYS_BETWEEN_SERVICES
            for actual_date in historical_actual_dates
        )
    )
    count = 0
    last_selected: date | None = None
    for service_date in available_dates:
        if (
            last_selected is None
            or (service_date - last_selected).days
            >= MIN_REST_DAYS_BETWEEN_SERVICES
        ):
            count += 1
            last_selected = service_date
    return count


def _add_rest_constraints(
    model,
    assignments,
    days: list[date],
    request: GenerationRequest,
    members,
) -> None:
    for member_id in members:
        member_dates = [
            service_date
            for service_date in days
            if any(
                (member_id, service_date, role) in assignments
                for role in ROLES
            )
        ]
        for index, first_date in enumerate(member_dates):
            for second_date in member_dates[index + 1 :]:
                if (
                    second_date - first_date
                ).days < MIN_REST_DAYS_BETWEEN_SERVICES:
                    model.Add(
                        sum(
                            assignments[key]
                            for key in (
                                (member_id, first_date, role)
                                for role in ROLES
                                if (member_id, first_date, role) in assignments
                            )
                        )
                        + sum(
                            assignments[key]
                            for key in (
                                (member_id, second_date, role)
                                for role in ROLES
                                if (member_id, second_date, role) in assignments
                            )
                        )
                        <= 1
                    )

        prior_actual_dates = {
            service.actual.date
            for service in request.historical_services
            if service.actual.member_id == member_id
        }
        for service_date in member_dates:
            if any(
                abs((service_date - actual_date).days)
                < MIN_REST_DAYS_BETWEEN_SERVICES
                for actual_date in prior_actual_dates
            ):
                model.Add(
                    sum(
                        assignments[(member_id, service_date, role)]
                        for role in ROLES
                        if (member_id, service_date, role) in assignments
                    )
                    == 0
                )


def _objective_scale(request: GenerationRequest) -> int:
    denominators = [request.expectation_scale]
    for member in request.members:
        baseline = request.fairness_baseline[member.id]
        denominators.extend(
            [
                baseline.expected_total.denominator,
                baseline.expected_auxiliary.denominator,
                baseline.expected_driver.denominator,
            ]
        )
    return lcm(*denominators)


def _scale_fraction(value: Fraction, scale: int) -> int:
    return value.numerator * (scale // value.denominator)


def _objectives_are_safe(
    request: GenerationRequest,
    expected_period: dict[str, dict[str, Fraction]],
    expected_weekly: dict[date, dict[str, dict[str, Fraction]]],
    scale: int,
    days: list[date],
    preferred_interval_days: int,
) -> bool:
    phase_upper_bounds = [0, 0, 0, 0, 0]
    historical = historical_credit_counts(request)
    for member in request.members:
        baseline = request.fairness_baseline[member.id]
        total_target = _scale_fraction(
            baseline.expected_total + expected_period[member.id]["total"],
            scale,
        )
        total_realized_max = (
            historical[member.id]["total"] + len(days)
        ) * scale
        phase_upper_bounds[0] += max(total_target, total_realized_max)
        for role in ROLES:
            baseline_role = getattr(baseline, f"expected_{role}")
            target = _scale_fraction(
                baseline_role + expected_period[member.id][role],
                scale,
            )
            realized_max = (
                historical[member.id][role] + len(days)
            ) * scale
            phase_upper_bounds[1] += max(target, realized_max)

    days_by_week: dict[date, int] = {}
    for service_date in days:
        week_start = date.fromordinal(
            service_date.toordinal() - service_date.weekday()
        )
        days_by_week[week_start] = days_by_week.get(week_start, 0) + 1
    for week_start, week_days in days_by_week.items():
        week_expected = expected_weekly.get(week_start, {})
        for member in request.members:
            member_expected = week_expected.get(member.id, {})
            phase_upper_bounds[2] += max(
                _scale_fraction(
                    member_expected.get("total", Fraction()), scale
                ),
                week_days * scale,
            )
            for role in ROLES:
                phase_upper_bounds[3] += max(
                    _scale_fraction(
                        member_expected.get(role, Fraction()), scale
                    ),
                    week_days * scale,
                )

    spacing_upper_bound = 0
    for member in request.members:
        for index, first_date in enumerate(days):
            for second_date in days[index + 1 :]:
                gap = (second_date - first_date).days
                if gap < preferred_interval_days:
                    spacing_upper_bound += preferred_interval_days - gap
        historical_actual_dates = [
            service.actual.date
            for service in request.historical_services
            if service.actual.member_id == member.id
        ]
        for service_date in days:
            for actual_date in historical_actual_dates:
                gap = abs((service_date - actual_date).days)
                if gap < preferred_interval_days:
                    spacing_upper_bound += preferred_interval_days - gap
    phase_upper_bounds[4] = spacing_upper_bound

    return all(bound < INT64_SAFE_LIMIT for bound in phase_upper_bounds)


def _days_between(start_date: date, end_date: date) -> list[date]:
    count = (end_date - start_date).days + 1
    return [start_date + timedelta(days=offset) for offset in range(count)]


def _solver_statistics(solver: cp_model.CpSolver) -> dict[str, float | int | str]:
    return {
        "wall_time_seconds": solver.WallTime(),
        "branches": solver.NumBranches(),
        "conflicts": solver.NumConflicts(),
        "objective_value": solver.ObjectiveValue(),
        "best_objective_bound": solver.BestObjectiveBound(),
    }


def _result_without_solution(
    request: GenerationRequest,
    status: str,
    diagnostics: list[str],
    warnings: list[str] | None = None,
    solver: dict[str, object] | None = None,
) -> GenerationResult:
    return GenerationResult(
        status=status,
        period=request.period,
        assignments=(),
        fairness=(),
        objective=None,
        diagnostics=tuple(diagnostics),
        warnings=tuple(warnings or ()),
        solver=solver or {},
    )
