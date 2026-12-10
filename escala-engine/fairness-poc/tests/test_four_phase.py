from dataclasses import replace
from datetime import date
from fractions import Fraction
import json
from pathlib import Path
import subprocess
import sys
import time

import numpy as np
import pytest

from fairness_poc import four_phase
from fairness_poc.__main__ import (
    _pricing_constraint_structure,
    build_problem,
    build_scenarios,
)
from fairness_poc.four_phase import (
    FourPhaseConfig,
    MasterResult,
    _column_id,
    _build_objectives,
    _independent_pricing_lower_bound,
    _independent_objective_values,
    _independent_objective_gradient,
    _lagrangian_gradient,
    _normalize_history,
    _objective_gradient,
    _run_phase,
    _solve_master,
    run_four_phase_column_generation,
)


def _one_day_problem():
    return build_problem(
        build_scenarios()[0],
        period_start=date(2026, 11, 1),
        day_count=1,
    )


def test_four_objective_matrices_match_independent_formulas():
    problem = _one_day_problem()
    members = {member.id: {} for member in problem.scenario.members}
    credits = _normalize_history(problem, members, "credits")
    expectations = _normalize_history(problem, members, "expectations")
    specs = _build_objectives(problem, credits, expectations)
    marginals = np.random.default_rng(42).random(len(problem.coordinates))

    independent = _independent_objective_values(
        problem, credits, expectations, marginals, specs
    )

    assert tuple(spec.name for spec in specs) == (
        "total_accumulated",
        "functions_accumulated",
        "total_daily",
        "functions_daily",
    )
    for spec in specs:
        residual = spec.matrix @ marginals + spec.offset
        matrix_value = float(np.dot(residual, residual)) / spec.normalization
        assert independent[spec.name] == pytest.approx(matrix_value, abs=1e-12)


def test_master_uses_configured_solver_tolerance(monkeypatch):
    problem = _one_day_problem()
    empty_history = {member.id: {} for member in problem.scenario.members}
    credits = _normalize_history(problem, empty_history, "credits")
    specs = _build_objectives(problem, credits, credits)
    options = {}
    original_solve = four_phase.cp.Problem.solve

    def capture_options(problem, *args, **kwargs):
        options.update(kwargs)
        return original_solve(problem, *args, **kwargs)

    monkeypatch.setattr(four_phase.cp.Problem, "solve", capture_options)
    _solve_master(
        columns=[np.zeros(len(problem.coordinates))],
        specs=specs,
        active_index=0,
        certified_objectives=[],
        config=FourPhaseConfig(master_solver_tolerance=1e-8),
    )

    assert options["tol_gap_abs"] == 1e-8
    assert options["tol_gap_rel"] == 1e-8
    assert options["tol_feas"] == 1e-8


@pytest.mark.parametrize("value", [0.0, float("nan"), float("inf")])
def test_master_solver_tolerance_must_be_finite_and_positive(value):
    with pytest.raises(ValueError, match="positivos"):
        run_four_phase_column_generation(
            _one_day_problem(),
            FourPhaseConfig(master_solver_tolerance=value),
        )


def test_each_phase_gradient_matches_finite_difference():
    problem = _one_day_problem()
    empty_history = {member.id: {} for member in problem.scenario.members}
    credits = _normalize_history(problem, empty_history, "credits")
    expectations = _normalize_history(problem, empty_history, "expectations")
    specs = _build_objectives(problem, credits, expectations)
    marginals = np.random.default_rng(7).random(len(problem.coordinates))
    epsilon = 1e-6

    for spec in specs:
        gradient = _objective_gradient(spec, marginals)
        independent_gradient = _independent_objective_gradient(
            problem, credits, expectations, spec, marginals
        )
        np.testing.assert_allclose(
            independent_gradient, gradient, rtol=0, atol=1e-12
        )
        for coordinate in (0, len(marginals) // 2, len(marginals) - 1):
            plus = marginals.copy()
            minus = marginals.copy()
            plus[coordinate] += epsilon
            minus[coordinate] -= epsilon
            plus_residual = spec.matrix @ plus + spec.offset
            minus_residual = spec.matrix @ minus + spec.offset
            plus_value = float(np.dot(plus_residual, plus_residual))
            minus_value = float(np.dot(minus_residual, minus_residual))
            finite_difference = (
                plus_value - minus_value
            ) / (2 * epsilon * spec.normalization)
            assert gradient[coordinate] == pytest.approx(
                finite_difference, abs=1e-7
            )


def test_tertiary_and_quaternary_gradients_include_every_prior_lock():
    problem = _one_day_problem()
    empty_history = {member.id: {} for member in problem.scenario.members}
    credits = _normalize_history(problem, empty_history, "credits")
    expectations = _normalize_history(problem, empty_history, "expectations")
    specs = _build_objectives(problem, credits, expectations)
    marginals = np.random.default_rng(11).random(len(problem.coordinates))

    master = MasterResult(
        weights=np.array([1.0]),
        marginals=marginals,
        objective_values={},
        normalized_values={},
        residuals={},
        duals={
            "total_accumulated": 0.3,
            "functions_accumulated": 0.5,
            "total_daily": 0.7,
        },
        diagnostics={},
    )
    for phase_index in (2, 3):
        expected = _objective_gradient(specs[phase_index], marginals)
        for index in range(phase_index):
            expected += master.duals[specs[index].name] * _objective_gradient(
                specs[index], marginals
            )
        np.testing.assert_allclose(
            _lagrangian_gradient(
                specs,
                phase_index,
                master,
                dual_tolerance=1e-10,
            ),
            expected,
            rtol=0,
            atol=1e-12,
        )


def test_extreme_and_invalid_lock_multipliers_are_handled_conservatively():
        problem = _one_day_problem()
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        specs = _build_objectives(problem, credits, credits)
        marginals = np.full(len(problem.coordinates), 0.25)
        master = MasterResult(
            weights=np.array([1.0]),
            marginals=marginals,
            objective_values={},
            normalized_values={},
            residuals={},
            duals={"total_accumulated": 1e300},
            diagnostics={},
        )
        gradient = _lagrangian_gradient(
            specs, 1, master, dual_tolerance=1e-10
        )
        assert np.all(np.isfinite(gradient))

        master.duals["total_accumulated"] = float("inf")
        with pytest.raises(RuntimeError, match="Multiplicador inválido"):
            _lagrangian_gradient(specs, 1, master, dual_tolerance=1e-10)
        master.duals["total_accumulated"] = -1e-6
        with pytest.raises(RuntimeError, match="Multiplicador inválido"):
            _lagrangian_gradient(specs, 1, master, dual_tolerance=1e-10)


def test_independent_pricing_bound_rejects_an_invalid_solver_bound():
        problem = _one_day_problem()
        gradient = np.zeros(len(problem.coordinates))
        schedule = np.asarray(
            four_phase.solve_pricing(
                problem,
                max_time_seconds=10,
                solver="HIGHS",
            )[0],
            dtype=np.int8,
        )
        config = FourPhaseConfig()

        with pytest.raises(ValueError, match="excede"):
            _independent_pricing_lower_bound(
                {
                    "status": "OPTIMAL",
                    "solver": "SciPy/HiGHS MILP",
                    "objective": 0.0,
                    "best_bound": 1.0,
                    "bound_safety_tolerance": 1e-10,
                },
                gradient,
                schedule,
                problem,
                config,
            )


def test_cp_sat_pricing_bound_includes_outward_rounding_and_quantization():
    problem = _one_day_problem()
    gradient = np.zeros(len(problem.coordinates))
    schedule = np.asarray(
            four_phase.solve_pricing(
                problem,
                max_time_seconds=10,
                solver="HIGHS",
            )[0],
            dtype=np.int8,
    )
    result, diagnostics = _independent_pricing_lower_bound(
            {
                "status": "OPTIMAL",
                "solver": "OR-Tools CP-SAT",
                "objective_scaled": 0.0,
                "best_bound_scaled": 0.0,
                "quantization_error_bound": 2 / four_phase.PRICING_SCALE,
            },
            gradient,
            schedule,
            problem,
            FourPhaseConfig(),
    )

    assert diagnostics["valid"]
    assert diagnostics["conservative_integer_bound"] == -1
    assert diagnostics["quantization_error_subtracted"] == pytest.approx(
            2 / four_phase.PRICING_SCALE
    )
    assert result < -2 / four_phase.PRICING_SCALE


def test_cp_sat_pricing_bound_rejects_insufficient_quantization_margin():
    problem = _one_day_problem()
    gradient = np.zeros(len(problem.coordinates))
    schedule = np.asarray(
            four_phase.solve_pricing(
                problem,
                max_time_seconds=10,
                solver="HIGHS",
            )[0],
            dtype=np.int8,
    )

    with pytest.raises(ValueError, match="quantização"):
            _independent_pricing_lower_bound(
                {
                    "status": "OPTIMAL",
                    "solver": "OR-Tools CP-SAT",
                    "objective_scaled": 0.0,
                    "best_bound_scaled": 0.0,
                    "quantization_error_bound": 0.0,
                },
                gradient,
                schedule,
                problem,
                FourPhaseConfig(),
            )


def _mocked_phase(
        problem,
        columns,
        *,
        phase_index,
        certified_objectives,
        master_override=None,
        pricing_bound_delta=0.0,
        config=None,
):
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        expectations = _normalize_history(problem, empty_history, "expectations")
        specs = _build_objectives(problem, credits, expectations)
        config = config or FourPhaseConfig(
            time_limit_seconds=60,
            pricing_time_limit_seconds=10,
            gap_tolerance=5e-5,
        )

        def solve_master(**kwargs):
            result = _solve_master(**kwargs)
            if master_override is not None:
                master_override(result)
            return result

        def solve_pricing(_problem, gradient=None, **_kwargs):
            schedule = columns[0]
            objective = float(np.dot(gradient, schedule))
            return schedule, {
                "status": "OPTIMAL",
                "solver": "SciPy/HiGHS MILP",
                "objective": objective,
                "best_bound": objective - pricing_bound_delta,
                "bound_safety_tolerance": 1e-10,
                "wall_time_seconds": 0.001,
            }

        return specs, credits, expectations, config, solve_master, solve_pricing


def test_bound_gap_close_to_tolerance_is_checked_without_rounding_up(monkeypatch):
        problem = _one_day_problem()
        column = np.asarray(
            four_phase.solve_pricing(
                problem, max_time_seconds=10, solver="HIGHS"
            )[0],
            dtype=np.int8,
        )
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        specs = _build_objectives(problem, credits, credits)
        master = _solve_master(
            columns=[column],
            specs=specs,
            active_index=0,
            certified_objectives=[],
            config=FourPhaseConfig(),
        )
        lock_slack = 4.5e-5
        certified_objectives = [
            master.normalized_values[specs[0].name]
            - FourPhaseConfig().lock_tolerance
            + lock_slack
        ]

        def positive_dual(result):
            result.duals[specs[0].name] = 1.0
            result.diagnostics["primal_feasible"] = True

        (
            specs,
            credits,
            expectations,
            config,
            solve_master,
            solve_pricing,
        ) = _mocked_phase(
            problem,
            [column],
            phase_index=1,
            certified_objectives=certified_objectives,
            master_override=positive_dual,
        )
        monkeypatch.setattr(four_phase, "_solve_master", solve_master)
        monkeypatch.setattr(four_phase, "solve_pricing", solve_pricing)
        outcome = _run_phase(
            problem=problem,
            specs=specs,
            phase_index=1,
            columns=[column],
            column_ids={_column_id(column)},
            certified_objectives=certified_objectives,
            credits=credits,
            expectations=expectations,
            config=config,
            started=time.monotonic(),
        )

        gap = outcome["report"]["global_gap_upper_bound"]
        assert gap < config.gap_tolerance
        assert outcome["certified"]


def test_repeated_pricing_column_with_positive_gap_stays_provisional(monkeypatch):
        problem = _one_day_problem()
        column = np.asarray(
            four_phase.solve_pricing(
                problem, max_time_seconds=10, solver="HIGHS"
            )[0],
            dtype=np.int8,
        )
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        specs = _build_objectives(problem, credits, credits)
        first_master = _solve_master(
            columns=[column],
            specs=specs,
            active_index=0,
            certified_objectives=[],
            config=FourPhaseConfig(),
        )
        phase0_value = first_master.normalized_values[specs[0].name]
        lock_slack = 1e-3
        certified_objectives = [
            phase0_value - FourPhaseConfig().lock_tolerance + lock_slack
        ]

        def inconsistent_dual(master):
            master.duals[specs[0].name] = 1.0
            master.diagnostics["primal_feasible"] = True

        (
            specs,
            credits,
            expectations,
            config,
            solve_master,
            solve_pricing,
        ) = _mocked_phase(
            problem,
            [column],
            phase_index=1,
            certified_objectives=certified_objectives,
            master_override=inconsistent_dual,
        )
        monkeypatch.setattr(four_phase, "_solve_master", solve_master)
        monkeypatch.setattr(four_phase, "solve_pricing", solve_pricing)
        outcome = _run_phase(
            problem=problem,
            specs=specs,
            phase_index=1,
            columns=[column],
            column_ids={_column_id(column)},
            certified_objectives=certified_objectives,
            credits=credits,
            expectations=expectations,
            config=config,
            started=time.monotonic(),
        )

        report = outcome["report"]
        assert not outcome["certified"]
        assert report["termination_reason"] == (
            "duplicate_column_with_gap_above_tolerance"
        )
        assert report["records"][0]["pricing_column_duplicate"]
        assert report["records"][0]["global_gap_upper_bound"] > config.gap_tolerance
        assert not report["independent_validation"]["valid"]


def test_repeated_pricing_column_with_no_material_gap_can_certify(monkeypatch):
        problem = _one_day_problem()
        column = np.asarray(
            four_phase.solve_pricing(
                problem, max_time_seconds=10, solver="HIGHS"
            )[0],
            dtype=np.int8,
        )
        specs, credits, expectations, config, solve_master, solve_pricing = (
            _mocked_phase(problem, [column], phase_index=0, certified_objectives=[])
        )
        monkeypatch.setattr(four_phase, "_solve_master", solve_master)
        monkeypatch.setattr(four_phase, "solve_pricing", solve_pricing)
        outcome = _run_phase(
            problem=problem,
            specs=specs,
            phase_index=0,
            columns=[column],
            column_ids={_column_id(column)},
            certified_objectives=[],
            credits=credits,
            expectations=expectations,
            config=config,
            started=time.monotonic(),
        )

        assert outcome["certified"]
        assert outcome["report"]["records"][0]["pricing_column_duplicate"]
        assert outcome["report"]["records"][0]["global_gap_upper_bound"] <= (
            config.gap_tolerance
        )
        assert outcome["report"]["independent_validation"]["valid"]


def test_degenerate_master_with_duplicate_columns_preserves_marginals():
        problem = _one_day_problem()
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        specs = _build_objectives(problem, credits, credits)
        column = np.asarray(
            four_phase.solve_pricing(
                problem, max_time_seconds=10, solver="HIGHS"
            )[0],
            dtype=np.int8,
        )

        result = _solve_master(
            columns=[column, column.copy()],
            specs=specs,
            active_index=0,
            certified_objectives=[],
            config=FourPhaseConfig(),
        )

        assert result.diagnostics["status"] == "optimal"
        assert result.diagnostics["primal_feasible"]
        assert result.weights.sum() == pytest.approx(1.0, abs=1e-10)
        np.testing.assert_allclose(result.marginals, column, atol=1e-10)


def test_phase_time_limit_before_or_during_master_stops_without_certification(
        monkeypatch,
):
        problem = _one_day_problem()
        column = np.asarray(
            four_phase.solve_pricing(
                problem, max_time_seconds=10, solver="HIGHS"
            )[0],
            dtype=np.int8,
        )
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        specs = _build_objectives(problem, credits, credits)
        config = FourPhaseConfig(time_limit_seconds=0.005)

        def delayed_master(**kwargs):
            result = _solve_master(**kwargs)
            time.sleep(0.02)
            return result

        monkeypatch.setattr(four_phase, "_solve_master", delayed_master)
        monkeypatch.setattr(
            four_phase,
            "solve_pricing",
            lambda *_args, **_kwargs: pytest.fail(
                "pricing não deve iniciar após expirar o limite global"
            ),
        )
        outcome = _run_phase(
            problem=problem,
            specs=specs,
            phase_index=0,
            columns=[column],
            column_ids={_column_id(column)},
            certified_objectives=[],
            credits=credits,
            expectations=credits,
            config=config,
            started=time.monotonic(),
        )

        assert not outcome["certified"]
        assert outcome["report"]["termination_reason"] == "global_time_limit"
        assert not outcome["report"]["records"]


def test_phase_time_limit_expired_before_entry_skips_master(monkeypatch):
        problem = _one_day_problem()
        column = np.asarray(
            four_phase.solve_pricing(
                problem, max_time_seconds=10, solver="HIGHS"
            )[0],
            dtype=np.int8,
        )
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        specs = _build_objectives(problem, credits, credits)
        monkeypatch.setattr(
            four_phase,
            "_solve_master",
            lambda **_kwargs: pytest.fail("mestre não deveria iniciar"),
        )
        outcome = _run_phase(
            problem=problem,
            specs=specs,
            phase_index=0,
            columns=[column],
            column_ids={_column_id(column)},
            certified_objectives=[],
            credits=credits,
            expectations=credits,
            config=FourPhaseConfig(time_limit_seconds=0.005),
            started=time.monotonic() - 0.1,
        )

        assert not outcome["certified"]
        assert outcome["report"]["termination_reason"] == "global_time_limit"
        assert outcome["report"]["iterations"] == 0


def test_cached_pricing_structure_is_identical_on_reuse():
        problem = _one_day_problem()
        args = (
            problem.coordinates,
            tuple(member.id for member in problem.scenario.members),
            problem.days,
        )
        _pricing_constraint_structure.cache_clear()

        first = _pricing_constraint_structure(*args)
        second = _pricing_constraint_structure(*args)

        assert _pricing_constraint_structure.cache_info().hits == 1
        assert (first[0] != second[0]).nnz == 0
        assert first[1:] == second[1:]


def test_certificate_input_hash_includes_explicit_marginal_targets():
        problem = _one_day_problem()
        empty_history = {member.id: {} for member in problem.scenario.members}
        credits = _normalize_history(problem, empty_history, "credits")
        config = FourPhaseConfig()
        modified_targets = dict(problem.target_total)
        key = next(iter(modified_targets))
        modified_targets[key] += Fraction(1, 100)
        changed_problem = replace(problem, target_total=modified_targets)

        original_hash = four_phase._input_hash(problem, credits, credits, config)
        changed_hash = four_phase._input_hash(
            changed_problem, credits, credits, config
        )

        assert original_hash != changed_hash


def test_reproducibility_across_independent_processes():
        script = """
import json
from datetime import date
from fairness_poc.__main__ import build_problem, build_scenarios
from fairness_poc.four_phase import FourPhaseConfig, run_four_phase_column_generation
problem = build_problem(build_scenarios()[0], date(2026, 11, 1), day_count=1)
config = FourPhaseConfig(time_limit_seconds=60, max_iterations_per_phase=100, gap_tolerance=1e-4)
result = run_four_phase_column_generation(problem, config)
print(json.dumps({
        "status": result["status"],
        "columns": result["column_ids"],
        "marginals": result["rational_marginals"],
        "integer_cells": result["integer_conversion"]["integer_cells"],
}, sort_keys=True))
"""
        poc_root = Path(__file__).parents[1]
        outputs = []
        for _ in range(2):
            process = subprocess.run(
                [sys.executable, "-c", script],
                cwd=poc_root,
                check=True,
                capture_output=True,
                text=True,
                timeout=90,
            )
            outputs.append(json.loads(process.stdout.splitlines()[-1]))

        assert outputs[0] == outputs[1]


def test_valid_mixture_alone_is_not_reported_as_certified_mixture():
        problem = _one_day_problem()
        vector, _ = four_phase.solve_pricing(
            problem, max_time_seconds=10, solver="HIGHS"
        )
        valid_mixture = four_phase.validate_mixture(
            problem, [(vector, Fraction(1))]
        )
        result = run_four_phase_column_generation(
            problem,
            FourPhaseConfig(
                time_limit_seconds=60,
                max_iterations_per_phase=100,
                gap_tolerance=1e-4,
            ),
            convert_after_certification=False,
        )

        assert valid_mixture["valid"]
        assert result["status"] == "NUMERICALLY_CERTIFIED"
        assert not result["rational_mixture_valid"]
        assert result["mixture"] is None
        assert result["rational_reconstruction"] is None


def test_noncanonical_coordinate_order_is_rejected():
    problem = _one_day_problem()
    reordered = replace(problem, coordinates=tuple(reversed(problem.coordinates)))

    with pytest.raises(ValueError, match="ordem canônica"):
        run_four_phase_column_generation(reordered)


def test_unmet_gap_tolerance_keeps_conversion_provisional():
    problem = _one_day_problem()
    result = run_four_phase_column_generation(
        problem,
        FourPhaseConfig(
            time_limit_seconds=30,
            pricing_time_limit_seconds=10,
            max_iterations_per_phase=30,
            gap_tolerance=1e-14,
        ),
    )

    assert result["status"] == "PROVISIONAL"
    assert not result["all_phases_certified"]
    assert result["rational_reconstruction"] is None
    assert result["integer_conversion"] is None


def test_four_phase_path_certifies_locks_reconstruction_and_conversion():
    problem = _one_day_problem()
    config = FourPhaseConfig(
        time_limit_seconds=60,
        pricing_time_limit_seconds=20,
        max_iterations_per_phase=100,
        gap_tolerance=1e-4,
    )

    result = run_four_phase_column_generation(problem, config)

    assert result["status"] == "FULLY_CERTIFIED_NUMERICALLY"
    assert result["all_phases_certified"]
    assert [phase["name"] for phase in result["phase_certificates"]] == [
        "total_accumulated",
        "functions_accumulated",
        "total_daily",
        "functions_daily",
    ]
    assert all(
        phase["certified"] and phase["independent_validation"]["valid"]
        for phase in result["phase_certificates"]
    )
    assert all(item["valid"] for item in result["rational_lock_checks"].values())
    assert all(item["valid"] for item in result["converted_lock_checks"].values())
    assert result["rational_reconstruction"]["valid"]
    assert result["integer_conversion"]["role_conservation_valid"]
    assert result["integer_conversion"]["total_identity_valid"]
    assert result["operational_scale_valid"]
    assert result["timings_seconds"]["column_generation"] > 0
    assert result["timings_seconds"]["rational_reconstruction"] >= 0
    assert result["timings_seconds"]["integer_conversion"] > 0
    assert result["timings_seconds"]["total"] == result["wall_time_seconds"]
    assert result["wall_time_seconds"] >= result["timings_seconds"]["column_generation"]
    json.dumps(result, sort_keys=True)


def test_four_phase_results_are_reproducible_for_identical_inputs():
    problem = _one_day_problem()
    config = FourPhaseConfig(
        time_limit_seconds=60,
        pricing_time_limit_seconds=20,
        max_iterations_per_phase=100,
        gap_tolerance=1e-4,
    )

    first = run_four_phase_column_generation(problem, config)
    second = run_four_phase_column_generation(problem, config)

    assert first["status"] == second["status"]
    assert first["column_ids"] == second["column_ids"]
    assert first["rational_marginals"] == second["rational_marginals"]
    assert first["integer_conversion"]["integer_cells"] == second[
        "integer_conversion"
    ]["integer_cells"]
