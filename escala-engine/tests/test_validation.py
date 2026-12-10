from __future__ import annotations

import pytest

from abm_schedule_engine.validation import (
    InputValidationError,
    load_request,
)


def test_driver_eligibility_requires_auxiliary_eligibility(request_payload):
    request_payload["members"][0]["can_auxiliary"] = False

    with pytest.raises(InputValidationError, match="também deve poder ser Auxiliar"):
        load_request(request_payload)


def test_baseline_requires_every_member(request_payload):
    del request_payload["fairness_baseline"]["member-08"]

    with pytest.raises(InputValidationError, match="exatamente uma entrada"):
        load_request(request_payload)


def test_history_cannot_precede_member_entry(request_payload):
    request_payload["members"][0]["entry_date"] = "2026-10-05"
    request_payload["historical_services"] = [
        {
            "credit": {
                "date": "2026-10-04",
                "member_id": "member-01",
                "role": "auxiliary",
            },
            "actual": {
                "date": "2026-10-04",
                "member_id": "member-01",
                "role": "auxiliary",
            },
        }
    ]

    with pytest.raises(InputValidationError, match="antecede sua entrada"):
        load_request(request_payload)


def test_rejects_unknown_top_level_fields(request_payload):
    request_payload["unexpected"] = True

    with pytest.raises(InputValidationError, match="campos não permitidos"):
        load_request(request_payload)


def test_rejects_unknown_member_fields(request_payload):
    request_payload["members"][0]["unexpected"] = True

    with pytest.raises(InputValidationError, match="campos não permitidos"):
        load_request(request_payload)


def test_rejects_duplicate_historical_credit_slot(request_payload):
    credit = {
        "date": "2026-09-20",
        "role": "auxiliary",
        "member_id": "member-01",
    }
    request_payload["historical_services"] = [
        {
            "credit": credit,
            "actual": {
                "date": "2026-09-20",
                "role": "auxiliary",
                "member_id": "member-01",
            },
        },
        {
            "credit": {**credit, "member_id": "member-02"},
            "actual": {
                "date": "2026-09-20",
                "role": "auxiliary",
                "member_id": "member-02",
            },
        },
    ]

    with pytest.raises(InputValidationError, match="créditos contém"):
        load_request(request_payload)


def test_rejects_historical_member_with_two_actual_roles_same_day(request_payload):
    request_payload["historical_services"] = [
        {
            "credit": {
                "date": "2026-09-20",
                "role": "auxiliary",
                "member_id": "member-01",
            },
            "actual": {
                "date": "2026-09-20",
                "role": "auxiliary",
                "member_id": "member-02",
            },
        },
        {
            "credit": {
                "date": "2026-09-20",
                "role": "driver",
                "member_id": "member-03",
            },
            "actual": {
                "date": "2026-09-20",
                "role": "driver",
                "member_id": "member-02",
            },
        },
    ]

    with pytest.raises(InputValidationError, match="execuções atribui"):
        load_request(request_payload)


def test_baseline_total_must_equal_sum_of_function_expectations(request_payload):
    request_payload["fairness_baseline"]["member-01"]["expected_total"] = {
        "numerator": 1,
        "denominator": 1,
    }

    with pytest.raises(InputValidationError, match="soma exata"):
        load_request(request_payload)


def test_daily_marginals_must_conserve_each_role_per_date(request_payload):
    request_payload["expectations"]["daily_marginals"][0]["auxiliary_units"] += 1

    with pytest.raises(InputValidationError, match="devem somar"):
        load_request(request_payload)


def test_daily_marginal_total_cannot_assign_both_roles_to_one_member(
    request_payload,
):
    marginal = request_payload["expectations"]["daily_marginals"][0]
    marginal["auxiliary_units"] = request_payload["expectations"]["scale"]
    marginal["driver_units"] = 1

    with pytest.raises(InputValidationError, match="não pode exceder"):
        load_request(request_payload)


def test_daily_marginals_require_one_entry_for_each_member_and_date(
    request_payload,
):
    request_payload["expectations"]["daily_marginals"].pop()

    with pytest.raises(InputValidationError, match="faltam 1 linha"):
        load_request(request_payload)


def test_daily_marginal_must_be_zero_for_member_before_entry(request_payload):
    request_payload["members"][0]["entry_date"] = "2026-10-05"

    with pytest.raises(InputValidationError, match="deve ser zero"):
        load_request(request_payload)


def test_expectation_scale_must_fit_safe_integer_range(request_payload):
    request_payload["expectations"]["scale"] = 2**62

    with pytest.raises(InputValidationError, match="limite seguro"):
        load_request(request_payload)
