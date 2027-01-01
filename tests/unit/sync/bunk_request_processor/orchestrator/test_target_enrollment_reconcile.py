"""Tests for Phase C bidirectional enrollment reconciliation sidecar.

Phase C runs after the main OBR pipeline. It sweeps existing bunk_requests
rows in both directions:

  FORWARD (decline direction): non-declined BRs whose requestee is no longer
  attending or now sits in a different session → flip to declined with
  disposition_reason ∈ {target_not_attending, session_mismatch}.

  REVERSE (reopen direction): declined BRs whose disposition_reason ∈
  {target_not_attending, session_mismatch} AND whose target is now actively
  enrolled in the BR's session → flip to pending with
  disposition_reason="enrollment_change".

Other decline reasons (e.g., self_referential, requester_not_attending,
empty/manual-decline) are NOT eligible for reopen.

This is the requestee-side complement to:
  - orphan purge in Go bunk_requests CSV sync (handles requester-side cancel)
  - reconcile_request_lifecycle (marks OBRs unprocessed for moved requesters)
"""

from typing import Any
from unittest.mock import MagicMock

import pytest

from bunking.sync.bunk_request_processor.orchestrator.target_enrollment_reconcile import (
    TargetReconcileAction,
    _attendee_session_cm_id,
    apply_target_reconcile,
    compute_target_reconcile_actions,
    run_target_reconcile_phase,
)

# ---------------------------------------------------------------------------
# Forward direction tests (decline) — mirrors existing test_target_decline.py
# ---------------------------------------------------------------------------


class TestComputeTargetReconcileActionsDeclineDirection:
    """Pure-function: forward direction emits decline actions (existing behavior)."""

    def test_no_actions_when_all_requestees_active_and_in_correct_session(self) -> None:
        bunk_requests = [
            {"id": "br1", "requestee_id": 1001, "session_id": 100, "status": "resolved", "disposition_reason": ""},
            {"id": "br2", "requestee_id": 1002, "session_id": 100, "status": "pending", "disposition_reason": ""},
        ]
        active_sessions_by_cm_id: dict[int, set[int]] = {1001: {100}, 1002: {100}}

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id=active_sessions_by_cm_id,
        )

        assert actions == []

    def test_declines_when_requestee_not_in_active_map(self) -> None:
        """A requestee with no active enrollment is absent from active_sessions_by_cm_id
        → target_not_attending."""
        bunk_requests = [
            {"id": "br1", "requestee_id": 1001, "session_id": 100, "status": "resolved", "disposition_reason": ""},
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={},
        )

        assert actions == [
            TargetReconcileAction(bunk_request_id="br1", action="decline", reason="target_not_attending")
        ]

    def test_declines_when_requestee_active_but_in_different_session(self) -> None:
        # Liam Garcia (1001) is in session 200 but BR says session 100
        bunk_requests = [
            {"id": "br1", "requestee_id": 1001, "session_id": 100, "status": "resolved", "disposition_reason": ""},
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {200}},
        )

        assert actions == [TargetReconcileAction(bunk_request_id="br1", action="decline", reason="session_mismatch")]

    def test_skips_rows_with_no_requestee(self) -> None:
        bunk_requests: list[dict[str, Any]] = [
            {"id": "br1", "requestee_id": None, "session_id": 100, "status": "resolved", "disposition_reason": ""},
            {"id": "br2", "requestee_id": 0, "session_id": 100, "status": "resolved", "disposition_reason": ""},
        ]
        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={},
        )
        assert actions == []

    def test_skips_rows_with_unresolved_placeholder_id(self) -> None:
        """Negative MD5-hash requestee_ids (unresolved names) are not real cm_ids."""
        bunk_requests: list[dict[str, Any]] = [
            {"id": "br1", "requestee_id": -333333333, "session_id": 100, "status": "pending", "disposition_reason": ""},
            {"id": "br2", "requestee_id": -444444444, "session_id": 100, "status": "pending", "disposition_reason": ""},
        ]
        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={},
        )
        assert actions == []

    def test_multi_session_enrolled_keeps_brs_in_any_active_session(self) -> None:
        """Olivia Chen (1001) enrolled in both session 100 and 200 — both BRs kept."""
        bunk_requests = [
            {"id": "br1", "requestee_id": 1001, "session_id": 100, "status": "resolved", "disposition_reason": ""},
            {"id": "br2", "requestee_id": 1001, "session_id": 200, "status": "resolved", "disposition_reason": ""},
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100, 200}},
        )

        assert actions == []

    def test_multi_session_enrolled_flags_only_non_matching_session(self) -> None:
        """Requestee enrolled in 100 and 200 — a BR for session 300 is mismatched."""
        bunk_requests = [
            {"id": "br1", "requestee_id": 1001, "session_id": 100, "status": "resolved", "disposition_reason": ""},
            {"id": "br2", "requestee_id": 1001, "session_id": 300, "status": "resolved", "disposition_reason": ""},
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100, 200}},
        )

        assert actions == [TargetReconcileAction(bunk_request_id="br2", action="decline", reason="session_mismatch")]


# ---------------------------------------------------------------------------
# Reverse direction tests (reopen) — NEW bidirectional behavior
# ---------------------------------------------------------------------------


class TestComputeTargetReconcileActionsReopenDirection:
    """Pure-function: reverse direction emits reopen actions for eligible declines."""

    def test_reopens_target_not_attending_decline_when_target_now_enrolled(self) -> None:
        """Emma Johnson (1001) was not attending when BR was declined.
        She is now actively enrolled in BR's session 100 → reopen."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "target_not_attending",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100}},
        )

        assert actions == [TargetReconcileAction(bunk_request_id="br1", action="reopen", reason="enrollment_change")]

    def test_reopens_session_mismatch_decline_when_target_now_in_correct_session(self) -> None:
        """Liam Garcia (1002) was in session 200 when BR for session 100 was declined.
        He is now actively enrolled in session 100 → reopen."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1002,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "session_mismatch",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1002: {100}},
        )

        assert actions == [TargetReconcileAction(bunk_request_id="br1", action="reopen", reason="enrollment_change")]

    def test_no_reopen_when_the_requester_has_left_the_session(self) -> None:
        """reconcile_request_lifecycle declines a moved camper's old-session requests as
        session_mismatch. The friend they named is still in that session, but the
        requester is not, so reopening would undo the move the same night."""
        bunk_requests = [
            {
                "id": "br1",
                "requester_id": 1001,
                "requestee_id": 1002,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "session_mismatch",
            },
        ]

        def actions(requester_sessions: set[int]) -> list[TargetReconcileAction]:
            return compute_target_reconcile_actions(
                bunk_requests=bunk_requests,
                active_sessions_by_cm_id={1001: requester_sessions, 1002: {100}},
            )

        assert actions({200}) == []
        assert actions({100, 200}) == [
            TargetReconcileAction(bunk_request_id="br1", action="reopen", reason="enrollment_change")
        ]

    def test_no_reopen_when_target_not_attending_and_still_not_enrolled(self) -> None:
        """Olivia Chen (1003) declined as target_not_attending and is still not enrolled
        → no action."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1003,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "target_not_attending",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={},
        )

        assert actions == []

    def test_no_reopen_for_ineligible_reason_self_referential(self) -> None:
        """A BR declined with disposition_reason=self_referential is not eligible
        for reopen even when the target is now enrolled."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "self_referential",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100}},
        )

        assert actions == []

    def test_no_reopen_for_empty_disposition_reason_manual_decline(self) -> None:
        """A BR declined with an empty disposition_reason (manual UI decline) is not
        eligible for reopen — staff explicitly declined it."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100}},
        )

        assert actions == []

    def test_no_reopen_for_none_disposition_reason(self) -> None:
        """None disposition_reason (missing field) treated as manual decline → no reopen."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": None,
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100}},
        )

        assert actions == []

    def test_no_reopen_for_requester_not_attending_ineligible_reason(self) -> None:
        """requester_not_attending is another ineligible reason → stays declined."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "requester_not_attending",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100}},
        )

        assert actions == []

    def test_reopens_target_not_enrolled_decline_when_target_now_enrolled(self) -> None:
        """Emma Johnson (1001) was declined with target_not_enrolled (no bunking session).
        She has since enrolled in session 100 → eligible for reopen the same as
        target_not_attending."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "target_not_enrolled",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100}},
        )

        assert actions == [TargetReconcileAction(bunk_request_id="br1", action="reopen", reason="enrollment_change")]

    def test_no_reopen_for_target_not_enrolled_when_still_not_enrolled(self) -> None:
        """target_not_enrolled reason with target still absent → no action."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "target_not_enrolled",
            },
        ]

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={},
        )

        assert actions == []

    def test_non_declined_brs_are_not_reopen_candidates(self) -> None:
        """resolved and pending BRs are candidates for the decline direction only."""
        bunk_requests = [
            {
                "id": "br1",
                "requestee_id": 1001,
                "session_id": 100,
                "status": "resolved",
                "disposition_reason": "target_not_attending",
            },
            {
                "id": "br2",
                "requestee_id": 1002,
                "session_id": 100,
                "status": "pending",
                "disposition_reason": "session_mismatch",
            },
        ]

        # Even with the target enrolled, these are not declined → no reopen
        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id={1001: {100}, 1002: {100}},
        )

        # They may still produce decline actions if enrollment is stale,
        # but since both are enrolled in the correct session there should be
        # no actions of any kind.
        assert actions == []


# ---------------------------------------------------------------------------
# Bidirectional integration test
# ---------------------------------------------------------------------------


class TestComputeTargetReconcileActionsBidirectionalMix:
    """Integration-style: single pass on a mixed input set emits both action types."""

    def test_mixed_input_produces_both_declines_and_reopens(self) -> None:
        """
        Input:
          br1 (resolved) — requestee Olivia Chen (1001) not attending → decline
          br2 (resolved) — requestee Liam Garcia (1002) moved to session 200 → session_mismatch decline
          br3 (resolved) — requestee Emma Johnson (1003) still in session 100 → no action
          br4 (declined, target_not_attending) — requestee Riley Sam (1004) now enrolled in session 100 → reopen
          br5 (declined, session_mismatch) — requestee Samuel Johnson (1005) now in session 200 as BR expects → reopen
          br6 (declined, self_referential) — not eligible for reopen → no action
          br7 (declined, target_not_attending) — requestee still not enrolled → no action
        """
        bunk_requests = [
            {"id": "br1", "requestee_id": 1001, "session_id": 100, "status": "resolved", "disposition_reason": ""},
            {"id": "br2", "requestee_id": 1002, "session_id": 100, "status": "resolved", "disposition_reason": ""},
            {"id": "br3", "requestee_id": 1003, "session_id": 100, "status": "resolved", "disposition_reason": ""},
            {
                "id": "br4",
                "requestee_id": 1004,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "target_not_attending",
            },
            {
                "id": "br5",
                "requestee_id": 1005,
                "session_id": 200,
                "status": "declined",
                "disposition_reason": "session_mismatch",
            },
            {
                "id": "br6",
                "requestee_id": 1006,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "self_referential",
            },
            {
                "id": "br7",
                "requestee_id": 1007,
                "session_id": 100,
                "status": "declined",
                "disposition_reason": "target_not_attending",
            },
        ]

        active_sessions_by_cm_id: dict[int, set[int]] = {
            # 1001 not present → target_not_attending decline for br1
            1002: {200},  # session mismatch for br2 (BR expects 100, enrolled in 200)
            1003: {100},  # br3 fine, no action
            1004: {100},  # br4: now enrolled in session 100 as BR expects → reopen
            1005: {200},  # br5: now enrolled in session 200 as BR expects → reopen
            1006: {100},  # br6: enrolled but ineligible reason → no action
            # 1007 not present → target still not attending, no reopen for br7
        }

        actions = compute_target_reconcile_actions(
            bunk_requests=bunk_requests,
            active_sessions_by_cm_id=active_sessions_by_cm_id,
        )

        action_tuples = sorted((a.bunk_request_id, a.action, a.reason) for a in actions)
        assert action_tuples == [
            ("br1", "decline", "target_not_attending"),
            ("br2", "decline", "session_mismatch"),
            ("br4", "reopen", "enrollment_change"),
            ("br5", "reopen", "enrollment_change"),
        ]


# ---------------------------------------------------------------------------
# The same verdicts as disposition_rules: waitlisted campers and keep-aparts
# ---------------------------------------------------------------------------

PILAR, TARIQ = 1001, 1002  # Pilar Birdsong asks; Tariq Castellanos is the camper she names
SESSION, OTHER_SESSION, FAMILY_WEEKEND = 100, 200, 900


def _verdict(
    request_type: str,
    status: str,
    reason: str,
    *,
    enrolled: set[int] | None = None,
    waitlisted: set[int] | None = None,
    pending_status: int = 8,
    requester_in: set[int] | None = None,
    confidence: float = 0.9,
    **row: Any,
) -> tuple[str, str] | None:
    """The (status, reason) the sweep leaves Pilar's request for Tariq in, or None when it writes nothing."""
    places = [
        *((PILAR, 2, session) for session in ({SESSION} if requester_in is None else requester_in)),
        *((TARIQ, 2, session) for session in enrolled or ()),
        *((TARIQ, pending_status, session) for session in waitlisted or ()),
    ]
    attendees = [
        _make_attendee(cm_id, status_id, session, "family" if session == FAMILY_WEEKEND else "main")
        for cm_id, status_id, session in places
    ]
    fields: dict[str, Any] = {
        "request_type": request_type,
        "confidence_score": confidence,
        "staff_touched": False,
        **row,
    }
    br = _make_br("br1", TARIQ, SESSION, status, reason, requester_id=PILAR, **fields)
    pb_client = MagicMock()
    pb_client.collection.return_value.get_full_list.side_effect = [attendees, [br]]
    run_target_reconcile_phase(pb_client, year=2026)
    updates = pb_client.collection.return_value.update.call_args_list
    if not updates:
        return None
    ((_, payload),) = [c.args for c in updates]
    return payload["status"], payload["disposition_reason"]


class TestWaitlistedTarget:
    """Waitlisted is not enrolled (owner ruling, 2026-12-23): the request stays declined until the camper gets in."""

    @pytest.mark.parametrize("request_type", ["bunk_with", "not_bunk_with"])
    @pytest.mark.parametrize("session", [SESSION, OTHER_SESSION], ids=["this session", "another session"])
    @pytest.mark.parametrize(
        ("status", "reason"),
        [("resolved", "auto_resolved"), ("resolved", "cross_session_satisfied"), ("pending", "needs_review")],
    )
    def test_a_live_request_is_declined(self, request_type: str, session: int, status: str, reason: str) -> None:
        verdict = _verdict(request_type, status, reason, waitlisted={session})
        assert verdict == ("declined", "target_not_attending")

    @pytest.mark.parametrize("pending_status", [4, 8, 128], ids=["applied", "waitlisted", "inquiry"])
    def test_staffs_approval_does_not_stand(self, pending_status: int) -> None:
        """Approving a declined request keeps the reason it was declined for."""
        verdict = _verdict(
            "bunk_with",
            "resolved",
            "target_not_attending",
            waitlisted={SESSION},
            pending_status=pending_status,
            staff_touched=True,
        )
        assert verdict == ("declined", "target_not_attending")

    @pytest.mark.parametrize("request_type", ["bunk_with", "not_bunk_with"])
    @pytest.mark.parametrize("session", [SESSION, OTHER_SESSION], ids=["this session", "another session"])
    @pytest.mark.parametrize("reason", ["target_not_attending", "session_mismatch", "target_not_enrolled"])
    def test_a_declined_request_stays_declined(self, request_type: str, session: int, reason: str) -> None:
        assert _verdict(request_type, "declined", reason, waitlisted={session}) is None

    @pytest.mark.parametrize("request_type", ["bunk_with", "not_bunk_with"])
    @pytest.mark.parametrize("staff_touched", [False, True])
    def test_it_comes_back_for_staff_when_the_camper_gets_in(self, request_type: str, staff_touched: bool) -> None:
        verdict = _verdict(
            request_type, "declined", "target_not_attending", enrolled={SESSION}, staff_touched=staff_touched
        )
        assert verdict == ("pending", "enrollment_change")

    @pytest.mark.parametrize("request_type", ["bunk_with", "not_bunk_with"])
    def test_a_family_weekend_beside_the_waitlist_changes_nothing(self, request_type: str) -> None:
        verdict = _verdict(request_type, "resolved", "auto_resolved", enrolled={FAMILY_WEEKEND}, waitlisted={SESSION})
        assert verdict == ("declined", "session_mismatch")

    def test_a_friend_enrolled_in_another_summer_session_is_a_mismatch_even_if_waitlisted_here(self) -> None:
        verdict = _verdict("bunk_with", "resolved", "exact_match", enrolled={OTHER_SESSION}, waitlisted={SESSION})
        assert verdict == ("declined", "session_mismatch")

    def test_a_keep_apart_still_counts_the_session_the_camper_is_enrolled_in(self) -> None:
        verdict = _verdict(
            "not_bunk_with", "resolved", "cross_session_satisfied", enrolled={OTHER_SESSION}, waitlisted={SESSION}
        )
        assert verdict is None

    def test_a_friend_who_did_get_in_is_kept_beside_one_who_did_not(self) -> None:
        """The camper must still get one friend: declining the waitlisted one leaves the other approved."""
        jasper = 1004
        attendees = [_make_attendee(PILAR, 2, SESSION), _make_attendee(TARIQ, 2, SESSION)]
        attendees.append(_make_attendee(jasper, 8, SESSION))
        ask: dict[str, Any] = {"requester_id": PILAR, "request_type": "bunk_with", "staff_touched": True}
        brs = [
            _make_br("in", TARIQ, SESSION, "resolved", "exact_match", **ask),
            _make_br("waitlisted", jasper, SESSION, "resolved", "exact_match", **ask),
        ]
        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        run_target_reconcile_phase(pb_client, year=2026)

        pb_client.collection.return_value.update.assert_called_once_with(
            "waitlisted", {"status": "declined", "disposition_reason": "target_not_attending"}
        )


class TestKeepApartAcrossSessions:
    """Two campers in different summer sessions are apart already, so the request is met, not declined."""

    def test_a_met_keep_apart_is_left_alone(self) -> None:
        assert _verdict("not_bunk_with", "resolved", "cross_session_satisfied", enrolled={OTHER_SESSION}) is None

    def test_the_reason_follows_the_camper(self) -> None:
        assert _verdict("not_bunk_with", "resolved", "auto_resolved", enrolled={OTHER_SESSION}) == (
            "resolved",
            "cross_session_satisfied",
        )
        assert _verdict("not_bunk_with", "resolved", "cross_session_satisfied", enrolled={SESSION}) == (
            "resolved",
            "auto_resolved",
        )

    def test_a_keep_apart_staff_approved_keeps_its_own_reason(self) -> None:
        assert _verdict("not_bunk_with", "resolved", "needs_review", enrolled={OTHER_SESSION}) is None

    @pytest.mark.parametrize("confidence", [0.6, 0.95])
    def test_a_keep_apart_waiting_for_staff_still_waits(self, confidence: float) -> None:
        verdict = _verdict("not_bunk_with", "pending", "needs_review", enrolled={OTHER_SESSION}, confidence=confidence)
        assert verdict is None

    @pytest.mark.parametrize("reason", ["session_mismatch", "target_not_attending"])
    @pytest.mark.parametrize(
        ("confidence", "expected"),
        [(0.80, ("resolved", "cross_session_satisfied")), (0.79, ("pending", "needs_review"))],
    )
    def test_one_the_old_sweep_declined_comes_back(
        self, reason: str, confidence: float, expected: tuple[str, str]
    ) -> None:
        """Below the threshold the AI may have the wrong camper, so staff see it first."""
        verdict = _verdict("not_bunk_with", "declined", reason, enrolled={OTHER_SESSION}, confidence=confidence)
        assert verdict == expected

    def test_one_that_a_first_name_alone_was_not_enough_for_comes_back_for_review(self) -> None:
        """The grades and genders are not read here: the request remembers what the rules said."""
        verdict = _verdict(
            "not_bunk_with",
            "declined",
            "target_not_attending",
            enrolled={OTHER_SESSION},
            metadata={"first_name_not_enough": "first_name_grades_apart"},
        )
        assert verdict == ("pending", "first_name_grades_apart")

    def test_it_does_not_come_back_once_its_camper_has_left(self) -> None:
        """A camper's own requests are declined as session_mismatch too, when the camper changes session."""
        verdict = _verdict(
            "not_bunk_with", "declined", "session_mismatch", enrolled={OTHER_SESSION}, requester_in={OTHER_SESSION}
        )
        assert verdict is None

    def test_one_the_session_move_job_will_put_back_is_left_to_it(self) -> None:
        verdict = _verdict(
            "not_bunk_with",
            "declined",
            "session_mismatch",
            enrolled={OTHER_SESSION},
            metadata={"before_session_move": {"status": "pending", "disposition_reason": "needs_review"}},
        )
        assert verdict is None

    def test_one_staff_merged_while_it_was_set_aside_comes_back_for_review(self) -> None:
        """The note it carries may be the other request's, so nothing says it was approved."""
        verdict = _verdict(
            "not_bunk_with",
            "declined",
            "session_mismatch",
            enrolled={OTHER_SESSION},
            metadata={"merged_from": ["br9"], "before_session_move": {"status": "resolved", "staff_request": "br9"}},
        )
        assert verdict == ("pending", "needs_review")

    def test_a_decline_staff_may_have_made_stays(self) -> None:
        """Reject keeps the reason that was there, so on a request the sweep had declined it leaves no trace but
        staff_touched."""
        verdict = _verdict(
            "not_bunk_with", "declined", "session_mismatch", enrolled={OTHER_SESSION}, staff_touched=True
        )
        assert verdict is None

    @pytest.mark.parametrize("request_type", ["bunk_with", "not_bunk_with"])
    def test_a_camper_only_at_a_family_weekend_still_declines(self, request_type: str) -> None:
        verdict = _verdict(request_type, "resolved", "auto_resolved", enrolled={FAMILY_WEEKEND})
        assert verdict == ("declined", "session_mismatch")

    def test_a_friend_enrolled_elsewhere_still_declines(self) -> None:
        verdict = _verdict("bunk_with", "resolved", "exact_match", enrolled={OTHER_SESSION})
        assert verdict == ("declined", "session_mismatch")


# ---------------------------------------------------------------------------
# apply_target_reconcile tests
# ---------------------------------------------------------------------------


class TestApplyTargetReconcile:
    """Integration-style: applies both action types through the pb_client."""

    def test_calls_pb_update_with_correct_declined_payload(self) -> None:
        actions = [
            TargetReconcileAction(bunk_request_id="br1", action="decline", reason="target_not_attending"),
            TargetReconcileAction(bunk_request_id="br2", action="decline", reason="session_mismatch"),
        ]
        pb_client = MagicMock()
        pb_client.collection.return_value.update = MagicMock()

        result = apply_target_reconcile(pb_client, actions)

        assert result["declined_count"] == 2
        assert result["reopened_count"] == 0
        assert pb_client.collection.return_value.update.call_count == 2

        call_kwargs = [c.args for c in pb_client.collection.return_value.update.call_args_list]
        ids_seen = {c[0] for c in call_kwargs}
        payloads = {c[0]: c[1] for c in call_kwargs}

        assert ids_seen == {"br1", "br2"}
        assert payloads["br1"]["status"] == "declined"
        assert payloads["br1"]["disposition_reason"] == "target_not_attending"
        assert payloads["br2"]["status"] == "declined"
        assert payloads["br2"]["disposition_reason"] == "session_mismatch"

    def test_calls_pb_update_with_correct_reopen_payload(self) -> None:
        actions = [
            TargetReconcileAction(bunk_request_id="br1", action="reopen", reason="enrollment_change"),
        ]
        pb_client = MagicMock()
        pb_client.collection.return_value.update = MagicMock()

        result = apply_target_reconcile(pb_client, actions)

        assert result["declined_count"] == 0
        assert result["reopened_count"] == 1
        assert pb_client.collection.return_value.update.call_count == 1

        call_args = pb_client.collection.return_value.update.call_args.args
        assert call_args[0] == "br1"
        assert call_args[1]["status"] == "pending"
        assert call_args[1]["disposition_reason"] == "enrollment_change"

    def test_empty_actions_is_noop(self) -> None:
        pb_client = MagicMock()
        result = apply_target_reconcile(pb_client, [])

        assert result["declined_count"] == 0
        assert result["reopened_count"] == 0
        pb_client.collection.assert_not_called()

    def test_continues_after_individual_update_failure(self) -> None:
        """One row failing to update must not prevent the others from being processed."""
        actions = [
            TargetReconcileAction(bunk_request_id="br1", action="decline", reason="target_not_attending"),
            TargetReconcileAction(bunk_request_id="br2", action="reopen", reason="enrollment_change"),
            TargetReconcileAction(bunk_request_id="br3", action="decline", reason="session_mismatch"),
        ]
        pb_client = MagicMock()

        def update_side_effect(rec_id: str, _data: dict[str, Any]) -> None:
            if rec_id == "br2":
                raise RuntimeError("simulated PB error")

        pb_client.collection.return_value.update.side_effect = update_side_effect

        result = apply_target_reconcile(pb_client, actions)

        assert result["declined_count"] == 2
        assert result["reopened_count"] == 0
        assert result["error_count"] == 1
        assert pb_client.collection.return_value.update.call_count == 3

    def test_mixed_decline_and_reopen_in_one_pass(self) -> None:
        actions = [
            TargetReconcileAction(bunk_request_id="br1", action="decline", reason="target_not_attending"),
            TargetReconcileAction(bunk_request_id="br2", action="reopen", reason="enrollment_change"),
            TargetReconcileAction(bunk_request_id="br3", action="decline", reason="session_mismatch"),
            TargetReconcileAction(bunk_request_id="br4", action="reopen", reason="enrollment_change"),
        ]
        pb_client = MagicMock()
        pb_client.collection.return_value.update = MagicMock()

        result = apply_target_reconcile(pb_client, actions)

        assert result["declined_count"] == 2
        assert result["reopened_count"] == 2
        assert result["error_count"] == 0
        assert pb_client.collection.return_value.update.call_count == 4


# ---------------------------------------------------------------------------
# Helper builders
# ---------------------------------------------------------------------------


def _make_attendee(person_id: int, status_id: int, session_cm_id: int, session_type: str = "main") -> MagicMock:
    """Build a MagicMock attendee record whose .expand.session.cm_id resolves."""
    a = MagicMock()
    a.person_id = person_id
    a.status_id = status_id
    session = MagicMock()
    session.cm_id = session_cm_id
    session.session_type = session_type
    a.expand = {"session": session}
    return a


def _make_br(
    br_id: str,
    requestee_id: int | None,
    session_id: int,
    status: str = "resolved",
    disposition_reason: str = "",
    requester_id: int | None = None,
    metadata: dict[str, Any] | None = None,
    **fields: Any,
) -> MagicMock:
    """Build a MagicMock bunk_requests record."""
    br = MagicMock()
    br.id = br_id
    br.requester_id = requester_id
    br.requestee_id = requestee_id
    br.session_id = session_id
    br.status = status
    br.disposition_reason = disposition_reason
    br.metadata = metadata
    for name, value in fields.items():
        setattr(br, name, value)
    return br


# ---------------------------------------------------------------------------
# _attendee_session_cm_id helper tests — dict-shaped expand / session
# ---------------------------------------------------------------------------


class TestAttendeeSessionCmId:
    """Regression: _attendee_session_cm_id must handle dict-shaped expand and session.

    PocketBase responses may return expand as a dict where values are either
    dicts or objects. The helper must handle all four combinations.
    """

    def test_both_expand_and_session_dict_shaped(self) -> None:
        """expand = {"session": {"cm_id": 100}} — both are dicts."""
        a = MagicMock()
        a.expand = {"session": {"cm_id": 100}}
        assert _attendee_session_cm_id(a) == 100

    def test_expand_dict_session_object_shaped(self) -> None:
        """expand is dict, session is object (existing path also works)."""
        a = MagicMock()
        session = MagicMock()
        session.cm_id = 200
        a.expand = {"session": session}
        assert _attendee_session_cm_id(a) == 200

    def test_expand_missing_returns_none(self) -> None:
        """No expand attribute at all → None."""
        a = MagicMock(spec=[])  # no attributes by default
        assert _attendee_session_cm_id(a) is None

    def test_session_missing_in_expand_returns_none(self) -> None:
        """expand dict has no 'session' key → None."""
        a = MagicMock()
        a.expand = {}
        assert _attendee_session_cm_id(a) is None

    def test_dict_session_without_cm_id_returns_none(self) -> None:
        """expand = {"session": {}} (no cm_id key) → None."""
        a = MagicMock()
        a.expand = {"session": {}}
        assert _attendee_session_cm_id(a) is None


# ---------------------------------------------------------------------------
# run_target_reconcile_phase tests
# ---------------------------------------------------------------------------


class TestRunTargetReconcilePhase:
    """Integration: full classification + decision + application path.

    Covers multi-attendee-per-person scenarios and the reopen direction.
    """

    def test_multi_session_enrolled_person_with_one_cancelled_row_is_not_declined(self) -> None:
        """Production scenario: 4× enrolled + 1× cancelled. Phase C must NOT decline."""
        attendees = [
            _make_attendee(1001, status_id=2, session_cm_id=100),
            _make_attendee(1001, status_id=2, session_cm_id=200),
            _make_attendee(1001, status_id=2, session_cm_id=300),
            _make_attendee(1001, status_id=2, session_cm_id=400),
            _make_attendee(1001, status_id=32, session_cm_id=500),  # cancelled
        ]
        brs = [
            _make_br("br1", requestee_id=1001, session_id=100),
            _make_br("br2", requestee_id=1001, session_id=300),
        ]

        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        result = run_target_reconcile_phase(pb_client, year=2025)

        assert result["declined_count"] == 0
        assert result["reopened_count"] == 0
        pb_client.collection.return_value.update.assert_not_called()

    def test_session_mismatch_for_session_person_is_not_in(self) -> None:
        """Person enrolled in {100, 200}; BR for session 300 → session_mismatch."""
        attendees = [
            _make_attendee(1001, status_id=2, session_cm_id=100),
            _make_attendee(1001, status_id=2, session_cm_id=200),
        ]
        brs = [_make_br("br1", requestee_id=1001, session_id=300)]

        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        result = run_target_reconcile_phase(pb_client, year=2025)

        assert result["declined_count"] == 1
        assert result["reopened_count"] == 0
        pb_client.collection.return_value.update.assert_called_once_with(
            "br1", {"status": "declined", "disposition_reason": "session_mismatch"}
        )

    def test_leaves_a_request_the_session_move_job_will_put_back(self) -> None:
        """The requester left and came back, and so far only the hourly sync has seen it. The nightly
        reconcile_request_lifecycle puts the request back as it stood, staff's approval included;
        an upload's run that reopened it first would leave it pending for good."""
        attendees = [_make_attendee(cm_id, status_id=2, session_cm_id=100) for cm_id in (1001, 1002)]
        before = {"before_session_move": {"status": "resolved", "disposition_reason": "exact_match"}}
        brs = [
            _make_br("br1", 1002, 100, "declined", "session_mismatch", requester_id=1001, metadata=before),
            _make_br("br2", 1002, 100, "declined", "session_mismatch", requester_id=1001, metadata={}),
        ]
        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        run_target_reconcile_phase(pb_client, year=2025)

        pb_client.collection.return_value.update.assert_called_once_with(
            "br2", {"status": "pending", "disposition_reason": "enrollment_change"}
        )

    @pytest.mark.parametrize(
        ("named", "reopened"),
        [
            pytest.param({}, True, id="set aside before staff merged it"),
            pytest.param({"staff_request": "br9"}, True, id="note copied from the other request"),
            pytest.param({"staff_request": "br1"}, False, id="its own note"),
        ],
    )
    def test_reopens_a_request_merged_while_set_aside(self, named: dict[str, str], reopened: bool) -> None:
        """Merging makes a request staff's own and can copy the other one's note onto it. The session-move
        job puts back only a staff request its note names, so skipping the rest here too would leave them
        declined for good."""
        attendees = [_make_attendee(cm_id, status_id=2, session_cm_id=100) for cm_id in (1001, 1002)]
        metadata = {"merged_from": ["br9"], "before_session_move": {"status": "resolved", **named}}
        kept = _make_br("br1", 1002, 100, "declined", "session_mismatch", requester_id=1001, metadata=metadata)
        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, [kept]]

        stats = run_target_reconcile_phase(pb_client, year=2025)

        assert stats["reopened_count"] == int(reopened)

    def test_the_runner_reads_what_the_verdicts_need(self) -> None:
        """Request type, confidence and session type all come off the records: a met keep-apart is left where the
        pipeline put it minutes earlier, the one the old sweep declined comes back, and a waitlisted friend's request
        stays declined."""
        quiana, jasper = 1003, 1004  # Quiana Voss is in the other summer session; Jasper Delacroix is waitlisted here
        attendees = [
            _make_attendee(PILAR, 2, SESSION, "main"),
            _make_attendee(quiana, 2, OTHER_SESSION, "ag"),
            _make_attendee(quiana, 32, SESSION, "main"),
            _make_attendee(jasper, 8, SESSION, "main"),
        ]
        met: dict[str, Any] = {"request_type": "not_bunk_with", "confidence_score": 0.9, "staff_touched": False}
        ask: dict[str, Any] = {"request_type": "bunk_with", "confidence_score": 0.9, "staff_touched": False}
        brs = [
            _make_br("met", quiana, SESSION, "resolved", "cross_session_satisfied", requester_id=PILAR, **met),
            _make_br("met-declined", quiana, SESSION, "declined", "session_mismatch", requester_id=PILAR, **met),
            _make_br("waits", jasper, SESSION, "declined", "target_not_attending", requester_id=PILAR, **ask),
        ]
        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        stats = run_target_reconcile_phase(pb_client, year=2025)

        written = {c.args[0]: c.args[1] for c in pb_client.collection.return_value.update.call_args_list}
        assert written == {
            "met-declined": {"status": "resolved", "disposition_reason": "cross_session_satisfied"},
        }
        assert (stats["declined_count"], stats["reopened_count"]) == (0, 1)

    def test_fully_cancelled_person_gets_target_not_attending(self) -> None:
        """All status_id != 2 rows → person never enters active_sessions_by_cm_id."""
        attendees = [
            _make_attendee(1001, status_id=32, session_cm_id=100),
            _make_attendee(1001, status_id=32, session_cm_id=200),
        ]
        brs = [_make_br("br1", requestee_id=1001, session_id=100)]

        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        result = run_target_reconcile_phase(pb_client, year=2025)

        assert result["declined_count"] == 1
        assert result["reopened_count"] == 0
        pb_client.collection.return_value.update.assert_called_once_with(
            "br1", {"status": "declined", "disposition_reason": "target_not_attending"}
        )

    def test_attendees_fetch_failure_returns_error_without_writing(self) -> None:
        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = RuntimeError("PB down")

        result = run_target_reconcile_phase(pb_client, year=2025)

        assert result["declined_count"] == 0
        assert result["reopened_count"] == 0
        assert result["error_count"] == 1
        pb_client.collection.return_value.update.assert_not_called()

    def test_reopen_declined_br_when_target_now_enrolled_in_correct_session(self) -> None:
        """Declined BR with target_not_attending; target now enrolled → reopen."""
        attendees = [
            _make_attendee(1001, status_id=2, session_cm_id=100),
        ]
        brs = [
            _make_br(
                "br1",
                requestee_id=1001,
                session_id=100,
                status="declined",
                disposition_reason="target_not_attending",
            )
        ]

        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        result = run_target_reconcile_phase(pb_client, year=2025)

        assert result["declined_count"] == 0
        assert result["reopened_count"] == 1
        pb_client.collection.return_value.update.assert_called_once_with(
            "br1", {"status": "pending", "disposition_reason": "enrollment_change"}
        )

    def test_no_reopen_in_phase_runner_when_the_requester_has_left_the_session(self) -> None:
        attendees = [
            _make_attendee(1001, status_id=2, session_cm_id=100),
            _make_attendee(1002, status_id=2, session_cm_id=200),
        ]
        brs = [
            _make_br(
                "br1",
                requester_id=1002,
                requestee_id=1001,
                session_id=100,
                status="declined",
                disposition_reason="session_mismatch",
            )
        ]

        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        result = run_target_reconcile_phase(pb_client, year=2025)

        assert result["reopened_count"] == 0
        pb_client.collection.return_value.update.assert_not_called()

    def test_no_reopen_for_ineligible_decline_reason_in_phase_runner(self) -> None:
        """self_referential decline is not eligible for reopen even if target enrolled."""
        attendees = [
            _make_attendee(1001, status_id=2, session_cm_id=100),
        ]
        brs = [
            _make_br(
                "br1",
                requestee_id=1001,
                session_id=100,
                status="declined",
                disposition_reason="self_referential",
            )
        ]

        pb_client = MagicMock()
        pb_client.collection.return_value.get_full_list.side_effect = [attendees, brs]

        result = run_target_reconcile_phase(pb_client, year=2025)

        assert result["declined_count"] == 0
        assert result["reopened_count"] == 0
        pb_client.collection.return_value.update.assert_not_called()


CLEAN_RUN: dict[str, Any] = {
    "status": "success",
    "errors_count": 0,
    "rejected_count": 0,
    "deleted_count": 0,
    "started": "2026-12-23 07:00:18.517Z",
}


class TestDeclinesWaitForACompleteAttendeeSync:
    """The sweep reads "no longer enrolled" off the attendees table, which a short CampMinder feed can thin out for a
    night. Declining on that would turn an approved request into one staff approve again the next day."""

    @staticmethod
    def _sweep(newest_run: dict[str, Any] | Exception | None, retired: int = 0) -> tuple[dict[str, str], MagicMock]:
        """Run the sweep over one request whose friend is gone and one whose friend is back. Returns what each became,
        and the sync_runs double."""
        attendees, requests, sync_runs = MagicMock(), MagicMock(), MagicMock()
        attendees.get_full_list.return_value = [_make_attendee(cm_id, 2, SESSION) for cm_id in (PILAR, TARIQ)]
        attendees.get_list.return_value.total_items = retired
        requests.get_full_list.return_value = [
            _make_br("gone", 1003, SESSION, "resolved", "exact_match", requester_id=PILAR),
            _make_br("back", TARIQ, SESSION, "declined", "target_not_attending", requester_id=PILAR),
        ]
        if isinstance(newest_run, Exception):
            sync_runs.get_list.side_effect = newest_run
        else:
            sync_runs.get_list.return_value.items = [MagicMock(**newest_run)] if newest_run else []
        pb_client = MagicMock()
        pb_client.collection.side_effect = {
            "attendees": attendees,
            "bunk_requests": requests,
            "sync_runs": sync_runs,
        }.__getitem__

        stats = run_target_reconcile_phase(pb_client, year=2026)

        written = {c.args[0]: c.args[1]["status"] for c in requests.update.call_args_list}
        assert stats["declined_count"] == list(written.values()).count("declined")
        return written, sync_runs

    @pytest.mark.parametrize(
        "newest_run",
        [
            pytest.param(CLEAN_RUN | {"status": "failed"}, id="failed"),
            pytest.param(CLEAN_RUN | {"errors_count": 1}, id="counted errors"),
            pytest.param(CLEAN_RUN | {"rejected_count": 1}, id="rejected records"),
            pytest.param(CLEAN_RUN | {"deleted_count": 1}, id="removed rows"),
            pytest.param(RuntimeError("PB down"), id="could not be read"),
        ],
    )
    def test_an_incomplete_sync_holds_the_declines_only(self, newest_run: dict[str, Any] | Exception) -> None:
        written, _ = self._sweep(newest_run)
        assert written == {"back": "pending"}

    def test_a_sync_that_retired_rows_holds_too(self) -> None:
        """A closed season keeps the row CampMinder stopped returning and stamps it instead of deleting it."""
        written, _ = self._sweep(CLEAN_RUN, retired=1)
        assert written == {"back": "pending"}

    @pytest.mark.parametrize("newest_run", [CLEAN_RUN, None], ids=["complete", "none on record"])
    def test_a_complete_sync_declines(self, newest_run: dict[str, Any] | None) -> None:
        written, _ = self._sweep(newest_run)
        assert written == {"gone": "declined", "back": "pending"}

    def test_it_judges_the_seasons_newest_real_run(self) -> None:
        _, sync_runs = self._sweep(CLEAN_RUN)
        query = sync_runs.get_list.call_args.kwargs["query_params"]
        assert query["filter"] == 'service = "attendees" && year = 2026 && dry_run = false'
        assert query["sort"] == "-started,-id"


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
