from __future__ import annotations

import copy
from datetime import date, timedelta

import pytest

from abm_schedule_engine.validation import load_request


def _refresh_expectations(payload, scale=1_000_000):
    start = date.fromisoformat(payload["period"]["start_date"])
    end = date.fromisoformat(payload["period"]["end_date"])
    days = [
        start + timedelta(days=offset)
        for offset in range((end - start).days + 1)
    ]
    members = {member["id"]: member for member in payload["members"]}
    unavailabilities = payload["unavailabilities"]
    actual_dates = {member_id: [] for member_id in members}
    for service in payload["historical_services"]:
        actual_dates[service["actual"]["member_id"]].append(
            date.fromisoformat(service["actual"]["date"])
        )

    daily = []
    for service_date in days:
        eligible = {"auxiliary": [], "driver": []}
        for member_id, member in members.items():
            unavailable = any(
                item["member_id"] == member_id
                and date.fromisoformat(item["start_date"])
                <= service_date
                <= date.fromisoformat(item["end_date"])
                for item in unavailabilities
            )
            rested = all(
                abs((service_date - actual_date).days) >= 4
                for actual_date in actual_dates[member_id]
            )
            if not member["active"] or unavailable or not rested:
                continue
            if (
                member["can_auxiliary"]
                and date.fromisoformat(member["entry_date"]) <= service_date
            ):
                eligible["auxiliary"].append(member_id)
            if (
                member["can_driver"]
                and date.fromisoformat(member["entry_date"]) <= service_date
            ):
                eligible["driver"].append(member_id)

        units = {
            member_id: {"auxiliary_units": 0, "driver_units": 0}
            for member_id in members
        }
        for role, field in (
            ("auxiliary", "auxiliary_units"),
            ("driver", "driver_units"),
        ):
            candidates = sorted(eligible[role])
            if not candidates:
                continue
            share, remainder = divmod(scale, len(candidates))
            for index, member_id in enumerate(candidates):
                units[member_id][field] = share + int(index < remainder)

        if any(
            value["auxiliary_units"] + value["driver_units"] > scale
            for value in units.values()
        ):
            auxiliary_candidates = sorted(eligible["auxiliary"])
            driver_candidates = sorted(eligible["driver"])
            if auxiliary_candidates and driver_candidates:
                distinct_pair = next(
                    (
                        (auxiliary_id, driver_id)
                        for auxiliary_id in auxiliary_candidates
                        for driver_id in driver_candidates
                        if auxiliary_id != driver_id
                    ),
                    None,
                )
                if distinct_pair is None:
                    raise ValueError(
                        "Não há marginais diárias coerentes com uma pessoa por data."
                    )
                units = {
                    member_id: {"auxiliary_units": 0, "driver_units": 0}
                    for member_id in members
                }
                units[distinct_pair[0]]["auxiliary_units"] = scale
                units[distinct_pair[1]]["driver_units"] = scale

        daily.extend(
            {
                "date": service_date.isoformat(),
                "member_id": member_id,
                **units[member_id],
            }
            for member_id in sorted(members)
        )
    payload["expectations"] = {
        "scale": scale,
        "daily_marginals": daily,
    }


@pytest.fixture
def request_payload():
    members = []
    for index in range(1, 9):
        can_driver = index <= 6
        members.append(
            {
                "id": f"member-{index:02}",
                "name": f"MILITAR FICTÍCIO {index:02}",
                "active": True,
                "can_auxiliary": True,
                "can_driver": can_driver,
                "entry_date": "2026-01-01",
            }
        )
    baseline = {
        member["id"]: {
            "expected_total": {"numerator": 0, "denominator": 1},
            "expected_auxiliary": {"numerator": 0, "denominator": 1},
            "expected_driver": {"numerator": 0, "denominator": 1},
        }
        for member in members
    }
    payload = {
        "schema_version": 2,
        "period": {"start_date": "2026-10-01", "end_date": "2026-10-10"},
        "members": members,
        "unavailabilities": [],
        "fairness_baseline": baseline,
        "historical_services": [],
    }
    _refresh_expectations(payload)
    return payload


@pytest.fixture
def refresh_expectations():
    return _refresh_expectations


@pytest.fixture
def generation_request(request_payload):
    return load_request(copy.deepcopy(request_payload))
