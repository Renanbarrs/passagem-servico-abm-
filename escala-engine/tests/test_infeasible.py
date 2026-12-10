from __future__ import annotations

from abm_schedule_engine import generate_schedule, load_request


def test_reports_infeasible_when_rest_prevents_filling_all_daily_roles(
    request_payload, refresh_expectations
):
    request_payload["period"]["end_date"] = "2026-10-05"
    request_payload["members"] = request_payload["members"][:2]
    request_payload["fairness_baseline"] = {
        member_id: {
            "expected_total": {"numerator": 0, "denominator": 1},
            "expected_auxiliary": {"numerator": 0, "denominator": 1},
            "expected_driver": {"numerator": 0, "denominator": 1},
        }
        for member_id in ("member-01", "member-02")
    }
    refresh_expectations(request_payload)

    result = generate_schedule(load_request(request_payload))

    assert result.status == "INFEASIBLE"
    assert result.assignments == ()
    assert result.objective is None
    assert any("provou" in message for message in result.diagnostics)


def test_reports_missing_role_eligibility(request_payload, refresh_expectations):
    for member in request_payload["members"]:
        member["can_driver"] = False
    refresh_expectations(request_payload)
    result = generate_schedule(load_request(request_payload))

    assert result.status == "INFEASIBLE"
    assert result.assignments == ()
    assert any("Não há militar elegível para driver" in item for item in result.diagnostics)


def test_reports_model_invalid_for_unsafe_objective_bounds(request_payload):
    request_payload["fairness_baseline"]["member-01"]["expected_total"] = {
        "numerator": 3 * 10**30,
        "denominator": 1,
    }
    request_payload["fairness_baseline"]["member-01"]["expected_auxiliary"] = {
        "numerator": 10**30,
        "denominator": 1,
    }
    request_payload["fairness_baseline"]["member-01"]["expected_driver"] = {
        "numerator": 2 * 10**30,
        "denominator": 1,
    }

    result = generate_schedule(load_request(request_payload))

    assert result.status == "MODEL_INVALID"
    assert result.assignments == ()
    assert result.objective is None
    assert any("limite superior" in item for item in result.diagnostics)
