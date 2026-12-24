"""Camperships: the words and lists the frontend mirrors from the server (slice 1 screens plan review I5).

The frontend can't import Python, so it keeps a copy of a few server-owned words and lists. Both sides read
`tests/fixtures/camperships_frontend_mirrors.json`: this file holds the server to it, and the frontend's
vitest tests hold the frontend to it. A change on either side fails on its own PR.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from api.services.financial_aid_decisions_service import (
    _LIVE,  # the write's own live set; #2950 dropped its public alias
)
from api.services.financial_aid_queues import ROUND_STATUS_LABELS, STAGE_CLOSED_WORDS
from bunking.financial_aid.decisions.holds import UNRELEASABLE
from bunking.financial_aid.decisions.rounds import LOADED

FIXTURE = Path(__file__).resolve().parents[4] / "tests" / "fixtures" / "camperships_frontend_mirrors.json"
MIRRORS: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_the_round_status_words_are_the_servers() -> None:
    assert MIRRORS["round_status_labels"] == dict(ROUND_STATUS_LABELS)


def test_the_live_request_statuses_are_the_writes_own() -> None:
    """A request not in a live status takes no ask; the household page reads the same live set. The appeal's
    refusal itself is no longer mirrored: the grid row carries the write's own sentence (`appeal_refusal`, #2997)."""
    assert sorted(MIRRORS["live_request_statuses"]) == sorted(_LIVE)


def test_the_loaded_lock_sources_are_the_servers() -> None:
    """The household card offers no appeal or Round 3 on a request with a loaded (read-only) round."""
    assert sorted(MIRRORS["loaded_lock_sources"]) == sorted(LOADED)


def test_the_unreleasable_holds_are_the_servers() -> None:
    """The household page offers no Release for a hold the server won't release."""
    assert sorted(MIRRORS["unreleasable"]) == sorted(UNRELEASABLE)


def test_the_closed_stage_words_are_the_servers() -> None:
    """CLOSED-SEASONS-DONE (CSD-1): a done season's waiting request reads Closed; the frontend's stone tone keys off it."""
    assert MIRRORS["stage_closed_words"] == STAGE_CLOSED_WORDS
