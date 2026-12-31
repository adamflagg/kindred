"""kindred#2759: the Jotform admin's PocketBase reads and writes."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.constants.paging import PB_PAGE_SIZE
from api.services.jotform_repository import JotformRepository


def _pb(rows: list[Any] | None = None) -> MagicMock:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = rows or []
    return pb


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "read",
    [
        pytest.param(lambda r: r.fetch_jotform_sessions(2026), id="fetch_jotform_sessions"),
        pytest.param(lambda r: r.fetch_forms(2026), id="fetch_forms"),
        pytest.param(lambda r: r.fetch_submissions(2026), id="fetch_submissions"),
        pytest.param(lambda r: r.fetch_answers(2026), id="fetch_answers"),
        pytest.param(lambda r: r.fetch_enrolled_guests(2026), id="fetch_enrolled_guests"),
        pytest.param(lambda r: r.fetch_submission("6600000000000000001"), id="fetch_submission"),
    ],
)
async def test_every_paged_read_pins_the_batch_and_a_unique_sort_tiebreak(
    read: Callable[[JotformRepository], Awaitable[Any]],
) -> None:
    # LIMIT/OFFSET paging without a total order can skip or repeat a row.
    pb = _pb()
    await read(JotformRepository(pb))
    kwargs = pb.collection.return_value.get_full_list.call_args.kwargs
    assert kwargs["batch"] == PB_PAGE_SIZE
    assert kwargs["query_params"]["sort"].split(",")[-1] == "id"


@pytest.mark.asyncio
async def test_enrolled_guests_are_active_adult_attendees_of_the_year() -> None:
    pb = _pb()
    await JotformRepository(pb).fetch_enrolled_guests(2026)
    params = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]
    assert "year = 2026" in params["filter"]
    assert "status_id = 2" in params["filter"]
    assert "session.session_type = 'adult'" in params["filter"]
    assert params["expand"] == "person,session"


def _type_clauses(filter_: str) -> set[str]:
    """The `session_type` values a filter admits, read off its `= '<type>'` clauses."""
    import re

    return set(re.findall(r"session_type = '([a-z_]+)'", filter_))


@pytest.mark.asyncio
async def test_jotform_sessions_are_the_adult_weekends_and_the_adult_reg_sessions() -> None:
    # kindred#3213 re-ruling (2026-10-14): Adult Reg sessions take Jotform
    # intake too. A regular Family Camp weekend does not.
    pb = _pb()
    await JotformRepository(pb).fetch_jotform_sessions(2027)
    params = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]
    assert params["filter"].startswith("year = 2027 && (")
    assert _type_clauses(params["filter"]) == {"adult", "family_adult"}
    assert params["sort"].startswith("start_date,")


@pytest.mark.asyncio
async def test_enrolled_guests_include_adult_reg_guests_but_not_family_camp() -> None:
    # A filing on an Adult Reg form is matched, suggested and staff-linked
    # against that session's enrolled guests, as an adult weekend's is.
    pb = _pb()
    await JotformRepository(pb).fetch_enrolled_guests(2027)
    params = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]
    assert _type_clauses(params["filter"]) == {"adult", "family_adult"}


@pytest.mark.asyncio
async def test_a_submission_id_is_escaped_into_its_filter() -> None:
    pb = _pb()
    await JotformRepository(pb).fetch_submission("66' || id != '")
    params = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]
    assert params["filter"] == "submission_id = '66\\' || id != \\''"


@pytest.mark.asyncio
async def test_upsert_updates_the_existing_row_or_creates_one() -> None:
    expected = {
        "year": 2026,
        "session_cm_id": 1000002,
        "form_id": "261700000000001",
        "field_map": {"first_name": "3"},
        "field_map_meta": {"first_name": {"question_id": "3", "text": "First Name", "source": "staff"}},
        "enabled": True,
    }
    for pb, method in ((_pb([SimpleNamespace(id="form_ww")]), "update"), (_pb(), "create")):
        await JotformRepository(pb).upsert_form(
            year=2026,
            session_cm_id=1000002,
            form_id="261700000000001",
            field_map={"first_name": "3"},
            field_map_meta={"first_name": {"question_id": "3", "text": "First Name", "source": "staff"}},
            enabled=True,
        )
        collection = pb.collection.return_value
        if method == "update":
            collection.update.assert_called_once_with("form_ww", expected)
            collection.create.assert_not_called()
        else:
            collection.create.assert_called_once_with(expected)
            collection.update.assert_not_called()


@pytest.mark.asyncio
async def test_upsert_can_clear_the_old_forms_definition() -> None:
    # kindred#2828: repointed at another form, the old questions and title go.
    pb = _pb([SimpleNamespace(id="form_ww")])
    await JotformRepository(pb).upsert_form(
        year=2026,
        session_cm_id=1000002,
        form_id="261700000000002",
        field_map={},
        field_map_meta={},
        enabled=True,
        clear_definition=True,
    )
    body = pb.collection.return_value.update.call_args.args[1]
    assert (body["questions"], body["form_title"], body["field_map"], body["field_map_meta"]) == (None, "", {}, {})


@pytest.mark.asyncio
async def test_a_weekends_scenarios_are_scoped_to_its_year_and_session() -> None:
    # The Requests tab validates `?scenario=` against these and names them.
    pb = _pb()
    await JotformRepository(pb).fetch_weekend_scenarios(2026, 1000002)
    pb.collection.assert_called_with("saved_scenarios")
    kwargs = pb.collection.return_value.get_full_list.call_args.kwargs
    assert kwargs["query_params"]["filter"] == "year = 2026 && session.cm_id = 1000002"
    assert kwargs["query_params"]["sort"].split(",")[-1] == "id"
    assert kwargs["batch"] == PB_PAGE_SIZE


# kindred#2839 follow-up: the Requests tab and every staff action are one
# weekend's, so they ask PocketBase for that weekend's rows alone. The year's
# answers were ~90% of the queue's read time on the dev database.
_WEEKEND = 1000002


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("read", "clause"),
    [
        pytest.param(
            lambda r, s: r.fetch_submissions(2026, session_cm_id=s), "session_cm_id = 1000002", id="submissions"
        ),
        pytest.param(
            lambda r, s: r.fetch_answers(2026, session_cm_id=s), "submission.session_cm_id = 1000002", id="answers"
        ),
        pytest.param(
            lambda r, s: r.fetch_enrolled_guests(2026, session_cm_id=s), "session.cm_id = 1000002", id="guests"
        ),
        pytest.param(lambda r, s: r.fetch_live_write_ins(2026, session_cm_id=s), "session_cm_id = 1000002", id="live"),
        pytest.param(
            lambda r, s: r.fetch_draft_write_ins(2026, session_cm_id=s), "session_cm_id = 1000002", id="drafts"
        ),
    ],
)
async def test_a_weekends_read_is_narrowed_to_that_weekend_and_keeps_the_year(
    read: Callable[[JotformRepository, int | None], Awaitable[Any]], clause: str
) -> None:
    pb = _pb()
    await read(JotformRepository(pb), _WEEKEND)
    scoped = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]["filter"]
    assert clause in scoped
    assert "2026" in scoped

    pb = _pb()
    await read(JotformRepository(pb), None)
    year_wide = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]["filter"]
    assert "1000002" not in year_wide
    assert scoped.startswith(year_wide)
