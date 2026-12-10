from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from fractions import Fraction
import math
from typing import Sequence


class WeightReconstructionError(ValueError):
    pass


@dataclass(frozen=True)
class RationalWeightReconstruction:
    column_ids: tuple[str, ...]
    original_weights: tuple[Decimal, ...]
    normalized_weights: tuple[Decimal, ...]
    integer_weights: tuple[int, ...]
    exact_weights: tuple[Fraction, ...]
    original_marginals: tuple[Decimal, ...]
    normalized_marginals: tuple[Decimal, ...]
    reconstructed_marginals: tuple[Fraction, ...]
    original_sum: Decimal
    original_sum_exact: Fraction
    normalization_applied: bool
    weight_errors: tuple[Decimal, ...]
    normalized_weight_errors: tuple[Decimal, ...]
    marginal_errors: tuple[Decimal, ...]
    normalized_marginal_errors: tuple[Decimal, ...]
    max_weight_error: Decimal
    max_normalized_weight_error: Decimal
    max_marginal_error: Decimal
    max_normalized_marginal_error: Decimal
    denominator: int
    sum_tolerance: Decimal
    max_weight_error_limit: Decimal
    max_marginal_error_limit: Decimal


def reconstruct_rational_weights(
    weights: Sequence[float | Decimal],
    column_ids: Sequence[str],
    columns: Sequence[Sequence[int | float | Decimal | Fraction]],
    *,
    denominator: int = 10**12,
    sum_tolerance: float | Decimal = Decimal("1e-8"),
    max_weight_error: float | Decimal = Decimal("1e-8"),
    max_marginal_error: float | Decimal = Decimal("1e-8"),
) -> RationalWeightReconstruction:
    """Project numerical mixture weights onto a rational simplex explicitly.

    Columns are supplied as a sequence of marginal-coordinate vectors. Output
    weights retain the caller's column order; all tie-breaking uses stable IDs.
    """
    if isinstance(denominator, bool) or not isinstance(denominator, int) or denominator <= 0:
        raise WeightReconstructionError("O denominador deve ser inteiro positivo.")
    if not (len(weights) == len(column_ids) == len(columns)) or not weights:
        raise WeightReconstructionError(
            "Pesos, IDs e colunas devem ter o mesmo tamanho não vazio."
        )
    if len(set(column_ids)) != len(column_ids):
        raise WeightReconstructionError("Os IDs das colunas devem ser únicos.")
    if any(not isinstance(item, str) or not item for item in column_ids):
        raise WeightReconstructionError("Cada coluna precisa de um ID estável não vazio.")

    tolerance = _decimal(sum_tolerance, "sum_tolerance")
    weight_error_limit = _decimal(max_weight_error, "max_weight_error")
    marginal_error_limit = _decimal(max_marginal_error, "max_marginal_error")
    if min(tolerance, weight_error_limit, marginal_error_limit) < 0:
        raise WeightReconstructionError("As tolerâncias não podem ser negativas.")

    original = tuple(_decimal(value, f"weights[{index}]") for index, value in enumerate(weights))
    original_exact = tuple(Fraction(value) for value in original)
    if any(value < 0 for value in original_exact):
        raise WeightReconstructionError("Pesos negativos não são permitidos.")
    original_sum_exact = sum(original_exact, Fraction())
    original_sum = _fraction_decimal(original_sum_exact)
    if original_sum_exact <= 0:
        raise WeightReconstructionError("A soma dos pesos deve ser positiva.")
    if abs(original_sum_exact - 1) > Fraction(tolerance):
        raise WeightReconstructionError(
            f"A soma dos pesos ({original_sum}) excede a tolerância "
            f"({tolerance}) em relação a 1."
        )

    if any(len(column) != len(columns[0]) for column in columns):
        raise WeightReconstructionError("Todas as colunas devem ter a mesma dimensão.")
    exact_columns = tuple(
        tuple(_fraction(value, f"columns[{column_index}]") for value in column)
        for column_index, column in enumerate(columns)
    )
    if any(value < 0 for column in exact_columns for value in column):
        raise WeightReconstructionError("Coeficientes de coluna negativos não são permitidos.")

    normalized_exact = tuple(value / original_sum_exact for value in original_exact)
    normalized = tuple(_fraction_decimal(value) for value in normalized_exact)
    scaled = tuple(value * denominator for value in normalized_exact)
    integer_weights = [value.numerator // value.denominator for value in scaled]
    remainder_units = denominator - sum(integer_weights)
    order = sorted(
        range(len(weights)),
        key=lambda index: (
            -(scaled[index] - integer_weights[index]),
            column_ids[index],
        ),
    )
    if remainder_units < 0 or remainder_units > len(weights):
        raise WeightReconstructionError(
            "A projeção por maiores restos não conseguiu distribuir o denominador."
        )
    for index in order[:remainder_units]:
        integer_weights[index] += 1

    exact = tuple(Fraction(value, denominator) for value in integer_weights)
    if any(value < 0 for value in exact) or sum(exact, Fraction()) != 1:
        raise WeightReconstructionError(
            "Falha interna: os pesos racionais não formam uma mistura válida."
        )

    reconstructed_marginals = _fraction_marginals(exact, exact_columns)
    original_marginals_exact = _fraction_marginals(original_exact, exact_columns)
    normalized_marginals_exact = _fraction_marginals(
        normalized_exact, exact_columns
    )
    original_marginals = tuple(
        _fraction_decimal(value) for value in original_marginals_exact
    )
    normalized_marginals = tuple(
        _fraction_decimal(value) for value in normalized_marginals_exact
    )
    weight_errors = tuple(
        abs(exact[index] - original_exact[index]) for index in range(len(exact))
    )
    normalized_weight_errors = tuple(
        abs(exact[index] - normalized_exact[index]) for index in range(len(exact))
    )
    marginal_errors = tuple(
        abs(reconstructed_marginals[index] - original_marginals_exact[index])
        for index in range(len(reconstructed_marginals))
    )
    normalized_marginal_errors = tuple(
        abs(reconstructed_marginals[index] - normalized_marginals_exact[index])
        for index in range(len(reconstructed_marginals))
    )
    max_weight_error_exact = max(weight_errors, default=Fraction())
    max_normalized_weight_error_exact = max(
        normalized_weight_errors, default=Fraction()
    )
    max_marginal_error_exact = max(marginal_errors, default=Fraction())
    max_normalized_marginal_error_exact = max(
        normalized_marginal_errors, default=Fraction()
    )
    max_weight_error_value = _fraction_decimal(max_weight_error_exact)
    max_normalized_weight_error_value = _fraction_decimal(
        max_normalized_weight_error_exact
    )
    max_marginal_error_value = _fraction_decimal(max_marginal_error_exact)
    max_normalized_marginal_error_value = _fraction_decimal(
        max_normalized_marginal_error_exact
    )
    if max_weight_error_exact > Fraction(weight_error_limit):
        raise WeightReconstructionError(
            f"Erro máximo de peso ({max_weight_error_value}) excede "
            f"o limite ({weight_error_limit})."
        )
    if max_marginal_error_exact > Fraction(marginal_error_limit):
        raise WeightReconstructionError(
            f"Erro máximo de marginal ({max_marginal_error_value}) excede "
            f"o limite ({marginal_error_limit})."
        )

    return RationalWeightReconstruction(
        column_ids=tuple(column_ids),
        original_weights=original,
        normalized_weights=normalized,
        integer_weights=tuple(integer_weights),
        exact_weights=exact,
        original_marginals=original_marginals,
        normalized_marginals=normalized_marginals,
        reconstructed_marginals=reconstructed_marginals,
        original_sum=original_sum,
        original_sum_exact=original_sum_exact,
        normalization_applied=original_sum_exact != 1,
        weight_errors=tuple(_fraction_decimal(value) for value in weight_errors),
        normalized_weight_errors=tuple(
            _fraction_decimal(value) for value in normalized_weight_errors
        ),
        marginal_errors=tuple(_fraction_decimal(value) for value in marginal_errors),
        normalized_marginal_errors=tuple(
            _fraction_decimal(value) for value in normalized_marginal_errors
        ),
        max_weight_error=max_weight_error_value,
        max_normalized_weight_error=max_normalized_weight_error_value,
        max_marginal_error=max_marginal_error_value,
        max_normalized_marginal_error=max_normalized_marginal_error_value,
        denominator=denominator,
        sum_tolerance=tolerance,
        max_weight_error_limit=weight_error_limit,
        max_marginal_error_limit=marginal_error_limit,
    )


def validate_rational_reconstruction(
    result: RationalWeightReconstruction,
    columns: Sequence[Sequence[int | float | Decimal | Fraction]],
) -> tuple[str, ...]:
    """Independently recompute the rational mixture and return violations."""
    violations: list[str] = []
    if result.denominator <= 0:
        return ("Denominador registrado não é positivo.",)
    if len(columns) != len(result.exact_weights):
        return ("Quantidade de colunas diverge dos pesos reconstruídos.",)
    if any(weight < 0 for weight in result.exact_weights):
        violations.append("Há peso racional negativo.")
    if sum(result.exact_weights, Fraction()) != 1:
        violations.append("A soma racional dos pesos não é exatamente 1.")
    try:
        if any(len(column) != len(columns[0]) for column in columns):
            return ("Dimensões das colunas divergem.",)
        exact_columns = tuple(
            tuple(_fraction(value, "column") for value in column)
            for column in columns
        )
        recomputed = _fraction_marginals(result.exact_weights, exact_columns)
    except (WeightReconstructionError, ValueError) as error:
        return (f"Não foi possível recalcular as marginais: {error}",)
    if recomputed != result.reconstructed_marginals:
        violations.append("As marginais armazenadas não correspondem às colunas e pesos.")
    if sum(result.integer_weights) != result.denominator:
        violations.append("Os numeradores inteiros não somam o denominador.")
    if tuple(Fraction(value, result.denominator) for value in result.integer_weights) != (
        result.exact_weights
    ):
        violations.append("Os pesos racionais não correspondem aos numeradores registrados.")
    if len(set(result.column_ids)) != len(result.column_ids):
        violations.append("Os IDs estáveis das colunas não são únicos.")
    if len(result.original_weights) != len(result.exact_weights):
        violations.append("Quantidade de pesos originais inconsistente.")
    if len(result.original_marginals) != len(recomputed):
        violations.append("Dimensão das marginais originais inconsistente.")
    else:
        original_exact = tuple(Fraction(value) for value in result.original_weights)
        original_sum = sum(original_exact, Fraction())
        if original_sum != result.original_sum_exact:
            violations.append("Soma racional original dos pesos registrada incorretamente.")
        if abs(original_sum - 1) > Fraction(result.sum_tolerance):
            violations.append("A soma original excede a tolerância registrada.")
        if result.normalization_applied != (original_sum != 1):
            violations.append("Registro de projeção/normalização inconsistente.")
        normalized_exact = tuple(value / original_sum for value in original_exact)
        original_recomputed = _fraction_marginals(original_exact, exact_columns)
        if tuple(_fraction_decimal(value) for value in original_recomputed) != (
            result.original_marginals
        ):
            violations.append("Marginais originais não correspondem aos pesos de entrada.")
        normalized_recomputed = _fraction_marginals(normalized_exact, exact_columns)
        if tuple(_fraction_decimal(value) for value in normalized_recomputed) != (
            result.normalized_marginals
        ):
            violations.append("Marginais projetadas não correspondem aos pesos normalizados.")
        if tuple(_fraction_decimal(value) for value in normalized_exact) != (
            result.normalized_weights
        ):
            violations.append("Pesos normalizados registrados incorretamente.")
        if _fraction_decimal(original_sum) != result.original_sum:
            violations.append("Soma original dos pesos registrada incorretamente.")
        weight_error = max(
            (
                abs(result.exact_weights[index] - original_exact[index])
                for index in range(len(original_exact))
            ),
            default=Fraction(),
        )
        marginal_error = max(
            (
                abs(recomputed[index] - original_recomputed[index])
                for index in range(len(recomputed))
            ),
            default=Fraction(),
        )
        recomputed_weight_errors = tuple(
            _fraction_decimal(abs(result.exact_weights[index] - original_exact[index]))
            for index in range(len(original_exact))
        )
        recomputed_marginal_errors = tuple(
            _fraction_decimal(abs(recomputed[index] - original_recomputed[index]))
            for index in range(len(recomputed))
        )
        if recomputed_weight_errors != result.weight_errors:
            violations.append("Erros individuais de peso registrados incorretamente.")
        if recomputed_marginal_errors != result.marginal_errors:
            violations.append("Erros individuais de marginal registrados incorretamente.")
        if _fraction_decimal(weight_error) != result.max_weight_error:
            violations.append("Erro máximo de peso registrado incorretamente.")
        if _fraction_decimal(marginal_error) != result.max_marginal_error:
            violations.append("Erro máximo de marginal registrado incorretamente.")
        normalized_weight_error = max(
            (
                abs(result.exact_weights[index] - normalized_exact[index])
                for index in range(len(original_exact))
            ),
            default=Fraction(),
        )
        normalized_marginal_error = max(
            (
                abs(recomputed[index] - normalized_recomputed[index])
                for index in range(len(recomputed))
            ),
            default=Fraction(),
        )
        recomputed_normalized_weight_errors = tuple(
            _fraction_decimal(
                abs(result.exact_weights[index] - normalized_exact[index])
            )
            for index in range(len(normalized_exact))
        )
        recomputed_normalized_marginal_errors = tuple(
            _fraction_decimal(
                abs(recomputed[index] - normalized_recomputed[index])
            )
            for index in range(len(recomputed))
        )
        if recomputed_normalized_weight_errors != result.normalized_weight_errors:
            violations.append("Erros projetados de peso registrados incorretamente.")
        if recomputed_normalized_marginal_errors != (
            result.normalized_marginal_errors
        ):
            violations.append("Erros projetados de marginal registrados incorretamente.")
        if _fraction_decimal(normalized_weight_error) != (
            result.max_normalized_weight_error
        ):
            violations.append("Erro de peso projetado registrado incorretamente.")
        if _fraction_decimal(normalized_marginal_error) != (
            result.max_normalized_marginal_error
        ):
            violations.append("Erro de marginal projetada registrado incorretamente.")
        if weight_error > Fraction(result.max_weight_error_limit):
            violations.append("Erro de peso excede o limite registrado.")
        if marginal_error > Fraction(result.max_marginal_error_limit):
            violations.append("Erro de marginal excede o limite registrado.")
    return tuple(violations)


def _decimal(value: float | Decimal, label: str) -> Decimal:
    if isinstance(value, bool):
        raise WeightReconstructionError(f"{label} deve ser um número finito.")
    try:
        result = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, ValueError) as error:
        raise WeightReconstructionError(f"{label} deve ser um número finito.") from error
    if not result.is_finite():
        raise WeightReconstructionError(f"{label} deve ser um número finito.")
    if isinstance(value, float) and not math.isfinite(value):
        raise WeightReconstructionError(f"{label} deve ser um número finito.")
    return result


def _fraction(value: int | float | Decimal | Fraction, label: str) -> Fraction:
    if isinstance(value, bool):
        raise WeightReconstructionError(f"{label} contém um coeficiente inválido.")
    if isinstance(value, Fraction):
        return value
    decimal_value = _decimal(value, label)
    return Fraction(decimal_value)


def _fraction_marginals(
    weights: Sequence[Fraction],
    columns: Sequence[Sequence[Fraction]],
) -> tuple[Fraction, ...]:
    if not columns:
        return ()
    width = len(columns[0])
    return tuple(
        sum(
            (
                weights[column_index] * columns[column_index][coordinate]
                for column_index in range(len(columns))
            ),
            Fraction(),
        )
        for coordinate in range(width)
    )


def _fraction_decimal(value: Fraction) -> Decimal:
    return Decimal(value.numerator) / Decimal(value.denominator)
