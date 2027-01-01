"""One answer to "did staff mark this session cancelled?": api/utils/cancelled.py."""

from types import SimpleNamespace

from api.utils.cancelled import RUNNING_FILTER, RUNNING_SIGN_UPS_FILTER, is_cancelled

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
