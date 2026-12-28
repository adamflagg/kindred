"""Check Bunking quotes what the family wrote about the friend they most wanted, from the stored request to the answer.

The column is `original_text`. The route read `raw_text`, which no row has, so staff saw an empty pair of quotation
marks (release check, 2026-12-23).

Fictional session, cabins and campers, built in-test.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.validation import validate_bunking
from api.schemas import ValidateBunkingRequest

YEAR = 2026
SESSION = 9100002
CAMPERS = {5001: ("Tariq", "Castellanos", 20001), 5002: ("Jasper", "Delacroix", 20002)}


def _rows(words: str) -> dict[str, list[Any]]:
    """Two campers in two cabins; the first asked for the second above all."""
    session = SimpleNamespace(id="s1", cm_id=SESSION, name="Session A", session_type="main", year=YEAR)
    cabins = {cm: SimpleNamespace(id=f"b{cm}", cm_id=cm, name=f"B-{cm - 20000}", gender="M") for cm in (20001, 20002)}
    return {
        "bunks": list(cabins.values()),
        "bunk_plans": [
            SimpleNamespace(id=f"p{cm}", expand={"bunk": cabin, "session": session}) for cm, cabin in cabins.items()
        ],
        "attendees": [
            SimpleNamespace(id=f"at{cm}", person_id=cm, expand={"session": session, "person": None}) for cm in CAMPERS
        ],
        "persons": [
            SimpleNamespace(
                id=f"pe{cm}", cm_id=cm, first_name=first, last_name=last, grade=6, gender="M", birthdate="2014-05-03"
            )
            for cm, (first, last, _) in CAMPERS.items()
        ],
        "bunk_assignments": [
            SimpleNamespace(
                id=f"as{cm}",
                year=YEAR,
                is_manual=False,
                expand={"person": SimpleNamespace(cm_id=cm), "session": session, "bunk": cabins[cabin]},
            )
            for cm, (_, _, cabin) in CAMPERS.items()
        ],
        "camp_sessions": [session],
        "bunk_requests": [
            SimpleNamespace(
                id="r1",
                requester_id=5001,
                requestee_id=5002,
                request_type="bunk_with",
                status="resolved",
                session_id=SESSION,
                year=YEAR,
                source_field="bunk_request_form",
                priority_keyword_detected=True,
                original_text=words,
            )
        ],
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("words", ["Jasper is the most important one", ""])
async def test_the_familys_words_reach_the_answer(words: str) -> None:
    rows = _rows(words)
    pb = SimpleNamespace(
        collection=lambda name: SimpleNamespace(
            get_full_list=lambda batch=None, query_params=None: list(rows.get(name, []))
        )
    )
    ctx = SimpleNamespace(
        session_pb_id="s1",
        session_cm_id=SESSION,
        session_name="Session A",
        session_type="main",
        year=YEAR,
        related_session_ids=[SESSION],
        session_pb_id_filter='session = "s1"',
        session_id_filter=f"session_id = {SESSION}",
    )
    with (
        patch("api.routers.validation.pb", pb),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=ctx)),
        patch("api.routers.validation.fetch_session_data_v2", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.load_session_lineages", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.fetch_prior_year_bunking", AsyncMock(return_value=[])),
    ):
        result = await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=YEAR), user=MagicMock())

    unmet = result["statistics"]["priority_unsuccessfuls"]
    assert [(u["requester_name"], u["target_name"], u["raw_text"]) for u in unmet] == [
        ("Tariq Castellanos", "Jasper Delacroix", words)
    ]
