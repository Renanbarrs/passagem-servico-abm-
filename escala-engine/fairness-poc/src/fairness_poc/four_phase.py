from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import date
from fractions import Fraction
import hashlib
import json
import math
import sys
import time
from typing import Any, Mapping, Sequence

import cvxpy as cp
import numpy as np
from scipy.sparse import coo_matrix, csr_matrix

from .__main__ import (
    PRICING_SCALE,
    Problem,
    solve_pricing,
    validate_mixture,
)
from .balanced_marginals import (
    BalancedMarginalConversion,
    convert_marginals_by_flow,
)
from .rational_weights import (
    RationalWeightReconstruction,
    reconstruct_rational_weights,
    validate_rational_reconstruction,
)


PHASE_NAMES = (
    "total_accumulated",
    "functions_accumulated",
    "total_daily",
    "functions_daily",
)
FORMULA_VERSION = "four-phase-l2-v1"


@dataclass(frozen=True)
class FourPhaseConfig:
    time_limit_seconds: float = 30.0
    max_iterations_per_phase: int = 200
    gap_tolerance: float = 5e-5
    master_solver_tolerance: float = 1e-9
    lock_tolerance: float = 1e-6
    independent_evaluation_tolerance: float = 1e-8
    simplex_tolerance: float = 1e-10
    nonnegative_tolerance: float = 1e-10
    lock_feasibility_tolerance: float = 1e-8
    pricing_time_limit_seconds: float = 20.0
    pricing_solver: str = "HIGHS"
    master_solver: str = "CLARABEL"
    random_seed: int = 20261105
    pricing_workers: int = 1
    weight_denominator: int = 10**12
    weight_sum_tolerance: float = 1e-8
    max_weight_error: float = 1e-8
    max_marginal_error: float = 1e-8
    marginal_scale: int = 10**6
    max_converted_objective_drift: float = 1e-4


@dataclass(frozen=True)
class ObjectiveSpec:
    name: str
    matrix: csr_matrix
    offset: np.ndarray
    normalization: float


@dataclass
class MasterResult:
    weights: np.ndarray
    marginals: np.ndarray
    objective_values: dict[str, float]
    normalized_values: dict[str, float]
    residuals: dict[str, np.ndarray]
    duals: dict[str, float]
    diagnostics: dict[str, Any]


def run_four_phase_column_generation(
    problem: Problem,
    config: FourPhaseConfig = FourPhaseConfig(),
    historical_credits: Mapping[str, Mapping[str, int | Fraction]] | None = None,
    historical_expectations: Mapping[str, Mapping[str, int | Fraction]] | None = None,
    *,
    convert_after_certification: bool = True,
) -> dict[str, Any]:
    """Run the experimental four-stage L2 column-generation pathway.

    This function is deliberately separate from the legacy PoC CLI. A phase
    is certified only when its restricted master is OPTIMAL, the exact
    pricing oracle is OPTIMAL, primal checks pass, and the Lagrangian global
    gap is within tolerance.
    """
    _validate_config(config)
    _validate_coordinates(problem)
    credits = _normalize_history(problem, historical_credits or {}, "credits")
    expectations = _normalize_history(
        problem, historical_expectations or {}, "expectations"
    )
    specs = _build_objectives(problem, credits, expectations)
    input_hash = _input_hash(problem, credits, expectations, config)
    started = time.monotonic()

    initial_vector, initial_pricing = solve_pricing(
        problem,
        max_time_seconds=min(
            config.pricing_time_limit_seconds, config.time_limit_seconds
        ),
        search_workers=config.pricing_workers,
        random_seed=config.random_seed,
        solver=config.pricing_solver,
    )
    initial_pricing_call_seconds = time.monotonic() - started
    columns = [_canonical_vector(initial_vector)]
    column_ids = {_column_id(columns[0])}
    phases: list[dict[str, Any]] = []
    certified_objectives: list[float] = []
    completed_all = True
    stopping_reason = "all_phases_certified"

    for phase_index, _ in enumerate(specs):
        phase = _run_phase(
            problem=problem,
            specs=specs,
            phase_index=phase_index,
            columns=columns,
            column_ids=column_ids,
            certified_objectives=certified_objectives,
            credits=credits,
            expectations=expectations,
            config=config,
            started=started,
        )
        phases.append(phase["report"])
        if phase["new_columns"]:
            for vector in phase["new_columns"]:
                key = _column_id(vector)
                if key not in column_ids:
                    columns.append(vector)
                    column_ids.add(key)
        if not phase["certified"]:
            completed_all = False
            stopping_reason = phase["report"]["termination_reason"]
            break
        certified_objectives.append(phase["report"]["normalized_objective"])

    result: dict[str, Any] = {
        "formula_version": FORMULA_VERSION,
        "certificate_version": "four-phase-certificate-v1",
        "scenario": problem.scenario.id,
        "input_sha256": input_hash,
        "input_snapshot": _input_snapshot(problem, credits, expectations),
        "status": "NUMERICALLY_CERTIFIED" if completed_all else "PROVISIONAL",
        "certificate_scope": (
            "Numerical solver bounds with independent recomputation; "
            "not an exact rational proof."
        ),
        "operational_scale_valid": False,
        "rational_mixture_valid": False,
        "all_phases_certified": completed_all,
        "stopping_reason": stopping_reason,
        "normalizations": {
            spec.name: spec.normalization for spec in specs
        },
        "objective_definitions": {
            "total_accumulated": "sum_i (credit_i,total - expectation_i,total + sum_t q_i,t,total - sum_t target_i,t,total)^2",
            "functions_accumulated": "sum_i,r (credit_i,r - expectation_i,r + sum_t q_i,t,r - sum_t target_i,t,r)^2",
            "total_daily": "sum_i,t (q_i,t,total - target_i,t,total)^2",
            "functions_daily": "sum_i,t,r (q_i,t,r - target_i,t,r)^2",
            "reported_objectives": "objective_definition / recorded_normalization",
        },
        "configuration": asdict(config),
        "solver_versions": _solver_versions(),
        "phase_certificates": phases,
        "column_count": len(columns),
        "column_ids": [_column_id(vector) for vector in columns],
        "columns": [
            [
                {
                    "member_id": member_id,
                    "date": service_date.isoformat(),
                    "role": role,
                }
                for selected, (member_id, service_date, role) in zip(
                    vector, problem.coordinates
                )
                if selected
            ]
            for vector in columns
        ],
        "wall_time_seconds": time.monotonic() - started,
        "timings_seconds": {
            "column_generation": time.monotonic() - started,
            "rational_reconstruction": 0.0,
            "integer_conversion": 0.0,
            "total": 0.0,
        },
        "initial_pricing_call_seconds": initial_pricing_call_seconds,
        "initial_pricing": initial_pricing,
        "mixture": None,
        "continuous_marginals": None,
        "rational_reconstruction": None,
        "integer_conversion": None,
        "conversion_preserves_objectives": None,
    }

    def finalize() -> dict[str, Any]:
        elapsed = time.monotonic() - started
        result["wall_time_seconds"] = elapsed
        result["timings_seconds"]["total"] = elapsed
        return result

    if not completed_all or not convert_after_certification:
        return finalize()

    reconstruction_started = time.monotonic()
    final_phase = phases[-1]
    raw_weights = np.asarray(final_phase["weights"], dtype=float)
    try:
        reconstruction, projection = _reconstruct_final_weights(
            raw_weights,
            columns,
            config,
        )
    except (ValueError, RuntimeError) as error:
        result["timings_seconds"]["rational_reconstruction"] = (
            time.monotonic() - reconstruction_started
        )
        result["status"] = "PROVISIONAL"
        result["stopping_reason"] = "rational_reconstruction_failed"
        result["rational_reconstruction_error"] = str(error)
        return finalize()
    exact_columns = [tuple(int(value) for value in vector) for vector in columns]
    reconstruction_violations = validate_rational_reconstruction(
        reconstruction, exact_columns
    )
    result["timings_seconds"]["rational_reconstruction"] = (
        time.monotonic() - reconstruction_started
    )
    result["rational_reconstruction"] = _reconstruction_report(
        reconstruction, projection, reconstruction_violations
    )
    if reconstruction_violations:
        result["status"] = "PROVISIONAL"
        result["stopping_reason"] = "rational_reconstruction_validation_failed"
        return finalize()

    mixture_vectors = [
        (np.asarray(column, dtype=float), weight)
        for column, weight in zip(exact_columns, reconstruction.exact_weights)
        if weight > 0
    ]
    mixture_validation = validate_mixture(problem, mixture_vectors)
    result["rational_mixture_valid"] = mixture_validation["valid"]
    result["mixture_validation"] = mixture_validation
    if not mixture_validation["valid"]:
        result["status"] = "PROVISIONAL"
        result["stopping_reason"] = "rational_mixture_validation_failed"
        return finalize()

    exact_marginals = reconstruction.reconstructed_marginals
    rational_lock_checks = _check_rational_locks(
        problem, credits, expectations, specs, phases, exact_marginals, config
    )
    result["rational_lock_checks"] = rational_lock_checks
    if not all(item["valid"] for item in rational_lock_checks.values()):
        result["status"] = "PROVISIONAL"
        result["stopping_reason"] = "rational_mixture_violates_certified_lock"
        return finalize()
    result["continuous_marginals"] = [
        float(value)
        for value in final_phase["continuous_marginals"]
    ]
    result["rational_marginals"] = [
        {"numerator": value.numerator, "denominator": value.denominator}
        for value in exact_marginals
    ]
    marginal_map = {
        coordinate: value
        for coordinate, value in zip(problem.coordinates, exact_marginals)
    }
    conversion_started = time.monotonic()
    try:
        converted = convert_marginals_by_flow(
            marginal_map,
            [member.id for member in problem.scenario.members],
            problem.days,
            scale=config.marginal_scale,
        )
    except (ValueError, OverflowError) as error:
        result["timings_seconds"]["integer_conversion"] = (
            time.monotonic() - conversion_started
        )
        result["status"] = "PROVISIONAL"
        result["stopping_reason"] = "integer_conversion_failed"
        result["conversion_error"] = str(error)
        return finalize()
    result["timings_seconds"]["integer_conversion"] = (
        time.monotonic() - conversion_started
    )

    drift = _converted_objective_drift(
        problem,
        credits,
        expectations,
        specs,
        exact_marginals,
        converted,
    )
    result["integer_conversion"] = _conversion_report(converted)
    result["conversion_objective_drift"] = drift
    converted_lock_checks = _check_converted_locks(
        problem, credits, expectations, specs, phases, converted, config
    )
    result["converted_lock_checks"] = converted_lock_checks
    result["conversion_preserves_objectives"] = all(
        value <= config.max_converted_objective_drift
        for value in drift.values()
    ) and all(item["valid"] for item in converted_lock_checks.values())
    if not result["conversion_preserves_objectives"]:
        result["status"] = "PROVISIONAL"
        result["stopping_reason"] = "integer_conversion_changed_l2_quality"
        return finalize()

    result["operational_scale_valid"] = True
    result["status"] = "FULLY_CERTIFIED_NUMERICALLY"
    result["stopping_reason"] = "all_phases_and_conversion_validated"
    return finalize()


def _run_phase(
    *,
    problem: Problem,
    specs: Sequence[ObjectiveSpec],
    phase_index: int,
    columns: list[np.ndarray],
    column_ids: set[str],
    certified_objectives: list[float],
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    config: FourPhaseConfig,
    started: float,
) -> dict[str, Any]:
    spec = specs[phase_index]
    phase_started = time.monotonic()
    records: list[dict[str, Any]] = []
    new_columns: list[np.ndarray] = []
    termination = "max_iterations"
    last_master: MasterResult | None = None
    last_pricing: dict[str, Any] | None = None
    last_schedule: np.ndarray | None = None
    last_gradient: np.ndarray | None = None
    last_lower_bound: float | None = None
    last_gap: float | None = None
    last_bound_diagnostics: dict[str, Any] | None = None

    for iteration in range(1, config.max_iterations_per_phase + 1):
        iteration_started = time.monotonic()
        remaining = config.time_limit_seconds - (time.monotonic() - started)
        if remaining <= 0:
            termination = "global_time_limit"
            break
        try:
            master = _solve_master(
                columns=columns,
                specs=specs,
                active_index=phase_index,
                certified_objectives=certified_objectives,
                config=config,
            )
        except (cp.error.SolverError, RuntimeError, ValueError) as error:
            termination = f"master_error:{type(error).__name__}"
            last_master = None
            break
        last_master = master
        primal_feasible = bool(master.diagnostics["primal_feasible"])
        try:
            gradient = _lagrangian_gradient(
                specs,
                phase_index,
                master,
                dual_tolerance=config.nonnegative_tolerance,
            )
        except RuntimeError as error:
            termination = f"invalid_master_duals:{error}"
            break
        remaining = config.time_limit_seconds - (time.monotonic() - started)
        if remaining <= 0:
            termination = "global_time_limit"
            break
        pricing_call_started = time.monotonic()
        try:
            schedule, pricing = solve_pricing(
                problem,
                gradient,
                max_time_seconds=min(config.pricing_time_limit_seconds, remaining),
                search_workers=config.pricing_workers,
                random_seed=config.random_seed,
                solver=config.pricing_solver,
            )
        except Exception as error:
            termination = f"pricing_error:{type(error).__name__}"
            last_pricing = {
                "status": "ERROR",
                "error": str(error),
            }
            break
        pricing_call_seconds = time.monotonic() - pricing_call_started
        schedule = _canonical_vector(schedule)
        last_pricing = pricing
        last_schedule = schedule
        last_gradient = gradient
        dot_at_mix = float(np.dot(gradient, master.marginals))
        try:
            pricing_bound, bound_diagnostics = _independent_pricing_lower_bound(
                pricing,
                gradient,
                schedule,
                problem,
                config,
            )
        except (KeyError, TypeError, ValueError, OverflowError) as error:
            termination = f"invalid_pricing_bound:{error}"
            last_gap = None
            break
        if not math.isfinite(pricing_bound):
            termination = "invalid_pricing_bound:non_finite"
            last_gap = None
            break
        effective_duals = {
            specs[index].name: max(
                0.0, master.duals.get(specs[index].name, math.nan)
            )
            for index in range(phase_index)
        }
        lagrangian_at_mix = master.normalized_values[spec.name]
        for lock_index in range(phase_index):
            lock_bound = (
                certified_objectives[lock_index] + config.lock_tolerance
            )
            lagrangian_at_mix += effective_duals[specs[lock_index].name] * (
                master.normalized_values[specs[lock_index].name] - lock_bound
            )
        lower_bound = (
            lagrangian_at_mix
            - dot_at_mix
            + pricing_bound
        )
        incumbent = master.normalized_values[spec.name]
        gap = max(0.0, incumbent - lower_bound)
        lock_violations = {
            specs[index].name: max(
                0.0,
                master.normalized_values[specs[index].name]
                - certified_objectives[index]
                - config.lock_tolerance,
            )
            for index in range(phase_index)
        }
        pricing_reduced_cost = float(np.dot(gradient, schedule) - dot_at_mix)
        column_id = _column_id(schedule)
        is_duplicate = column_id in column_ids
        restricted_column_costs = np.asarray(
            [float(np.dot(gradient, column)) for column in columns],
            dtype=float,
        )
        restricted_min_reduced_cost = float(
            np.min(restricted_column_costs - dot_at_mix)
        )
        lock_dual_slack_gap = sum(
            effective_duals[specs[index].name]
            * (
                certified_objectives[index]
                + config.lock_tolerance
                - master.normalized_values[specs[index].name]
            )
            for index in range(phase_index)
        )
        record = {
            "iteration": iteration,
            "master_status": master.diagnostics["status"],
            "pricing_status": pricing.get("status"),
            "objective": master.objective_values[spec.name],
            "normalized_objective": incumbent,
            "global_lower_bound": lower_bound,
            "global_gap_upper_bound": gap,
            "pricing_reduced_cost": pricing_reduced_cost,
            "pricing_column_id": column_id,
            "pricing_column_duplicate": is_duplicate,
            "pricing_column_existing_index": (
                next(
                    (
                        index
                        for index, column in enumerate(columns)
                        if _column_id(column) == column_id
                    ),
                    None,
                )
                if is_duplicate
                else None
            ),
            "restricted_min_reduced_cost": restricted_min_reduced_cost,
            "lock_dual_slack_gap": lock_dual_slack_gap,
            "gap_decomposition": (
                lock_dual_slack_gap + dot_at_mix - pricing_bound
            ),
            "effective_duals": effective_duals,
            "pricing_bound_diagnostics": bound_diagnostics,
            "master_primal_feasible": primal_feasible,
            "lock_violations": lock_violations,
            "duals": dict(master.duals),
            "column_count": len(columns),
            "column_ids": [_column_id(vector) for vector in columns],
            "pricing": pricing,
            "pricing_call_seconds": pricing_call_seconds,
            "pricing_solver_seconds": float(
                pricing.get("wall_time_seconds", 0.0)
            ),
            "column_added": False,
            "iteration_wall_seconds": None,
            "master_diagnostics": master.diagnostics,
            "lagrangian_gradient": gradient.tolist(),
            "master_marginals": master.marginals.tolist(),
            "master_weights": master.weights.tolist(),
            "pricing_schedule_vector": schedule.astype(int).tolist(),
            "pricing_lower_bound": pricing_bound,
        }
        record["pricing_model_setup_seconds"] = float(
            pricing.get(
                "model_build_seconds",
                max(
                    0.0,
                    record["pricing_call_seconds"]
                    - float(pricing.get("wall_time_seconds", 0.0)),
                ),
            )
        )
        record["iteration_wall_seconds"] = time.monotonic() - iteration_started
        evaluation_matches = _evaluation_matches(master, specs, config)
        certificate_gate_failures = []
        if pricing.get("status") != "OPTIMAL":
            certificate_gate_failures.append("pricing_not_optimal")
        if master.diagnostics["status"] != cp.OPTIMAL:
            certificate_gate_failures.append("master_not_optimal")
        if not primal_feasible:
            certificate_gate_failures.append("master_primal_checks_failed")
        if gap > config.gap_tolerance:
            certificate_gate_failures.append("global_gap_above_tolerance")
        if not evaluation_matches:
            certificate_gate_failures.append("independent_objective_evaluation_failed")
        record["evaluation_matches"] = evaluation_matches
        record["certificate_gate_failures"] = certificate_gate_failures
        records.append(record)
        last_lower_bound = lower_bound
        last_gap = gap
        last_bound_diagnostics = bound_diagnostics

        if (
            pricing.get("status") == "OPTIMAL"
            and master.diagnostics["status"] == cp.OPTIMAL
            and primal_feasible
            and gap <= config.gap_tolerance
            and evaluation_matches
        ):
            termination = "global_gap_within_tolerance"
            break

        key = column_id
        if key in column_ids:
            termination = (
                "duplicate_column_with_gap_above_tolerance"
                if gap > config.gap_tolerance
                else "duplicate_column_without_certifiable_master"
            )
            break
        if pricing.get("status") not in {"OPTIMAL", "FEASIBLE"}:
            termination = "pricing_not_usable"
            break
        if (
            pricing.get("status") == "OPTIMAL"
            and pricing_reduced_cost >= -config.independent_evaluation_tolerance
            and gap > config.gap_tolerance
        ):
            termination = "pricing_bound_and_master_gap_disagree"
            break
        new_columns.append(schedule)
        record["column_added"] = True
        column_ids.add(key)
        columns.append(schedule)
        columns.sort(key=_column_id)
    else:
        termination = "max_iterations"

    preliminary_certified = (
        last_master is not None
        and last_pricing is not None
        and last_gap is not None
        and termination == "global_gap_within_tolerance"
        and last_master.diagnostics["status"] == cp.OPTIMAL
        and last_master.diagnostics["primal_feasible"]
        and last_pricing.get("status") == "OPTIMAL"
        and last_gap <= config.gap_tolerance
        and records
        and records[-1]["evaluation_matches"]
    )
    independent_validation_started = time.monotonic()
    independent_validation = (
        _verify_phase_certificate(
            problem=problem,
            specs=specs,
            phase_index=phase_index,
            records=records,
            columns=columns,
            certified_objectives=certified_objectives,
            credits=credits,
            expectations=expectations,
            config=config,
        )
        if records
        else {"valid": False, "violations": ["Nenhuma iteração do mestre."]}
    )
    independent_validation["validation_seconds"] = (
        time.monotonic() - independent_validation_started
    )
    certified = preliminary_certified and independent_validation["valid"]
    if preliminary_certified and not independent_validation["valid"]:
        termination = "independent_certificate_validation_failed"
    report = _phase_report(
        spec=spec,
        phase_index=phase_index,
        records=records,
        master=last_master,
        pricing=last_pricing,
        schedule=last_schedule,
        gradient=last_gradient,
        lower_bound=last_lower_bound,
        gap=last_gap,
        certified=certified,
        termination=termination,
        columns=columns,
        config=config,
        elapsed=time.monotonic() - phase_started,
        cumulative_elapsed=time.monotonic() - started,
        initial_phase_objectives=certified_objectives,
        independent_validation=independent_validation,
        bound_diagnostics=last_bound_diagnostics,
    )
    return {
        "certified": certified,
        "report": report,
        "new_columns": new_columns,
    }


def _solve_master(
    *,
    columns: Sequence[np.ndarray],
    specs: Sequence[ObjectiveSpec],
    active_index: int,
    certified_objectives: Sequence[float],
    config: FourPhaseConfig,
) -> MasterResult:
    matrix = np.column_stack(columns)
    weights = cp.Variable(len(columns), nonneg=True)
    marginal_expr = matrix @ weights
    constraints: list[Any] = [cp.sum(weights) == 1]
    lock_constraints: dict[str, Any] = {}
    for index in range(active_index):
        previous = specs[index]
        bound = certified_objectives[index] + config.lock_tolerance
        residual = previous.matrix @ marginal_expr + previous.offset
        constraint = cp.sum_squares(residual) / previous.normalization <= bound
        constraints.append(constraint)
        lock_constraints[previous.name] = constraint

    active = specs[active_index]
    active_residual = active.matrix @ marginal_expr + active.offset
    objective = cp.Minimize(
        cp.sum_squares(active_residual) / active.normalization
    )
    master_problem = cp.Problem(objective, constraints)
    started = time.monotonic()
    master_problem.solve(
        solver=config.master_solver,
        warm_start=False,
        tol_gap_abs=config.master_solver_tolerance,
        tol_feas=config.master_solver_tolerance,
        tol_gap_rel=config.master_solver_tolerance,
        max_iter=500,
    )
    elapsed = time.monotonic() - started
    if weights.value is None or marginal_expr.value is None:
        raise RuntimeError(
            f"Mestre {active.name} terminou sem pesos: {master_problem.status}."
        )
    raw_weights = np.asarray(weights.value, dtype=float).reshape(-1)
    raw_marginals = np.asarray(marginal_expr.value, dtype=float).reshape(-1)
    if not np.all(np.isfinite(raw_weights)) or not np.all(np.isfinite(raw_marginals)):
        raise RuntimeError("Mestre retornou pesos ou marginais não finitos.")

    marginal_values: dict[str, float] = {}
    normalized_values: dict[str, float] = {}
    residuals: dict[str, np.ndarray] = {}
    for spec in specs:
        residual = np.asarray(
            spec.matrix @ raw_marginals + spec.offset, dtype=float
        ).reshape(-1)
        value = float(np.dot(residual, residual))
        residuals[spec.name] = residual
        marginal_values[spec.name] = value
        normalized_values[spec.name] = value / spec.normalization

    duals = {
        name: float(np.asarray(constraint.dual_value).item())
        if constraint.dual_value is not None
        else math.nan
        for name, constraint in lock_constraints.items()
    }
    raw_sum = float(raw_weights.sum())
    min_weight = float(raw_weights.min())
    simplex_violation = abs(raw_sum - 1.0)
    negative_violation = max(0.0, -min_weight)
    lock_violations = {
        name: max(
            0.0,
            normalized_values[name]
            - certified_objectives[index]
            - config.lock_tolerance,
        )
        for index, name in enumerate(
            spec.name for spec in specs[:active_index]
        )
    }
    max_lock_violation = max(lock_violations.values(), default=0.0)
    primal_feasible = (
        simplex_violation <= config.simplex_tolerance
        and negative_violation <= config.nonnegative_tolerance
        and max_lock_violation <= config.lock_feasibility_tolerance
        and all(math.isfinite(value) and value >= -config.nonnegative_tolerance for value in duals.values())
    )
    diagnostics = {
        "status": master_problem.status,
        "solver": config.master_solver,
        "wall_time_seconds": elapsed,
        "simplex_residual": simplex_violation,
        "minimum_raw_weight": min_weight,
        "nonnegative_violation": negative_violation,
        "lock_violations": lock_violations,
        "max_lock_violation": max_lock_violation,
        "primal_feasible": primal_feasible,
        "dual_values_finite": all(math.isfinite(value) for value in duals.values()),
        "solver_iterations": getattr(master_problem.solver_stats, "num_iters", None),
        "solver_stats": {
            "solve_time": getattr(master_problem.solver_stats, "solve_time", None),
            "setup_time": getattr(master_problem.solver_stats, "setup_time", None),
        },
        "column_count": len(columns),
    }
    return MasterResult(
        weights=raw_weights,
        marginals=raw_marginals,
        objective_values=marginal_values,
        normalized_values=normalized_values,
        residuals=residuals,
        duals=duals,
        diagnostics=diagnostics,
    )


def _lagrangian_gradient(
    specs: Sequence[ObjectiveSpec],
    phase_index: int,
    master: MasterResult,
    *,
    dual_tolerance: float,
) -> np.ndarray:
    gradient = _objective_gradient(specs[phase_index], master.marginals)
    for index in range(phase_index):
        multiplier = master.duals.get(specs[index].name, math.nan)
        if not math.isfinite(multiplier) or multiplier < -dual_tolerance:
            raise RuntimeError(
                f"Multiplicador inválido para lock {specs[index].name}: {multiplier}."
            )
        gradient += max(0.0, multiplier) * _objective_gradient(
            specs[index], master.marginals
        )
    if not np.all(np.isfinite(gradient)):
        raise RuntimeError("Gradiente Lagrangiano contém valores não finitos.")
    return gradient


def _objective_gradient(spec: ObjectiveSpec, marginals: np.ndarray) -> np.ndarray:
    residual = np.asarray(spec.matrix @ marginals + spec.offset, dtype=float)
    return np.asarray(
        (2.0 / spec.normalization) * (spec.matrix.T @ residual),
        dtype=float,
    ).reshape(-1)


def _independent_pricing_lower_bound(
    pricing: Mapping[str, Any],
    gradient: np.ndarray,
    schedule: np.ndarray,
    problem: Problem,
    config: FourPhaseConfig,
) -> tuple[float, dict[str, Any]]:
    status = pricing.get("status")
    if status not in {"OPTIMAL", "FEASIBLE"}:
        raise ValueError(f"status de pricing não utilizável: {status!r}.")
    solver = str(pricing.get("solver", ""))
    selected_count = int(np.sum(schedule))
    if selected_count != len(problem.days) * 2:
        raise ValueError("A coluna do pricing não contém exatamente duas vagas/dia.")
    direct_objective = math.fsum(
        float(coefficient) * int(selected)
        for coefficient, selected in zip(gradient, schedule)
    )
    safety = max(
        config.independent_evaluation_tolerance,
        float(pricing.get("bound_safety_tolerance", 0.0)),
    )

    if "HiGHS" in solver:
        objective = float(pricing["objective"])
        best_bound = float(pricing["best_bound"])
        if not math.isfinite(objective) or not math.isfinite(best_bound):
            raise ValueError("objetivo ou bound HiGHS não finito.")
        if abs(objective - direct_objective) > config.independent_evaluation_tolerance:
            raise ValueError("objetivo primal HiGHS não corresponde à coluna.")
        if best_bound > objective + config.independent_evaluation_tolerance:
            raise ValueError("bound inferior HiGHS excede o objetivo primal.")
        raw_lower_bound = min(best_bound, objective)
        lower_bound = math.nextafter(raw_lower_bound - safety, -math.inf)
        diagnostics = {
            "solver": solver,
            "source": "HiGHS mip_dual_bound (floating-point, numerical)",
            "reported_primal_objective": objective,
            "recomputed_primal_objective": direct_objective,
            "reported_lower_bound": best_bound,
            "safety_subtracted": safety,
            "quantization_error_subtracted": 0.0,
            "lower_bound": lower_bound,
            "valid": True,
        }
        return lower_bound, diagnostics

    if "CP-SAT" in solver:
        objective_scaled = float(pricing["objective_scaled"])
        best_bound_scaled = float(pricing["best_bound_scaled"])
        if not math.isfinite(objective_scaled) or not math.isfinite(best_bound_scaled):
            raise ValueError("objetivo ou bound CP-SAT não finito.")
        integer_coefficients = [
            int(round(float(value) * PRICING_SCALE)) for value in gradient
        ]
        recomputed_scaled = sum(
            coefficient * int(selected)
            for coefficient, selected in zip(integer_coefficients, schedule)
        )
        if abs(objective_scaled - recomputed_scaled) > 0.5:
            raise ValueError("objetivo escalado CP-SAT não corresponde à coluna.")
        if best_bound_scaled > objective_scaled + 0.5:
            raise ValueError("bound CP-SAT excede o objetivo primal escalado.")
        quantization_bound = float(pricing["quantization_error_bound"])
        required_quantization_bound = selected_count / (2 * PRICING_SCALE)
        if (
            not math.isfinite(quantization_bound)
            or quantization_bound < required_quantization_bound
        ):
            raise ValueError("cota de quantização do pricing é insuficiente.")
        conservative_integer_bound = math.floor(
            math.nextafter(best_bound_scaled, -math.inf)
        )
        lower_bound = (
            conservative_integer_bound / PRICING_SCALE
            - quantization_bound
            - safety
        )
        diagnostics = {
            "solver": solver,
            "source": "CP-SAT integer objective bound with outward rounding",
            "reported_primal_objective_scaled": objective_scaled,
            "recomputed_primal_objective_scaled": recomputed_scaled,
            "reported_lower_bound_scaled": best_bound_scaled,
            "conservative_integer_bound": conservative_integer_bound,
            "safety_subtracted": safety,
            "quantization_error_subtracted": quantization_bound,
            "required_quantization_error_bound": required_quantization_bound,
            "recomputed_primal_objective": direct_objective,
            "lower_bound": lower_bound,
            "valid": True,
        }
        return lower_bound, diagnostics

    raise ValueError(f"solver de pricing sem regra independente: {solver!r}.")


def _build_objectives(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
) -> tuple[ObjectiveSpec, ...]:
    coordinates = problem.coordinates
    members = tuple(sorted(member.id for member in problem.scenario.members))
    member_index = {member_id: index for index, member_id in enumerate(members)}
    coordinate_index = {coordinate: index for index, coordinate in enumerate(coordinates)}
    total_keys = tuple(
        (member_id, service_date)
        for service_date in problem.days
        for member_id in members
    )
    total_index = {key: index for index, key in enumerate(total_keys)}

    rows1: list[int] = []
    cols1: list[int] = []
    data1: list[float] = []
    offset1 = np.zeros(len(members), dtype=float)
    for member_id in members:
        row = member_index[member_id]
        roles = credits[member_id]
        exp_roles = expectations[member_id]
        credit_total = roles["auxiliary"] + roles["driver"]
        expected_total = exp_roles["auxiliary"] + exp_roles["driver"]
        target_total = sum(
            (
                problem.target_total.get((member_id, service_date), Fraction())
                for service_date in problem.days
            ),
            Fraction(),
        )
        offset1[row] = float(credit_total - expected_total - target_total)
        for coordinate, column in coordinate_index.items():
            if coordinate[0] == member_id:
                rows1.append(row)
                cols1.append(column)
                data1.append(1.0)
    matrix1 = _sparse(rows1, cols1, data1, (len(members), len(coordinates)))

    function_keys = tuple((member_id, role) for member_id in members for role in ("auxiliary", "driver"))
    function_index = {key: index for index, key in enumerate(function_keys)}
    rows2: list[int] = []
    cols2: list[int] = []
    data2: list[float] = []
    offset2 = np.zeros(len(function_keys), dtype=float)
    for member_id, role in function_keys:
        row = function_index[(member_id, role)]
        target = sum(
            (
                problem.target_role.get((member_id, service_date, role), Fraction())
                for service_date in problem.days
            ),
            Fraction(),
        )
        offset2[row] = float(
            credits[member_id][role]
            - expectations[member_id][role]
            - target
        )
        for service_date in problem.days:
            column = coordinate_index.get((member_id, service_date, role))
            if column is not None:
                rows2.append(row)
                cols2.append(column)
                data2.append(1.0)
    matrix2 = _sparse(rows2, cols2, data2, (len(function_keys), len(coordinates)))

    rows3: list[int] = []
    cols3: list[int] = []
    data3: list[float] = []
    offset3 = np.zeros(len(total_keys), dtype=float)
    for member_id, service_date in total_keys:
        row = total_index[(member_id, service_date)]
        offset3[row] = -float(
            problem.target_total.get((member_id, service_date), Fraction())
        )
        for role in ("auxiliary", "driver"):
            column = coordinate_index.get((member_id, service_date, role))
            if column is not None:
                rows3.append(row)
                cols3.append(column)
                data3.append(1.0)
    matrix3 = _sparse(rows3, cols3, data3, (len(total_keys), len(coordinates)))

    rows4 = list(range(len(coordinates)))
    cols4 = list(range(len(coordinates)))
    data4 = [1.0] * len(coordinates)
    offset4 = np.array(
        [
            -float(
                problem.target_role.get((member_id, service_date, role), Fraction())
            )
            for member_id, service_date, role in coordinates
        ],
        dtype=float,
    )
    matrix4 = _sparse(rows4, cols4, data4, (len(coordinates), len(coordinates)))

    raw = (
        ("total_accumulated", matrix1, offset1),
        ("functions_accumulated", matrix2, offset2),
        ("total_daily", matrix3, offset3),
        ("functions_daily", matrix4, offset4),
    )
    specs = []
    for name, matrix, offset in raw:
        upper = np.asarray(abs(matrix).sum(axis=1)).reshape(-1) + np.abs(offset)
        normalization = max(1.0, float(np.dot(upper, upper)))
        specs.append(ObjectiveSpec(name, matrix, offset, normalization))
    return tuple(specs)


def _normalize_history(
    problem: Problem,
    values: Mapping[str, Mapping[str, int | Fraction]],
    label: str,
) -> dict[str, dict[str, Fraction]]:
    member_ids = {member.id for member in problem.scenario.members}
    unknown = set(values) - member_ids
    if unknown:
        raise ValueError(f"{label} contém militares desconhecidos: {sorted(unknown)}.")
    normalized: dict[str, dict[str, Fraction]] = {}
    for member_id in sorted(member_ids):
        member_values = values.get(member_id, {})
        unexpected = set(member_values) - {"auxiliary", "driver"}
        if unexpected:
            raise ValueError(
                f"{label}.{member_id} contém funções desconhecidas: {sorted(unexpected)}."
            )
        row = {}
        for role in ("auxiliary", "driver"):
            value = member_values.get(role, 0)
            if isinstance(value, bool) or not isinstance(value, (int, Fraction)):
                raise ValueError(f"{label}.{member_id}.{role} deve ser racional exato.")
            if value < 0:
                raise ValueError(f"{label}.{member_id}.{role} não pode ser negativo.")
            row[role] = Fraction(value)
        normalized[member_id] = row
    return normalized


def _phase_report(
    *,
    spec: ObjectiveSpec,
    phase_index: int,
    records: list[dict[str, Any]],
    master: MasterResult | None,
    pricing: dict[str, Any] | None,
    schedule: np.ndarray | None,
    gradient: np.ndarray | None,
    lower_bound: float | None,
    gap: float | None,
    certified: bool,
    termination: str,
    columns: Sequence[np.ndarray],
    config: FourPhaseConfig,
    elapsed: float,
    cumulative_elapsed: float,
    initial_phase_objectives: Sequence[float],
    independent_validation: dict[str, Any],
    bound_diagnostics: dict[str, Any] | None,
) -> dict[str, Any]:
    master_seconds = sum(
        float(record.get("master_diagnostics", {}).get("wall_time_seconds", 0.0))
        for record in records
    )
    pricing_call_seconds = sum(
        float(record.get("pricing_call_seconds", 0.0)) for record in records
    )
    pricing_solver_seconds = sum(
        float(record.get("pricing_solver_seconds", 0.0)) for record in records
    )
    pricing_setup_seconds = sum(
        float(record.get("pricing_model_setup_seconds", 0.0))
        for record in records
    )
    validation_seconds = float(
        independent_validation.get("validation_seconds", 0.0)
    )
    other_seconds = max(
        0.0,
        elapsed - master_seconds - pricing_call_seconds - validation_seconds,
    )
    convergence = None
    if records:
        lock_violation_max = max(
            (
                float(value)
                for record in records
                for value in record["lock_violations"].values()
            ),
            default=0.0,
        )
        convergence = {
            "first_normalized_objective": records[0]["normalized_objective"],
            "last_normalized_objective": records[-1]["normalized_objective"],
            "first_global_gap": records[0]["global_gap_upper_bound"],
            "last_global_gap": records[-1]["global_gap_upper_bound"],
            "maximum_lock_violation": lock_violation_max,
            "last_reduced_cost": records[-1]["pricing_reduced_cost"],
            "last_column_was_duplicate": records[-1][
                "pricing_column_duplicate"
            ],
        }
    timing = {
        "phase_wall_seconds": elapsed,
        "cumulative_wall_seconds": cumulative_elapsed,
        "master_solver_seconds": master_seconds,
        "pricing_call_seconds": pricing_call_seconds,
        "pricing_solver_seconds": pricing_solver_seconds,
        "pricing_model_setup_seconds": pricing_setup_seconds,
        "independent_validation_seconds": validation_seconds,
        "other_seconds": other_seconds,
    }
    if master is None:
        return {
            "phase": phase_index + 1,
            "name": spec.name,
            "certified": False,
            "termination_reason": termination,
            "iterations": len(records),
            "column_count": len(columns),
            "new_column_count": sum(
                bool(record.get("column_added")) for record in records
            ),
            "timing": timing,
            "convergence": convergence,
            "pricing_bound_diagnostics": bound_diagnostics,
            "records": records,
            "independent_validation": independent_validation,
            "tolerances": _tolerances(config),
            "elapsed_seconds": elapsed,
        }
    return {
        "phase": phase_index + 1,
        "name": spec.name,
        "certified": certified,
        "termination_reason": termination,
        "objective_original_units": master.objective_values[spec.name],
        "normalization": spec.normalization,
        "normalized_objective": master.normalized_values[spec.name],
        "global_lower_bound": lower_bound,
        "global_gap_upper_bound": gap,
        "master_status": master.diagnostics["status"],
        "pricing_status": pricing.get("status") if pricing else None,
        "column_count": len(columns),
        "new_column_count": sum(
            bool(record.get("column_added")) for record in records
        ),
        "iterations": len(records),
        "timing": timing,
        "convergence": convergence,
        "tolerances": _tolerances(config),
        "locks": {
            specs_name: {
                "certified_objective": initial_phase_objectives[index],
                "lock_delta": config.lock_tolerance,
                "effective_bound": initial_phase_objectives[index]
                + config.lock_tolerance,
                "dual_multiplier": master.duals.get(specs_name),
                "violation": master.diagnostics["lock_violations"].get(
                    specs_name, 0.0
                ),
            }
            for index, specs_name in enumerate(
                PHASE_NAMES[:phase_index]
            )
        },
        "master_diagnostics": master.diagnostics,
        "independent_validation": independent_validation,
        "pricing_bound_diagnostics": bound_diagnostics,
        "duplicate_column_diagnostic": (
            {
                "column_id": records[-1]["pricing_column_id"],
                "existing_master_index": records[-1][
                    "pricing_column_existing_index"
                ],
                "gap": records[-1]["global_gap_upper_bound"],
                "gap_tolerance": config.gap_tolerance,
                "reduced_cost": records[-1]["pricing_reduced_cost"],
                "restricted_min_reduced_cost": records[-1][
                    "restricted_min_reduced_cost"
                ],
                "pricing_status": records[-1]["pricing_status"],
                "master_status": records[-1]["master_status"],
                "master_primal_feasible": records[-1][
                    "master_primal_feasible"
                ],
                "evaluation_matches": records[-1]["evaluation_matches"],
                "certificate_gate_failures": records[-1][
                    "certificate_gate_failures"
                ],
            }
            if records and records[-1]["pricing_column_duplicate"]
            else None
        ),
        "pricing": pricing,
        "pricing_gradient": gradient.tolist() if gradient is not None else None,
        "pricing_schedule": _vector_assignments(schedule)
        if schedule is not None
        else None,
        "weights": master.weights.tolist(),
        "continuous_marginals": master.marginals.tolist(),
        "column_ids": [_column_id(vector) for vector in columns],
        "records": records,
        "elapsed_seconds": elapsed,
        "cumulative_elapsed_seconds": cumulative_elapsed,
    }


def _evaluation_matches(
    master: MasterResult,
    specs: Sequence[ObjectiveSpec],
    config: FourPhaseConfig,
) -> bool:
    for spec in specs:
        direct = float(np.dot(master.residuals[spec.name], master.residuals[spec.name]))
        stored = master.objective_values[spec.name]
        normalized_error = abs(direct - stored) / spec.normalization
        if normalized_error > config.independent_evaluation_tolerance:
            return False
    return True


def _verify_phase_certificate(
    *,
    problem: Problem,
    specs: Sequence[ObjectiveSpec],
    phase_index: int,
    records: Sequence[dict[str, Any]],
    columns: Sequence[np.ndarray],
    certified_objectives: Sequence[float],
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    config: FourPhaseConfig,
) -> dict[str, Any]:
    violations: list[str] = []
    record = records[-1]
    weights = np.asarray(record["master_weights"], dtype=float)
    marginals = np.asarray(record["master_marginals"], dtype=float)
    column_by_id = {_column_id(column): column for column in columns}
    try:
        matrix = np.column_stack(
            [column_by_id[column_id] for column_id in record["column_ids"]]
        )
    except KeyError:
        return {
            "valid": False,
            "violations": ["Coluna do mestre ausente do registro da fase."],
        }
    master_column_ids = record["column_ids"]
    if weights.shape != (len(master_column_ids),) or marginals.shape != (
        len(problem.coordinates),
    ):
        return {"valid": False, "violations": ["Dimensões do mestre inválidas."]}
    if not np.all(np.isfinite(weights)) or not np.all(np.isfinite(marginals)):
        return {
            "valid": False,
            "violations": ["Pesos ou marginais do mestre não são finitos."],
        }

    weight_sum_error = abs(float(weights.sum()) - 1.0)
    minimum_weight = float(weights.min())
    mixture_marginals = matrix @ weights
    marginal_residual = float(
        np.max(np.abs(mixture_marginals - marginals), initial=0.0)
    )
    if weight_sum_error > config.simplex_tolerance:
        violations.append("Soma independente dos pesos fora da tolerância.")
    if minimum_weight < -config.nonnegative_tolerance:
        violations.append("Peso mestre negativo além da tolerância.")
    if marginal_residual > config.independent_evaluation_tolerance:
        violations.append("Marginais não correspondem à mistura de colunas.")
    column_validation_results = [
        validate_mixture(problem, [(column, Fraction(1))])
        for column in matrix.T
    ]
    invalid_columns = [
        result
        for result in column_validation_results
        if not result["valid"]
    ]
    if invalid_columns:
        violations.append("Uma ou mais colunas do mestre são inválidas.")

    objective_values = _independent_objective_values(
        problem, credits, expectations, marginals, specs
    )
    active = specs[phase_index]
    incumbent = objective_values[active.name]
    if abs(incumbent - float(record["normalized_objective"])) > (
        config.independent_evaluation_tolerance
    ):
        violations.append("Reavaliação independente do objetivo diverge.")

    for index in range(phase_index):
        bound = certified_objectives[index] + config.lock_tolerance
        if objective_values[specs[index].name] > (
            bound + config.lock_feasibility_tolerance
        ):
            violations.append(f"Lock independente violado: {specs[index].name}.")

    gradient = _independent_objective_gradient(
        problem, credits, expectations, active, marginals
    )
    duals = record["duals"]
    effective_duals: dict[str, float] = {}
    for index in range(phase_index):
        dual = float(duals.get(specs[index].name, math.nan))
        if not math.isfinite(dual) or dual < -config.nonnegative_tolerance:
            violations.append(f"Dual de lock inválido: {specs[index].name}.")
            continue
        effective = max(0.0, dual)
        effective_duals[specs[index].name] = effective
        if abs(
            effective
            - float(record["effective_duals"].get(specs[index].name, math.nan))
        ) > config.independent_evaluation_tolerance:
            violations.append(
                f"Multiplicador efetivo inconsistente: {specs[index].name}."
            )
        gradient += effective * _independent_objective_gradient(
            problem, credits, expectations, specs[index], marginals
        )
    stored_gradient = np.asarray(record["lagrangian_gradient"], dtype=float)
    gradient_error = float(
        np.max(np.abs(gradient - stored_gradient), initial=0.0)
    )
    if not np.all(np.isfinite(gradient)):
        violations.append("Gradiente independente contém valores não finitos.")
    if gradient_error > config.independent_evaluation_tolerance:
        violations.append("Gradiente do pricing não reproduz o gradiente Lagrangiano.")

    schedule = np.asarray(record["pricing_schedule_vector"], dtype=float)
    schedule_validation = validate_mixture(
        problem, [(schedule, Fraction(1))]
    )
    if not schedule_validation["valid"]:
        violations.append("A coluna do pricing falha na validação independente.")
    pricing = record["pricing"]
    if pricing.get("status") != "OPTIMAL":
        violations.append("Pricing não tem status OPTIMAL.")
    try:
        pricing_bound, bound_diagnostics = _independent_pricing_lower_bound(
            pricing, gradient, schedule, problem, config
        )
    except (KeyError, TypeError, ValueError, OverflowError) as error:
        pricing_bound = math.nan
        bound_diagnostics = {"valid": False, "error": str(error)}
        violations.append(f"Bound independente de pricing inválido: {error}.")
    schedule_value = math.fsum(
        float(coefficient) * int(selected)
        for coefficient, selected in zip(gradient, schedule)
    )
    if math.isfinite(pricing_bound) and (
        pricing_bound > schedule_value + config.independent_evaluation_tolerance
    ):
        violations.append("Bound inferior do pricing excede a solução viável.")
    if math.isfinite(pricing_bound) and abs(
        pricing_bound - float(record["pricing_lower_bound"])
    ) > config.independent_evaluation_tolerance:
        violations.append("Bound de pricing registrado não foi reproduzido.")
    if abs(
        schedule_value - float(record["pricing_reduced_cost"])
        - float(np.dot(gradient, marginals))
    ) > config.independent_evaluation_tolerance:
        violations.append("Custo reduzido do pricing não foi reproduzido.")
    column_id = _column_id(schedule)
    is_duplicate = column_id in record["column_ids"]
    if is_duplicate != bool(record["pricing_column_duplicate"]):
        violations.append("Detecção de coluna repetida inconsistente.")
    restricted_min_reduced_cost = float(
        np.min(gradient @ matrix - float(np.dot(gradient, marginals)))
    )
    if abs(
        restricted_min_reduced_cost
        - float(record["restricted_min_reduced_cost"])
    ) > config.independent_evaluation_tolerance:
        violations.append("Custo reduzido mínimo do mestre não foi reproduzido.")

    independent_lock_dual_slack = sum(
        effective_duals.get(specs[index].name, 0.0)
        * (
            certified_objectives[index]
            + config.lock_tolerance
            - objective_values[specs[index].name]
        )
        for index in range(phase_index)
    )
    independent_gap_decomposition = (
        independent_lock_dual_slack
        + float(np.dot(gradient, marginals))
        - pricing_bound
    )
    if abs(
        independent_lock_dual_slack
        - float(record["lock_dual_slack_gap"])
    ) > config.independent_evaluation_tolerance:
        violations.append("Resíduo complementar dos locks não foi reproduzido.")
    if abs(
        independent_gap_decomposition - float(record["gap_decomposition"])
    ) > config.independent_evaluation_tolerance:
        violations.append("Decomposição independente do gap diverge.")

    lagrangian_at_mix = incumbent
    for index in range(phase_index):
        effective = effective_duals.get(specs[index].name, math.nan)
        lagrangian_at_mix += effective * (
            objective_values[specs[index].name]
            - certified_objectives[index]
            - config.lock_tolerance
        )
    recomputed_lower_bound = (
        lagrangian_at_mix
        - float(np.dot(gradient, marginals))
        + pricing_bound
    )
    recomputed_gap = max(0.0, incumbent - recomputed_lower_bound)
    if abs(recomputed_lower_bound - float(record["global_lower_bound"])) > (
        config.independent_evaluation_tolerance
    ):
        violations.append("Bound global não foi reproduzido independentemente.")
    if abs(recomputed_gap - float(record["global_gap_upper_bound"])) > (
        config.independent_evaluation_tolerance
    ):
        violations.append("Gap global não foi reproduzido independentemente.")
    if recomputed_gap > config.gap_tolerance:
        violations.append("Gap global independente excede a tolerância.")
    if record["master_status"] != cp.OPTIMAL:
        violations.append("Mestre não tem status OPTIMAL.")
    if not record["master_primal_feasible"]:
        violations.append("Mestre não passou pelas verificações primais.")

    return {
        "valid": not violations,
        "violations": violations,
        "weight_sum_error": weight_sum_error,
        "minimum_weight": minimum_weight,
        "marginal_residual": marginal_residual,
        "gradient_residual": gradient_error,
        "pricing_schedule_valid": schedule_validation["valid"],
        "pricing_schedule_violations": schedule_validation["violations"],
        "master_columns_valid": not invalid_columns,
        "pricing_column_duplicate": is_duplicate,
        "restricted_min_reduced_cost": restricted_min_reduced_cost,
        "pricing_bound_diagnostics": bound_diagnostics,
        "lock_dual_slack_gap": independent_lock_dual_slack,
        "gap_decomposition": independent_gap_decomposition,
        "recomputed_objective": incumbent,
        "recomputed_global_lower_bound": recomputed_lower_bound,
        "recomputed_global_gap": recomputed_gap,
    }


def _check_rational_locks(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    specs: Sequence[ObjectiveSpec],
    phases: Sequence[dict[str, Any]],
    marginals: Sequence[Fraction],
    config: FourPhaseConfig,
) -> dict[str, dict[str, Any]]:
    vector = np.asarray([float(value) for value in marginals], dtype=float)
    values = _independent_objective_values(
        problem, credits, expectations, vector, specs
    )
    checks: dict[str, dict[str, Any]] = {}
    for index, spec in enumerate(specs):
        value = values[spec.name]
        certified = float(phases[index]["normalized_objective"])
        bound = certified + config.lock_tolerance
        checks[spec.name] = {
            "normalized_objective": value,
            "certified_objective": certified,
            "effective_bound": bound,
            "evaluation_tolerance": config.independent_evaluation_tolerance,
            "valid": value
            <= bound + config.independent_evaluation_tolerance,
        }
    return checks


def _check_converted_locks(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    specs: Sequence[ObjectiveSpec],
    phases: Sequence[dict[str, Any]],
    converted: BalancedMarginalConversion,
    config: FourPhaseConfig,
) -> dict[str, dict[str, Any]]:
    vector = np.asarray(
        [
            converted.integer_cells[coordinate] / converted.scale
            for coordinate in problem.coordinates
        ],
        dtype=float,
    )
    values = _independent_objective_values(
        problem, credits, expectations, vector, specs
    )
    checks: dict[str, dict[str, Any]] = {}
    for index, spec in enumerate(specs):
        value = values[spec.name]
        certified = float(phases[index]["normalized_objective"])
        bound = (
            certified
            + config.lock_tolerance
            + config.max_converted_objective_drift
        )
        checks[spec.name] = {
            "normalized_objective": value,
            "certified_objective": certified,
            "effective_bound": bound,
            "valid": value
            <= bound + config.independent_evaluation_tolerance,
        }
    return checks


def _independent_objective_values(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    marginals: np.ndarray,
    specs: Sequence[ObjectiveSpec],
) -> dict[str, float]:
    member_ids = sorted(member.id for member in problem.scenario.members)
    coordinate_index = {
        coordinate: index for index, coordinate in enumerate(problem.coordinates)
    }

    def marginal(member_id: str, service_date: date, role: str) -> float:
        index = coordinate_index.get((member_id, service_date, role))
        return 0.0 if index is None else float(marginals[index])

    total_accumulated = 0.0
    functions_accumulated = 0.0
    total_daily = 0.0
    functions_daily = 0.0
    for member_id in member_ids:
        credit_total = (
            credits[member_id]["auxiliary"] + credits[member_id]["driver"]
        )
        expectation_total = (
            expectations[member_id]["auxiliary"]
            + expectations[member_id]["driver"]
        )
        earned_total = sum(
            (
                marginal(member_id, service_date, role)
                for service_date in problem.days
                for role in ("auxiliary", "driver")
            ),
            0.0,
        )
        target_total_sum = sum(
            (
                float(problem.target_total.get((member_id, service_date), 0))
                for service_date in problem.days
            ),
            0.0,
        )
        total_accumulated += (
            float(credit_total - expectation_total) + earned_total - target_total_sum
        ) ** 2
        for role in ("auxiliary", "driver"):
            earned_role = sum(
                (
                    marginal(member_id, service_date, role)
                    for service_date in problem.days
                ),
                0.0,
            )
            target_role = sum(
                (
                    float(
                        problem.target_role.get(
                            (member_id, service_date, role), 0
                        )
                    )
                    for service_date in problem.days
                ),
                0.0,
            )
            functions_accumulated += (
                float(credits[member_id][role] - expectations[member_id][role])
                + earned_role
                - target_role
            ) ** 2
        for service_date in problem.days:
            total_daily += (
                marginal(member_id, service_date, "auxiliary")
                + marginal(member_id, service_date, "driver")
                - float(problem.target_total.get((member_id, service_date), 0))
            ) ** 2
            for role in ("auxiliary", "driver"):
                functions_daily += (
                    marginal(member_id, service_date, role)
                    - float(
                        problem.target_role.get(
                            (member_id, service_date, role), 0
                        )
                    )
                ) ** 2

    unnormalized = {
        "total_accumulated": total_accumulated,
        "functions_accumulated": functions_accumulated,
        "total_daily": total_daily,
        "functions_daily": functions_daily,
    }
    return {
        spec.name: unnormalized[spec.name] / spec.normalization
        for spec in specs
    }


def _independent_objective_gradient(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    spec: ObjectiveSpec,
    marginals: np.ndarray,
) -> np.ndarray:
    member_ids = sorted(member.id for member in problem.scenario.members)
    coordinate_index = {
        coordinate: index for index, coordinate in enumerate(problem.coordinates)
    }

    def marginal(member_id: str, service_date: date, role: str) -> float:
        index = coordinate_index.get((member_id, service_date, role))
        return 0.0 if index is None else float(marginals[index])

    member_total_residuals: dict[str, float] = {}
    member_role_residuals: dict[tuple[str, str], float] = {}
    member_day_total_residuals: dict[tuple[str, date], float] = {}
    member_day_role_residuals: dict[tuple[str, date, str], float] = {}

    for member_id in member_ids:
        credit_total = (
            credits[member_id]["auxiliary"] + credits[member_id]["driver"]
        )
        expectation_total = (
            expectations[member_id]["auxiliary"]
            + expectations[member_id]["driver"]
        )
        earned_total = sum(
            (
                marginal(member_id, service_date, role)
                for service_date in problem.days
                for role in ("auxiliary", "driver")
            ),
            0.0,
        )
        target_total = sum(
            (
                float(problem.target_total.get((member_id, service_date), 0))
                for service_date in problem.days
            ),
            0.0,
        )
        member_total_residuals[member_id] = (
            float(credit_total - expectation_total)
            + earned_total
            - target_total
        )
        for role in ("auxiliary", "driver"):
            earned_role = sum(
                (
                    marginal(member_id, service_date, role)
                    for service_date in problem.days
                ),
                0.0,
            )
            target_role = sum(
                (
                    float(
                        problem.target_role.get(
                            (member_id, service_date, role), 0
                        )
                    )
                    for service_date in problem.days
                ),
                0.0,
            )
            member_role_residuals[(member_id, role)] = (
                float(
                    credits[member_id][role] - expectations[member_id][role]
                )
                + earned_role
                - target_role
            )
        for service_date in problem.days:
            member_day_total_residuals[(member_id, service_date)] = (
                marginal(member_id, service_date, "auxiliary")
                + marginal(member_id, service_date, "driver")
                - float(
                    problem.target_total.get((member_id, service_date), 0)
                )
            )
            for role in ("auxiliary", "driver"):
                member_day_role_residuals[
                    (member_id, service_date, role)
                ] = marginal(member_id, service_date, role) - float(
                    problem.target_role.get(
                        (member_id, service_date, role), 0
                    )
                )

    gradient = np.zeros(len(problem.coordinates), dtype=float)
    for coordinate, index in coordinate_index.items():
        member_id, service_date, role = coordinate
        if spec.name == "total_accumulated":
            residual = member_total_residuals[member_id]
        elif spec.name == "functions_accumulated":
            residual = member_role_residuals[(member_id, role)]
        elif spec.name == "total_daily":
            residual = member_day_total_residuals[(member_id, service_date)]
        elif spec.name == "functions_daily":
            residual = member_day_role_residuals[
                (member_id, service_date, role)
            ]
        else:
            raise ValueError(f"Fase L2 desconhecida: {spec.name}.")
        gradient[index] = 2.0 * residual / spec.normalization
    return gradient


def _reconstruct_final_weights(
    raw_weights: np.ndarray,
    columns: Sequence[np.ndarray],
    config: FourPhaseConfig,
) -> tuple[RationalWeightReconstruction, dict[str, Any]]:
    minimum = float(raw_weights.min())
    if minimum < -config.nonnegative_tolerance:
        raise ValueError(
            f"Mestre retornou peso negativo além da tolerância: {minimum}."
        )
    clipped = np.maximum(raw_weights, 0.0)
    clipped_sum = float(clipped.sum())
    if clipped_sum <= 0:
        raise ValueError("Mestre retornou pesos sem massa positiva.")
    projected = clipped / clipped_sum
    projection_report = {
        "raw_sum": float(raw_weights.sum()),
        "raw_weights": [float(value) for value in raw_weights],
        "minimum_raw_weight": minimum,
        "clipped_negative_mass": float(np.maximum(-raw_weights, 0).sum()),
        "normalization_applied": clipped_sum != 1.0,
        "projected_weights": [float(value) for value in projected],
        "projected_l1_distance": float(np.abs(projected - raw_weights).sum()),
    }
    if projection_report["projected_l1_distance"] > config.weight_sum_tolerance + config.nonnegative_tolerance:
        raise ValueError(
            "Projeção explícita dos pesos excede o limite de viabilidade."
        )
    result = reconstruct_rational_weights(
        projected.tolist(),
        [_column_id(vector) for vector in columns],
        [[int(value) for value in vector] for vector in columns],
        denominator=config.weight_denominator,
        sum_tolerance=config.weight_sum_tolerance,
        max_weight_error=config.max_weight_error,
        max_marginal_error=config.max_marginal_error,
    )
    return result, projection_report


def _reconstruction_report(
    result: RationalWeightReconstruction,
    projection: dict[str, Any],
    violations: Sequence[str],
) -> dict[str, Any]:
    return {
        "valid": not violations,
        "denominator": result.denominator,
        "column_ids": list(result.column_ids),
        "original_weights": [str(value) for value in result.original_weights],
        "normalized_weights": [str(value) for value in result.normalized_weights],
        "integer_weights": list(result.integer_weights),
        "exact_weights": [
            {"numerator": value.numerator, "denominator": value.denominator}
            for value in result.exact_weights
        ],
        "original_sum": str(result.original_sum),
        "original_sum_exact": {
            "numerator": result.original_sum_exact.numerator,
            "denominator": result.original_sum_exact.denominator,
        },
        "normalization_applied": result.normalization_applied,
        "projection": projection,
        "original_marginals": [str(value) for value in result.original_marginals],
        "normalized_marginals": [str(value) for value in result.normalized_marginals],
        "reconstructed_marginals": [
            {"numerator": value.numerator, "denominator": value.denominator}
            for value in result.reconstructed_marginals
        ],
        "max_weight_error": str(result.max_weight_error),
        "max_normalized_weight_error": str(result.max_normalized_weight_error),
        "max_marginal_error": str(result.max_marginal_error),
        "max_normalized_marginal_error": str(
            result.max_normalized_marginal_error
        ),
        "violations": list(violations),
    }


def _conversion_report(
    result: BalancedMarginalConversion,
) -> dict[str, Any]:
    return {
        "scale": result.scale,
        "cell_count": len(result.integer_cells),
        "role_conservation_valid": result.role_conservation_valid,
        "total_identity_valid": result.total_identity_valid,
        "cp_sat_safe": result.cp_sat_safe,
        "cp_sat_safe_bound": result.cp_sat_safe_bound,
        "rounding_objective": {
            "numerator": result.rounding_objective.numerator,
            "denominator": result.rounding_objective.denominator,
        },
        "max_cell_error": _fraction_json(max(result.cell_errors.values(), default=Fraction())),
        "max_accumulated_error": _fraction_json(
            max(result.accumulated_errors.values(), default=Fraction())
        ),
        "daily_role_totals": {
            f"{role}/{service_date.isoformat()}": sum(
                result.integer_cells[(member_id, service_date, role)]
                for member_id in result.members
            )
            for service_date in result.dates
            for role in result.roles
        },
        "accumulated_units": {
            f"{member_id}/{role}": units
            for (member_id, role), units in result.accumulated_units.items()
        },
        "weekly_units": {
            f"{member_id}/{week_start.isoformat()}/{role}": units
            for (member_id, week_start, role), units in result.weekly_units.items()
        },
        "integer_cells": {
            f"{member_id}/{service_date.isoformat()}/{role}": units
            for (member_id, service_date, role), units in result.integer_cells.items()
        },
        "cell_errors": {
            f"{member_id}/{service_date.isoformat()}/{role}": _fraction_json(error)
            for (member_id, service_date, role), error in result.cell_errors.items()
        },
        "accumulated_errors": {
            f"{member_id}/{role}": _fraction_json(error)
            for (member_id, role), error in result.accumulated_errors.items()
        },
        "lexicographic_tie_break": result.lexicographic_tie_break,
    }


def _converted_objective_drift(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    specs: Sequence[ObjectiveSpec],
    exact_marginals: Sequence[Fraction],
    converted: BalancedMarginalConversion,
) -> dict[str, float]:
    continuous = np.asarray([float(value) for value in exact_marginals], dtype=float)
    integer = np.asarray(
        [
            converted.integer_cells[coordinate] / converted.scale
            for coordinate in problem.coordinates
        ],
        dtype=float,
    )
    continuous_values = _independent_objective_values(
        problem, credits, expectations, continuous, specs
    )
    integer_values = _independent_objective_values(
        problem, credits, expectations, integer, specs
    )
    return {
        spec.name: abs(continuous_values[spec.name] - integer_values[spec.name])
        for spec in specs
    }


def _sparse(
    rows: Sequence[int],
    columns: Sequence[int],
    data: Sequence[float],
    shape: tuple[int, int],
) -> csr_matrix:
    return coo_matrix((data, (rows, columns)), shape=shape).tocsr()


def _input_hash(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
    config: FourPhaseConfig,
) -> str:
    payload = {
        "scenario": problem.scenario.id,
        "days": [day.isoformat() for day in problem.days],
        "members": [
            {
                "id": member.id,
                "auxiliary": member.can_auxiliary,
                "driver": member.can_driver,
                "entry_date": member.entry_date.isoformat(),
            }
            for member in sorted(problem.scenario.members, key=lambda item: item.id)
        ],
        "unavailable": {
            key: [
                (start.isoformat(), end.isoformat())
                for start, end in value
            ]
            for key, value in sorted(problem.scenario.unavailable.items())
        },
        "historical_actual": sorted(
            (member_id, service_date.isoformat())
            for member_id, service_date in problem.scenario.historical_actual
        ),
        "credits": _history_json(credits),
        "expectations": _history_json(expectations),
        "target_total": [
            (member_id, service_date.isoformat(), str(value))
            for (member_id, service_date), value in sorted(
                problem.target_total.items(),
                key=lambda item: (item[0][1], item[0][0]),
            )
        ],
        "target_role": [
            (member_id, service_date.isoformat(), role, str(value))
            for (member_id, service_date, role), value in sorted(
                problem.target_role.items(),
                key=lambda item: (item[0][1], item[0][2], item[0][0]),
            )
        ],
        "config": asdict(config),
        "coordinates": [
            (member_id, service_date.isoformat(), role)
            for member_id, service_date, role in problem.coordinates
        ],
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _input_snapshot(
    problem: Problem,
    credits: Mapping[str, Mapping[str, Fraction]],
    expectations: Mapping[str, Mapping[str, Fraction]],
) -> dict[str, Any]:
    return {
        "days": [day.isoformat() for day in problem.days],
        "members": [
            {
                "id": member.id,
                "can_auxiliary": member.can_auxiliary,
                "can_driver": member.can_driver,
                "entry_date": member.entry_date.isoformat(),
            }
            for member in sorted(problem.scenario.members, key=lambda item: item.id)
        ],
        "unavailable": {
            member_id: [
                {"start": start.isoformat(), "end": end.isoformat()}
                for start, end in ranges
            ]
            for member_id, ranges in sorted(problem.scenario.unavailable.items())
        },
        "historical_actual": [
            {"member_id": member_id, "date": service_date.isoformat()}
            for member_id, service_date in sorted(
                problem.scenario.historical_actual
            )
        ],
        "target_total": [
            {
                "member_id": member_id,
                "date": service_date.isoformat(),
                "value": str(value),
            }
            for (member_id, service_date), value in sorted(
                problem.target_total.items(), key=lambda item: (item[0][1], item[0][0])
            )
        ],
        "target_role": [
            {
                "member_id": member_id,
                "date": service_date.isoformat(),
                "role": role,
                "value": str(value),
            }
            for (member_id, service_date, role), value in sorted(
                problem.target_role.items(),
                key=lambda item: (
                    item[0][1],
                    item[0][2],
                    item[0][0],
                ),
            )
        ],
        "credits": _history_json(credits),
        "expectations": _history_json(expectations),
        "coordinate_order": [
            (member_id, service_date.isoformat(), role)
            for member_id, service_date, role in problem.coordinates
        ],
    }


def _history_json(
    values: Mapping[str, Mapping[str, Fraction]],
) -> dict[str, dict[str, tuple[int, int]]]:
    return {
        member_id: {
            role: (value.numerator, value.denominator)
            for role, value in sorted(row.items())
        }
        for member_id, row in sorted(values.items())
    }


def _solver_versions() -> dict[str, str]:
    from importlib.metadata import PackageNotFoundError, version

    versions = {"python": sys.version.split()[0]}
    for distribution in ("ortools", "cvxpy", "clarabel", "scipy", "numpy"):
        try:
            versions[distribution] = version(distribution)
        except PackageNotFoundError:
            versions[distribution] = "unknown"
    return versions


def _tolerances(config: FourPhaseConfig) -> dict[str, float]:
    return {
        "normalized_gap": config.gap_tolerance,
        "master_solver": config.master_solver_tolerance,
        "normalized_lock": config.lock_tolerance,
        "independent_evaluation": config.independent_evaluation_tolerance,
        "simplex": config.simplex_tolerance,
        "nonnegative": config.nonnegative_tolerance,
        "lock_feasibility": config.lock_feasibility_tolerance,
    }


def _validate_config(config: FourPhaseConfig) -> None:
    positive_floats = (
        config.time_limit_seconds,
        config.gap_tolerance,
        config.master_solver_tolerance,
        config.pricing_time_limit_seconds,
    )
    if any(not math.isfinite(value) or value <= 0 for value in positive_floats):
        raise ValueError("Limites de tempo, iterações, gaps e escalas devem ser positivos.")
    positive_integers = (
        config.max_iterations_per_phase,
        config.weight_denominator,
        config.marginal_scale,
    )
    if any(
        isinstance(value, bool) or not isinstance(value, int) or value <= 0
        for value in positive_integers
    ):
        raise ValueError("Iterações e escalas devem ser inteiros positivos.")
    nonnegative = (
        config.lock_tolerance,
        config.independent_evaluation_tolerance,
        config.simplex_tolerance,
        config.nonnegative_tolerance,
        config.lock_feasibility_tolerance,
        config.weight_sum_tolerance,
        config.max_weight_error,
        config.max_marginal_error,
        config.max_converted_objective_drift,
    )
    if any(not math.isfinite(value) or value < 0 for value in nonnegative):
        raise ValueError("As tolerâncias devem ser finitas e não negativas.")
    if config.pricing_workers != 1:
        raise ValueError("A configuração experimental normativa exige um worker.")
    if config.master_solver.upper() != "CLARABEL":
        raise ValueError("A formulação experimental exige mestre CLARABEL.")
    if config.pricing_solver.upper() not in {"HIGHS", "SCIPY/HIGHS", "CP-SAT"}:
        raise ValueError("Solver de pricing deve ser HIGHS ou CP-SAT.")


def _validate_coordinates(problem: Problem) -> None:
    role_order = {"auxiliary": 0, "driver": 1}
    expected = tuple(
        sorted(
            problem.coordinates,
            key=lambda item: (item[1], role_order.get(item[2], 2), item[0]),
        )
    )
    if len(set(problem.coordinates)) != len(problem.coordinates):
        raise ValueError("As coordenadas do problema devem ser únicas.")
    if any(role not in role_order for _, _, role in problem.coordinates):
        raise ValueError("As coordenadas contêm uma função desconhecida.")
    if problem.coordinates != expected:
        raise ValueError(
            "As coordenadas devem estar em ordem canônica por data, função e ID."
        )


def _canonical_vector(vector: np.ndarray) -> np.ndarray:
    values = np.asarray(vector, dtype=float).reshape(-1)
    if not np.all(np.isfinite(values)):
        raise ValueError("Coluna contém valores não finitos.")
    rounded = np.rint(values)
    if np.max(np.abs(values - rounded), initial=0.0) > 1e-8:
        raise ValueError("Coluna do pricing não é inteira.")
    return rounded.astype(np.int8)


def _column_id(vector: np.ndarray) -> str:
    return hashlib.sha256(bytes(_canonical_vector(vector))).hexdigest()


def _vector_assignments(vector: np.ndarray | None) -> list[int] | None:
    if vector is None:
        return None
    return [int(value) for value in _canonical_vector(vector)]


def _fraction_json(value: Fraction) -> dict[str, int]:
    return {"numerator": value.numerator, "denominator": value.denominator}
