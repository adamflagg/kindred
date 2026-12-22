"""Tests for Day 1 registration counting service."""

from datetime import date
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from api.services.day1_service import Day1Service
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import wire_session_lineages


def _make_attendee(
    *,
    session_cm_id: int,
    session_type: str = "main",
    status_id: int = 2,
    effective_date: str,
    enrollment_date: str = "",
) -> MagicMock:
    att = MagicMock()
    att.status_id = status_id
    att.effective_date = effective_date
    att.enrollment_date = enrollment_date
    session_mock = MagicMock()
    session_mock.cm_id = session_cm_id
    session_mock.session_type = session_type
    att.expand = {"session": session_mock}
    return att


def _make_session(
    cm_id: int,
    session_type: str = "main",
    *,
    name: str = "",
    start_date: str = "2026-06-21",
    end_date: str = "2026-07-11",
    parent_id: int | None = None,
) -> MagicMock:
    s = MagicMock()
    s.cm_id = cm_id
    s.session_type = session_type
    s.name = name or f"Session {cm_id}"
    s.start_date = start_date
    s.end_date = end_date
    s.parent_id = parent_id
    return s


@pytest.mark.asyncio
async def test_day1_counts_on_tier_date():
    """Attendees with effective_date matching tier date are counted."""
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
        "early_reg_date": "2025-11-19",
        "open_reg_date": "2025-12-03",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        _make_attendee(session_cm_id=1001, effective_date="2025-11-12T00:00:00.000Z"),
        _make_attendee(session_cm_id=1001, effective_date="2025-11-12"),
    ]

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    assert priority_tier.total.count == 2
    assert priority_tier.approximate is True


@pytest.mark.asyncio
async def test_day1_excludes_different_date():
    """Attendees dated outside the phase's first two days are not counted.

    Decision 45 (owner, 2026-10-14) moved this test's pin: 11-13 (the day after the
    priority date) now counts, so the excluded dates are the day before and the
    second day after.
    """
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        _make_attendee(session_cm_id=1001, effective_date="2025-11-11"),
        _make_attendee(session_cm_id=1001, effective_date="2025-11-14"),
    ]

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    assert priority_tier.total.count == 0


@pytest.mark.asyncio
async def test_day1_counts_the_phase_date_and_the_next_day():
    """Decision 45: Day 1 is the first two days, so the phase date and the day after both count.

    In 2023 and 2025 CampMinder dated most opening-day sign-ups the following day.
    """
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        _make_attendee(session_cm_id=1001, effective_date="2025-11-12"),
        _make_attendee(session_cm_id=1001, effective_date="2025-11-13T10:00:00.000Z"),
    ]

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    assert priority_tier.total.count == 2


@pytest.mark.asyncio
async def test_day1_two_day_rule_applies_to_every_phase():
    """Early and open phases count their next day too, not just priority."""
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
        "early_reg_date": "2025-11-19",
        "open_reg_date": "2025-12-03",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        _make_attendee(session_cm_id=1001, effective_date="2025-11-20"),
        _make_attendee(session_cm_id=1001, effective_date="2025-11-21"),
        _make_attendee(session_cm_id=1001, effective_date="2025-12-03"),
        _make_attendee(session_cm_id=1001, effective_date="2025-12-04"),
        _make_attendee(session_cm_id=1001, effective_date="2025-12-02"),
    ]

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    by_tier = {t.tier: t.total.count for t in result.tiers}
    assert by_tier == {"priority": 0, "early": 1, "open": 2}


@pytest.mark.asyncio
async def test_day1_categories():
    """Attendees grouped by At Camp vs Quest."""
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
        1002: _make_session(1002, "quest"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        _make_attendee(session_cm_id=1001, effective_date="2025-11-12"),
        _make_attendee(session_cm_id=1001, effective_date="2025-11-12"),
        _make_attendee(session_cm_id=1002, effective_date="2025-11-12"),
    ]

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    at_camp = next(c for c in priority_tier.categories if c.category == "at_camp")
    quest = next(c for c in priority_tier.categories if c.category == "quest")
    assert at_camp.count == 2
    assert quest.count == 1
    assert priority_tier.total.count == 3


@pytest.mark.asyncio
async def test_day1_missing_tier():
    """Missing tier dates produce empty tiers list."""
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {}
    repo.fetch_sessions.return_value = {}
    repo.fetch_attendees_with_dates.return_value = []

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    assert len(result.tiers) == 0


@pytest.mark.asyncio
async def test_day1_with_only_the_aid_deadline_is_unconfigured():
    """A season holding only the aid deadline row has no phase dates: Day 1 is unconfigured."""
    from types import SimpleNamespace

    from api.services.metrics_repository import MetricsRepository

    mock_pb = MagicMock()
    mock_pb.collection.return_value.get_full_list.return_value = [
        SimpleNamespace(config_key="aid_application_deadline", value="2027-03-01"),
    ]
    repo = MetricsRepository(mock_pb)
    repo.fetch_sessions = AsyncMock(return_value={})  # type: ignore[method-assign]
    repo.fetch_attendees_with_dates = AsyncMock(return_value=[])  # type: ignore[method-assign]

    result = await Day1Service(repo)._count_year(2027)

    assert result == []
    repo.fetch_sessions.assert_not_called()


@pytest.mark.asyncio
async def test_day1_skips_missing_effective_date():
    """Attendees without effective_date are skipped."""
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        _make_attendee(session_cm_id=1001, effective_date=""),
        _make_attendee(session_cm_id=1001, effective_date="2025-11-12"),
    ]

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    assert priority_tier.total.count == 1


@pytest.mark.asyncio
async def test_day1_ignores_enrollment_date():
    """enrollment_date (sync timestamp) does not affect Day 1 counting."""
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        # effective_date matches tier, but enrollment_date is months later (sync time)
        _make_attendee(
            session_cm_id=1001,
            effective_date="2025-11-12",
            enrollment_date="2026-02-05 20:21:10.508Z",
        ),
        # effective_date is outside the tier's two days, but enrollment_date falls on
        # the tier date. (Was 11-13 until decision 45 made the next day count.)
        _make_attendee(
            session_cm_id=1001,
            effective_date="2025-11-11",
            enrollment_date="2025-11-12T18:00:00.000Z",
        ),
    ]

    service = Day1Service(repo)
    result = await service.get_day1(2026)

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    # Only first attendee should count (effective_date matches)
    assert priority_tier.total.count == 1


# ============================================================================
# session_types filter tests
# ============================================================================


def _make_repo_with_mixed_sessions() -> AsyncMock:
    """Repo with main, quest, and scit sessions all having attendees on 2025-11-12."""
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
    }
    repo.fetch_sessions.return_value = {
        1001: _make_session(1001, "main"),
        1002: _make_session(1002, "quest"),
        1003: _make_session(1003, "scit"),
    }
    repo.fetch_attendees_with_dates.return_value = [
        # 2 main attendees
        _make_attendee(session_cm_id=1001, session_type="main", effective_date="2025-11-12"),
        _make_attendee(session_cm_id=1001, session_type="main", effective_date="2025-11-12"),
        # 1 quest attendee
        _make_attendee(session_cm_id=1002, session_type="quest", effective_date="2025-11-12"),
        # 1 scit (teen) attendee
        _make_attendee(session_cm_id=1003, session_type="scit", effective_date="2025-11-12"),
    ]
    return repo


@pytest.mark.asyncio
async def test_day1_session_types_none_returns_existing_behavior():
    """session_types=None preserves existing behavior.

    With session_types=None, the existing code processes all attendees but only
    counts those in AT_CAMP_TYPES (main, embedded, ag) or QUEST_TYPES (quest).
    The scit attendee is on the tier date but falls into neither bucket, so
    None returns 3 (2 main + 1 quest), not 4.  This test documents and protects
    that contract: adding session_types must not change the None path.
    """
    repo = _make_repo_with_mixed_sessions()
    service = Day1Service(repo)
    result = await service.get_day1(2026)

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    # 2 main (at_camp) + 1 quest; scit is not bucketed so not counted
    assert priority_tier.total.count == 3


@pytest.mark.asyncio
async def test_day1_session_types_main_only():
    """session_types=['main'] restricts to main-session attendees only."""
    repo = _make_repo_with_mixed_sessions()
    service = Day1Service(repo)
    result = await service.get_day1(2026, session_types=["main"])

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    # Only the 2 main attendees pass the filter; quest + scit are excluded
    assert priority_tier.total.count == 2
    assert priority_tier.total.count < 3  # fewer than unfiltered


@pytest.mark.asyncio
async def test_day1_session_types_main_and_quest():
    """session_types=['main', 'quest'] counts main and quest but excludes scit."""
    repo = _make_repo_with_mixed_sessions()
    service = Day1Service(repo)
    result = await service.get_day1(2026, session_types=["main", "quest"])

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    # 2 main + 1 quest = 3; scit is excluded by the filter
    assert priority_tier.total.count == 3


@pytest.mark.asyncio
async def test_day1_session_types_quest_only():
    """session_types=['quest'] restricts to quest-session attendees only."""
    repo = _make_repo_with_mixed_sessions()
    service = Day1Service(repo)
    result = await service.get_day1(2026, session_types=["quest"])

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    # Only the 1 quest attendee passes the filter
    assert priority_tier.total.count == 1
    assert priority_tier.total.count < 3  # fewer than unfiltered (None = 3)


@pytest.mark.asyncio
async def test_day1_session_types_scit_only_counts_teens():
    """session_types=['scit'] counts the teen attendee in a dedicated 'teen' bucket.

    Regression guard: previously scit/tli fell through both AT_CAMP_TYPES and
    QUEST_TYPES, so any teen-only filter silently returned a total of 0.
    """
    repo = _make_repo_with_mixed_sessions()
    service = Day1Service(repo)
    result = await service.get_day1(2026, session_types=["scit"])

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    teen = next(c for c in priority_tier.categories if c.category == "teen")
    assert teen.count == 1
    assert priority_tier.total.count == 1


@pytest.mark.asyncio
async def test_day1_session_types_all_including_teens():
    """A filter covering camp + quest + teen counts all three buckets."""
    repo = _make_repo_with_mixed_sessions()
    service = Day1Service(repo)
    result = await service.get_day1(2026, session_types=["main", "embedded", "ag", "quest", "scit", "tli"])

    priority_tier = next(t for t in result.tiers if t.tier == "priority")
    at_camp = next(c for c in priority_tier.categories if c.category == "at_camp")
    quest = next(c for c in priority_tier.categories if c.category == "quest")
    teen = next(c for c in priority_tier.categories if c.category == "teen")
    assert at_camp.count == 2
    assert quest.count == 1
    assert teen.count == 1
    # 2 main + 1 quest + 1 scit
    assert priority_tier.total.count == 4


# ============================================================================
# Session resolver scoping (#3208): single session, duration, summer window
# ============================================================================

_REG_DATES = {"priority_reg_date": "2025-11-12"}
_DAY1 = "2025-11-12"
_SUMMER_TYPES = ["main", "embedded", "ag", "quest"]


def _repo_by_year(
    sessions_by_year: dict[int, dict[int, Any]],
    attendees_by_year: dict[int, list[Any]],
    lineage_rows: tuple[LineageRow, ...] = (),
) -> AsyncMock:
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = _REG_DATES
    wire_session_lineages(repo, sessions_by_year, lineage_rows)

    async def _sessions(year, *_a, **_k):
        return sessions_by_year.get(year, {})

    async def _attendees(year, *_a, **_k):
        return attendees_by_year.get(year, [])

    repo.fetch_sessions.side_effect = _sessions
    repo.fetch_attendees_with_dates.side_effect = _attendees
    return repo


def _att(cm_id: int, stype: str = "main") -> MagicMock:
    return _make_attendee(session_cm_id=cm_id, session_type=stype, effective_date=_DAY1)


def _total(result: Any, which: str = "current") -> int:
    tiers = result.tiers if which == "current" else result.prior_years[0 if which == "prior1" else 1].tiers
    count: int = next(t for t in tiers if t.tier == "priority").total.count
    return count


@pytest.mark.asyncio
async def test_single_session_pick_counts_only_that_session_and_its_ag():
    sessions = {
        1001: _make_session(1001, "main", name="Session 2"),
        1101: _make_session(1101, "ag", name="AG 2", parent_id=1001),
        1002: _make_session(1002, "main", name="Session 3"),
    }
    atts = [_att(1001)] * 2 + [_att(1101, "ag")] + [_att(1002)] * 3
    repo = _repo_by_year({2026: sessions, 2025: sessions}, {2026: atts, 2025: [_att(1001)] + [_att(1002)] * 4})
    result = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, session_cm_id=1001)

    assert _total(result) == 3  # 2 in Session 2 + 1 in its AG cabin
    assert _total(result, "prior1") == 1  # same session last year, not the whole summer


@pytest.mark.asyncio
async def test_renamed_session_matches_prior_years_through_its_lineage_row():
    """The picked session is this year's (2026); a lineage row ties its new id to the earlier one (session lineages
    PR2: the alias list is gone). 2025 keeps the 2024 id, so it inherits the key with no row of its own."""
    cur = {1000802: _make_session(1000802, "embedded", name="Taste of Camp 1"), 1002: _make_session(1002, "main")}
    prior = {1000103: _make_session(1000103, "embedded", name="Taste of Camp"), 1002: _make_session(1002, "main")}
    repo = _repo_by_year(
        {2026: cur, 2025: prior, 2024: prior},
        {
            2026: [_att(1000802, "embedded")] * 2 + [_att(1002)],
            2025: [_att(1000103, "embedded")] * 3 + [_att(1002)] * 5,
            2024: [_att(1000103, "embedded")] * 4,
        },
        (LineageRow(2024, 1000103, "SUM:taste"), LineageRow(2026, 1000802, "SUM:taste")),
    )
    result = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, session_cm_id=1000802)

    assert _total(result) == 2
    assert _total(result, "prior1") == 3
    assert _total(result, "prior2") == 4


@pytest.mark.asyncio
async def test_a_new_id_with_last_years_name_and_no_lineage_row_is_a_new_session():
    """The exact-name fallback is gone (session lineages PR2): an unreviewed new id reads as new, 0 last year."""
    cur = {9100031: _make_session(9100031, "main", name="Session B")}
    prior = {9100030: _make_session(9100030, "main", name="Session B")}
    repo = _repo_by_year({2026: cur, 2025: prior}, {2026: [_att(9100031)], 2025: [_att(9100030)] * 4})
    result = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, session_cm_id=9100031)

    assert _total(result) == 1
    assert _total(result, "prior1") == 0


@pytest.mark.asyncio
async def test_pick_with_no_match_in_prior_year_counts_zero_not_whole_summer():
    cur = {1000802: _make_session(1000802, "embedded", name="Taste of Camp 1"), 1002: _make_session(1002, "main")}
    prior = {1002: _make_session(1002, "main")}
    repo = _repo_by_year({2026: cur, 2025: prior}, {2026: [_att(1000802, "embedded")], 2025: [_att(1002)] * 5})
    result = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, session_cm_id=1000802)

    assert _total(result) == 1
    assert _total(result, "prior1") == 0


@pytest.mark.asyncio
async def test_offseason_teen_sessions_excluded_by_summer_window():
    sessions = {
        1001: _make_session(1001, "main"),
        1301: _make_session(1301, "scit", name="CIT Summer", start_date="2026-06-25", end_date="2026-07-20"),
        1302: _make_session(1302, "scit", name="Family Camp 5 CIT", start_date="2026-09-04", end_date="2026-09-07"),
    }
    atts = [_att(1301, "scit")] * 2 + [_att(1302, "scit")] * 7
    repo = _repo_by_year({2026: sessions}, {2026: atts})
    result = await Day1Service(repo).get_day1(2026, session_types=["scit", "tli"])

    priority = next(t for t in result.tiers if t.tier == "priority")
    teen = next(c for c in priority.categories if c.category == "teen")
    assert teen.count == 2


@pytest.mark.asyncio
async def test_duration_pick_scopes_day1():
    sessions = {
        1001: _make_session(1001, "main", start_date="2026-06-21", end_date="2026-06-27"),  # 1-week
        1002: _make_session(1002, "main", start_date="2026-06-28", end_date="2026-07-18"),  # 3-week
    }
    atts = [_att(1001)] * 2 + [_att(1002)] * 5
    repo = _repo_by_year({2026: sessions}, {2026: atts})
    result = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, duration="1-week")

    assert _total(result) == 2


@pytest.mark.asyncio
async def test_duration_only_request_counts_the_teens_its_scope_includes():
    """A duration with no session_types scopes to every summer type, teens included,
    so the teens in that scope are counted rather than silently dropped."""
    sessions = {
        1001: _make_session(1001, "main", start_date="2026-06-21", end_date="2026-06-27"),  # 1-week
        1301: _make_session(1301, "scit", name="CIT Week", start_date="2026-06-21", end_date="2026-06-27"),
    }
    atts = [_att(1001)] * 2 + [_att(1301, "scit")] * 3
    repo = _repo_by_year({2026: sessions}, {2026: atts})
    result = await Day1Service(repo).get_day1(2026, duration="1-week")

    priority = next(t for t in result.tiers if t.tier == "priority")
    teen = next(c for c in priority.categories if c.category == "teen")
    assert teen.count == 3
    assert _total(result) == 5


@pytest.mark.asyncio
async def test_day1_summer_numbers_unchanged_by_family_adult_and_bmitzvah_sessions():
    """Family Camp / adult / B*Mitzvah / Hebrew never fold into summer Day 1 (#2435)."""
    base = {1001: _make_session(1001, "main", name="Session 2"), 1002: _make_session(1002, "quest")}
    extra = {
        1401: _make_session(1401, "family", name="Session 2"),  # same name as a summer session
        1402: _make_session(1402, "adult"),
        1403: _make_session(1403, "bmitzvah"),
        1404: _make_session(1404, "hebrew"),
    }
    summer_atts = [_att(1001)] * 2 + [_att(1002, "quest")]
    other_atts = [_att(1401, "family")] * 4 + [_att(1402, "adult")] * 3 + [_att(1403, "bmitzvah"), _att(1404, "hebrew")]

    async def run(with_extra: bool, **kw: Any) -> Any:
        sessions = {**base, **(extra if with_extra else {})}
        atts = summer_atts + (other_atts if with_extra else [])
        repo = _repo_by_year({2026: sessions, 2025: sessions}, {2026: atts, 2025: atts})
        return await Day1Service(repo).get_day1(2026, **kw)

    for kw in (
        {},
        {"session_types": _SUMMER_TYPES},
        {"session_types": _SUMMER_TYPES, "session_cm_id": 1001},
        {"session_types": ["family", "adult"]},
    ):
        plain, mixed = await run(False, **kw), await run(True, **kw)
        assert mixed.model_dump() == plain.model_dump(), kw


# ============================================================================
# Only the programs in scope are listed (a row outside the picked scope read as "0 sign-ups")
# ============================================================================


def _categories(result: Any, which: str = "current") -> dict[str, int]:
    tiers = result.tiers if which == "current" else result.prior_years[0 if which == "prior1" else 1].tiers
    return {c.category: c.count for c in next(t for t in tiers if t.tier == "priority").categories}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("session_types", "expected"),
    [
        (["main", "embedded", "ag"], {"at_camp": 2}),
        (["quest"], {"quest": 1}),
        (["scit", "tli"], {"teen": 1}),
        (["tli"], {"teen": 0}),
        (["main", "embedded", "ag", "quest"], {"at_camp": 2, "quest": 1}),
        (["main", "embedded", "ag", "quest", "scit", "tli"], {"at_camp": 2, "quest": 1, "teen": 1}),
        (None, {"at_camp": 2, "quest": 1}),
    ],
)
async def test_only_the_picked_programs_are_listed(session_types: list[str] | None, expected: dict[str, int]) -> None:
    result = await Day1Service(_make_repo_with_mixed_sessions()).get_day1(2026, session_types=session_types)

    for which in ("current", "prior1", "prior2"):
        assert _categories(result, which) == expected, which


@pytest.mark.asyncio
async def test_a_program_in_scope_with_no_sign_ups_still_reads_zero():
    repo = _repo_by_year({2026: {1001: _make_session(1001, "main")}}, {2026: [_att(1001)]})
    result = await Day1Service(repo).get_day1(2026, session_types=[*_SUMMER_TYPES, "scit", "tli"])

    assert _categories(result) == {"at_camp": 1, "quest": 0, "teen": 0}


@pytest.mark.asyncio
async def test_a_picked_session_lists_only_its_own_program():
    """The picker sends every summer type with a single session, so the types alone cannot say what is in scope."""
    sessions = {1001: _make_session(1001, "main"), 1002: _make_session(1002, "quest")}
    repo = _repo_by_year({2026: sessions, 2025: sessions}, {2026: [_att(1001), _att(1002, "quest")]})

    camp = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, session_cm_id=1001)
    quest = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, session_cm_id=1002)

    assert _categories(camp) == {"at_camp": 1}
    assert _categories(quest) == {"quest": 1}
    assert _categories(quest, "prior1") == {"quest": 0}
    # 2024 ran neither session: its columns still carry the picked program's row, at 0.
    assert _categories(quest, "prior2") == {"quest": 0}


@pytest.mark.asyncio
async def test_a_duration_lists_only_programs_with_a_session_that_long():
    sessions = {
        1001: _make_session(1001, "main", start_date="2026-06-21", end_date="2026-06-27"),  # 1-week
        1002: _make_session(1002, "quest", start_date="2026-06-28", end_date="2026-07-18"),  # 3-week
        1301: _make_session(1301, "scit", start_date="2026-06-21", end_date="2026-06-27"),  # 1-week, no sign-ups
    }
    repo = _repo_by_year({2026: sessions}, {2026: [_att(1001), _att(1002, "quest")]})
    types = [*_SUMMER_TYPES, "scit", "tli"]

    one_week = await Day1Service(repo).get_day1(2026, session_types=types, duration="1-week")
    three_week = await Day1Service(repo).get_day1(2026, session_types=types, duration="3-week")

    assert _categories(one_week) == {"at_camp": 1, "teen": 0}
    assert _categories(three_week) == {"quest": 1}


@pytest.mark.asyncio
async def test_a_program_only_a_prior_year_ran_at_that_length_is_listed_in_every_year():
    """The table has one set of rows for all its years, so a program any of them ran is a row in each."""
    this_year = {1001: _make_session(1001, "main", start_date="2026-06-21", end_date="2026-06-27")}
    last_year = {
        1001: _make_session(1001, "main", start_date="2025-06-22", end_date="2025-06-28"),
        1002: _make_session(1002, "quest", start_date="2025-06-22", end_date="2025-06-28"),
    }
    repo = _repo_by_year({2026: this_year, 2025: last_year}, {2026: [_att(1001)], 2025: [_att(1002, "quest")] * 3})
    result = await Day1Service(repo).get_day1(2026, session_types=_SUMMER_TYPES, duration="1-week")

    assert _categories(result) == {"at_camp": 1, "quest": 0}
    assert _categories(result, "prior1") == {"at_camp": 0, "quest": 3}


def _three_phase_repo() -> AsyncMock:
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = {
        "priority_reg_date": "2025-11-12",
        "early_reg_date": "2025-11-19",
        "open_reg_date": "2025-12-03",
    }
    repo.fetch_sessions.return_value = {1001: _make_session(1001, "main")}
    repo.fetch_attendees_with_dates.return_value = [
        _make_attendee(session_cm_id=1001, effective_date="2025-11-19"),
    ]
    return repo


@pytest.mark.asyncio
async def test_opening_day_flags_only_this_years_phase_opening_today():
    """Ruling 4 (owner, 2026-10-14): on a phase's opening day (day 0 only) this year holds just
    that day until the next morning's sync, so the page reads "updates tomorrow". The server
    flags that tier; prior years are complete and never flagged, even on the same date.
    """
    result = await Day1Service(_three_phase_repo()).get_day1(2026, today=date(2025, 11, 19))

    assert {t.tier: t.opening_day for t in result.tiers} == {
        "priority": False,
        "early": True,
        "open": False,
    }
    for prior in result.prior_years:
        assert not any(t.opening_day for t in prior.tiers), prior.year


@pytest.mark.asyncio
async def test_opening_day_is_day_0_only_not_the_second_day():
    """The next day's sync brings day 0 in, so the second day reads normally (ruling 4)."""
    for today in (date(2025, 11, 20), date(2025, 11, 18), date(2026, 1, 15)):
        result = await Day1Service(_three_phase_repo()).get_day1(2026, today=today)
        assert not any(t.opening_day for t in result.tiers), today
