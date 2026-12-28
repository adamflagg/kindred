"""A camper in two sessions asks for a friend who is in one of them: the request counts in the session they share.

A request belongs to one session, and the solver reads only the session it is solving. Every answer used to be saved
under the camper's first session, so a friend who comes only to the second read "different sessions" (owner,
2026-12-23: count it there).

The runs are the real ones over an in-memory PocketBase. Only the AI's reading of the answer is made up.
"""

from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, ParseRequest, ParseResult, RequestType
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService

from .test_changed_answers import (
    MODULE,
    TARIQ_CASTELLANOS,
    YEAR,
    _nightly,
    _no_ai,  # noqa: F401 — autouse here too
    _Store,
)

FIRST, SECOND, THIRD = 1000002, 1000003, 1000004
QUIANA_VOSS = 1003
BEFORE_CAMP, LONG_AGO = "2099-07-17 00:00:00.000Z", "2020-07-17 00:00:00.000Z"
FORM = "bunk_request_form"


class _Camp(_Store):
    """Pilar goes to two sessions, FIRST and SECOND. Her friends go where the test says."""

    def __init__(self, *, second_ends: str = BEFORE_CAMP) -> None:
        super().__init__()
        ends = {FIRST: BEFORE_CAMP, SECOND: second_ends, THIRD: BEFORE_CAMP}
        self.sessions = {
            cm_id: SimpleNamespace(
                id=f"s{cm_id}", cm_id=cm_id, session_type="main", year=YEAR, name=f"Session {cm_id}", end_date=end
            )
            for cm_id, end in ends.items()
        }
        self.tables["camp_sessions"] = {s.id: vars(s) for s in self.sessions.values()}
        self.tables["attendees"] = {}
        self.tables["persons"] = {}
        self.enroll(self.pilar, FIRST, SECOND)

    def enroll(self, person: Any, *sessions: int, status_id: int = 2) -> None:
        self.tables["persons"][person.id] = vars(person)
        for cm_id in sessions:
            row_id = f"{person.id} in {cm_id}"
            self.tables["attendees"][row_id] = {
                "id": row_id,
                "person_id": person.cm_id,
                "status_id": status_id,
                "year": YEAR,
                "expand": {"person": person, "session": self.sessions[cm_id]},
            }

    def friend(self, cm_id: int, name: str, *sessions: int, **enrollment: Any) -> None:
        first, last = name.split()
        person = SimpleNamespace(id=f"p{cm_id}", cm_id=cm_id, first_name=first, last_name=last, grade=5, year=YEAR)
        self.enroll(person, *sessions, **enrollment)

    def outcome(self) -> list[tuple[int, int, str, str]]:
        """(friend, session, status, reason) of every stored request."""
        return sorted(
            (r["requestee_id"], r["session_id"], r["status"], r["disposition_reason"]) for r in self.requests().values()
        )


@pytest.fixture(autouse=True)
def _the_ai_reads_one_name_per_line() -> Iterator[None]:
    """ "not NAME" is a wish to be kept apart; any other line is a friend."""

    async def batch_parse(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
        return [
            ParseResult(
                parsed_requests=[
                    ParsedRequest(
                        raw_text=request.request_text,
                        request_type=RequestType.NOT_BUNK_WITH if line.startswith("not ") else RequestType.BUNK_WITH,
                        target_name=line.removeprefix("not "),
                        age_preference=None,
                        source_field=request.field_name,
                        confidence=0.95,
                        csv_position=position,
                        metadata={},
                    )
                    for position, line in enumerate(request.request_text.splitlines())
                ],
                is_valid=True,
                parse_request=request,
            )
            for request in requests
        ]

    with (
        patch.object(Phase1ParseService, "batch_parse", batch_parse),
        patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)),
    ):
        yield


async def _run(camp: _Camp, sessions: tuple[int, ...] = (FIRST, SECOND, THIRD)) -> None:
    await _nightly(camp, session_cm_ids=list(sessions))


@pytest.mark.asyncio
async def test_a_friend_only_in_the_second_session_counts_there() -> None:
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
    camp.friend(QUIANA_VOSS, "Quiana Voss", FIRST)
    camp.answer(FORM, "Tariq Castellanos\nQuiana Voss")

    await _run(camp)

    assert camp.outcome() == [
        (TARIQ_CASTELLANOS, SECOND, "resolved", "exact_match"),
        (QUIANA_VOSS, FIRST, "resolved", "exact_match"),
    ]


@pytest.mark.asyncio
async def test_a_camper_to_be_kept_apart_in_the_second_session_is_not_called_met() -> None:
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
    camp.answer(FORM, "not Tariq Castellanos")

    await _run(camp)

    assert camp.outcome() == [(TARIQ_CASTELLANOS, SECOND, "resolved", "auto_resolved")]


@pytest.mark.asyncio
async def test_a_friend_in_both_stays_with_the_first() -> None:
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", FIRST, SECOND)
    camp.answer(FORM, "Tariq Castellanos")

    await _run(camp)

    assert camp.outcome() == [(TARIQ_CASTELLANOS, FIRST, "resolved", "exact_match")]


@pytest.mark.asyncio
async def test_a_friend_in_neither_is_still_in_a_different_session() -> None:
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", THIRD)
    camp.answer(FORM, "Tariq Castellanos")

    await _run(camp)

    assert camp.outcome() == [(TARIQ_CASTELLANOS, FIRST, "declined", "session_mismatch")]


@pytest.mark.asyncio
@pytest.mark.parametrize("status_id", [8, 4], ids=["waitlisted", "another status"])
async def test_a_friend_not_enrolled_in_the_second_session_does_not_count(status_id: int) -> None:
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND, status_id=status_id)
    camp.answer(FORM, "Tariq Castellanos")

    await _run(camp)

    [(_, session, status, _)] = camp.outcome()
    assert (session, status) == (FIRST, "declined")


@pytest.mark.asyncio
async def test_nothing_is_filed_under_a_session_that_has_ended() -> None:
    """A finished summer's requests are the record of it."""
    camp = _Camp(second_ends=LONG_AGO)
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
    camp.answer(FORM, "Tariq Castellanos")

    await _run(camp)

    assert camp.outcome() == [(TARIQ_CASTELLANOS, FIRST, "declined", "session_mismatch")]


@pytest.mark.asyncio
async def test_a_run_of_the_first_session_alone_knows_the_second() -> None:
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
    camp.answer(FORM, "Tariq Castellanos")

    await _run(camp, (FIRST,))

    [(_, session, status, _)] = camp.outcome()
    assert (session, status) == (SECOND, "resolved")


@pytest.mark.asyncio
async def test_a_friend_in_two_sessions_shares_the_campers_one() -> None:
    """The same fault seen from the other side: one of the friend's sessions was taken, whichever was read last."""
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", FIRST, THIRD)
    camp.answer(FORM, "Tariq Castellanos")
    del camp.tables["attendees"][f"{camp.pilar.id} in {SECOND}"]

    await _run(camp)

    assert camp.outcome() == [(TARIQ_CASTELLANOS, FIRST, "resolved", "exact_match")]


@pytest.mark.asyncio
async def test_two_friends_who_ask_for_each_other_do_so_in_the_session_they_share() -> None:
    camp = _Camp()
    camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
    camp.answer(FORM, "Tariq Castellanos")
    camp.answer("tariq's", "Pilar Birdsong")
    tariq = SimpleNamespace(**camp.tables["persons"][f"p{TARIQ_CASTELLANOS}"])
    camp.stored_answer("tariq's").update(field=FORM, requester=tariq.id, expand={"requester": tariq})

    await _run(camp)

    assert [(r["session_id"], r["status"], r["is_reciprocal"]) for r in camp.requests().values()] == [
        (SECOND, "resolved", True)
    ] * 2


class TestTheName:
    """Two campers of one name: the session decides, and the camper's second one decides as well as the first."""

    @pytest.mark.asyncio
    async def test_the_one_in_the_second_session_is_found(self) -> None:
        camp = _Camp()
        camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
        camp.friend(QUIANA_VOSS, "Tariq Castellanos", THIRD)
        camp.answer(FORM, "Tariq Castellanos")

        await _run(camp)

        assert camp.outcome() == [(TARIQ_CASTELLANOS, SECOND, "resolved", "exact_match")]

    @pytest.mark.asyncio
    async def test_the_one_in_the_first_session_still_goes_first(self) -> None:
        camp = _Camp()
        camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
        camp.friend(QUIANA_VOSS, "Tariq Castellanos", FIRST)
        camp.answer(FORM, "Tariq Castellanos")

        await _run(camp)

        assert camp.outcome() == [(QUIANA_VOSS, FIRST, "resolved", "exact_match")]

    @pytest.mark.asyncio
    async def test_two_in_the_first_session_are_not_settled_by_a_third_in_the_second(self) -> None:
        """Nobody can tell which one is meant, so staff (or the AI) still choose."""
        camp = _Camp()
        camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", FIRST)
        camp.friend(QUIANA_VOSS, "Tariq Castellanos", FIRST)
        camp.friend(1004, "Tariq Castellanos", SECOND)
        camp.answer(FORM, "Tariq Castellanos")

        with patch(
            "bunking.sync.bunk_request_processor.services.phase3_disambiguation_service"
            ".Phase3DisambiguationService.batch_disambiguate",
            AsyncMock(side_effect=lambda cases, *_: cases),
        ):
            await _run(camp)

        [(friend, _, status, _)] = camp.outcome()
        assert friend < 0
        assert status == "pending"

    @pytest.mark.asyncio
    async def test_one_in_each_of_two_other_sessions_is_not_a_guess(self) -> None:
        camp = _Camp()
        camp.enroll(camp.pilar, THIRD)
        camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", SECOND)
        camp.friend(QUIANA_VOSS, "Tariq Castellanos", THIRD)
        camp.answer(FORM, "Tariq Castellanos")

        with patch(
            "bunking.sync.bunk_request_processor.services.phase3_disambiguation_service"
            ".Phase3DisambiguationService.batch_disambiguate",
            AsyncMock(side_effect=lambda cases, *_: cases),
        ):
            await _run(camp)

        [(friend, _, status, _)] = camp.outcome()
        assert friend < 0
        assert status == "pending"


class TestTheNightlyFriendCheck:
    """Stored requests move too: whoever signs up first, the outcome is the one the answer would get today."""

    @staticmethod
    def _camp(status: str, reason: str, *friend_in: int, over: bool = False, **request: Any) -> _Camp:
        camp = _Camp(second_ends=LONG_AGO if over else BEFORE_CAMP)
        camp.friend(TARIQ_CASTELLANOS, "Tariq Castellanos", *friend_in)
        stored = {
            "request_type": "bunk_with",
            "requestee_id": TARIQ_CASTELLANOS,
            "session_id": FIRST,
            "status": status,
            "disposition_reason": reason,
            "confidence_score": 0.95,
        }
        camp.request("br", FORM, **{**stored, **request})
        return camp

    @pytest.mark.asyncio
    async def test_a_friend_who_enrolls_in_the_second_session_brings_the_request_back_there(self) -> None:
        camp = self._camp("declined", "target_not_enrolled", SECOND)
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, SECOND, "pending", "enrollment_change")]

    @pytest.mark.asyncio
    async def test_an_approved_request_follows_the_friend_and_stays_approved(self) -> None:
        camp = self._camp("resolved", "exact_match", SECOND)
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, SECOND, "resolved", "exact_match")]

    @pytest.mark.asyncio
    async def test_a_keep_apart_called_met_is_enforced_where_they_now_meet(self) -> None:
        camp = self._camp("resolved", "cross_session_satisfied", SECOND, request_type="not_bunk_with")
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, SECOND, "resolved", "auto_resolved")]

    @pytest.mark.asyncio
    async def test_it_happens_once(self) -> None:
        camp = self._camp("declined", "session_mismatch", SECOND)
        await _run(camp)
        camp.requests()["br"].update(status="resolved", disposition_reason="")  # staff approve it
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, SECOND, "resolved", "")]

    @pytest.mark.asyncio
    async def test_a_finished_session_takes_no_request(self) -> None:
        camp = self._camp("declined", "session_mismatch", SECOND, over=True)
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, FIRST, "declined", "session_mismatch")]

    @pytest.mark.asyncio
    async def test_a_staff_decline_stays(self) -> None:
        camp = self._camp("declined", "", SECOND, staff_touched=True)
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, FIRST, "declined", "")]

    @pytest.mark.asyncio
    async def test_a_request_of_a_session_the_camper_left_is_not_this_jobs(self) -> None:
        """reconcile_request_lifecycle declines it, notes what it was, and has the answer read again."""
        camp = self._camp("declined", "session_mismatch", SECOND, session_id=THIRD)
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, THIRD, "declined", "session_mismatch")]

    @pytest.mark.asyncio
    async def test_it_does_not_run_into_the_same_request_already_there(self, caplog: pytest.LogCaptureFixture) -> None:
        camp = self._camp("declined", "session_mismatch", SECOND)
        there = {**camp.requests()["br"], "id": "there", "session_id": SECOND, "status": "resolved"}
        camp.requests()["there"] = there
        await _run(camp)
        assert camp.requests()["br"]["session_id"] == FIRST
        assert camp.requests()["br"]["status"] == "declined"
        assert "failed to update" not in caplog.text

    @pytest.mark.asyncio
    async def test_it_waits_for_a_complete_enrollment_sync(self) -> None:
        """Like the declines: the friend's enrollment in the first session may only be missing tonight."""
        camp = self._camp("resolved", "exact_match", SECOND)
        camp.tables["sync_runs"] = {"run": {"id": "run", "status": "failed"}}
        await _run(camp)
        assert camp.outcome() == [(TARIQ_CASTELLANOS, FIRST, "resolved", "exact_match")]
