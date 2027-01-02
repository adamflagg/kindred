"""One answer to "did staff mark this session cancelled?": api/utils/cancelled.py."""

from types import SimpleNamespace

import pytest

from api.utils.cancelled import RUNNING_FILTER, RUNNING_SIGN_UPS_FILTER, closed_words, is_cancelled

MARK = "2026-03-05 18:30:00.000Z"


def test_a_session_is_cancelled_when_it_carries_the_date() -> None:
    assert is_cancelled(SimpleNamespace(cancelled_at=MARK))
    assert is_cancelled(SimpleNamespace(cancelled_at=f" {MARK} "))


def test_a_session_without_the_date_runs() -> None:
    for row in (
        SimpleNamespace(cancelled_at=""),
        SimpleNamespace(cancelled_at="  "),
        SimpleNamespace(cancelled_at=None),
        SimpleNamespace(),  # the read did not ask for the field
        None,
    ):
        assert not is_cancelled(row)


def test_the_filters_ask_for_an_empty_date_on_the_session() -> None:
    assert RUNNING_FILTER == "cancelled_at = ''"
    assert RUNNING_SIGN_UPS_FILTER == "session.cancelled_at = ''"


@pytest.mark.parametrize(
    ("session_type", "kind"),
    [("family", "weekend"), ("adult", "weekend"), ("family_adult", "weekend"), ("main", "session"), ("ag", "session")],
)
def test_a_cancelled_one_says_so_and_by_the_name_staff_use(session_type: str, kind: str) -> None:
    row = SimpleNamespace(cm_id=1000009, session_type=session_type, cancelled_at=MARK)
    assert closed_words(row, 2026) == f"This {kind} was cancelled, so its board can't be changed."


def test_one_that_is_not_there_is_not_called_cancelled() -> None:
    assert closed_words(None, 2026) == "This session was not found for year 2026."
    assert closed_words(None, 2026, kind="weekend") == "This weekend was not found for year 2026."
