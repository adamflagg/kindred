"""LodgingRosterService assembly rules.

Domain facts these tests pin down:
  * Family camp enrols only CHILDREN, so a party is a household and its
    adults come from family_camp_adults.
  * Adult weekends enrol individuals, so a party is a person.
  * Container units are in the payload; a SPLIT one never counts on its own
    row. A COMBINED one counts at its own `sleeps` PLUS every leaf beneath
    it -- `sleeps` on a container is a DELTA over its rooms, never a
    whole-house total (owner ruling, kindred#2041).
  * sleeps = 0 is UNKNOWN on a leaf, so it is neither summed nor rendered.
    On a container it is a legitimate zero delta (no measured common space)
    and does not block totalling its rooms.
  * Staff-reserved units stay visible but are excluded from availability.
  * The share layer is READ from ingest-derived columns, never re-parsed.

Records are SimpleNamespace, not MagicMock, deliberately. A MagicMock
auto-creates every attribute that is read, so `_b(registration, "needs_power")`
against a fixture that never set it would return True and the flag assertions
below would pass without the service doing anything. A namespace raises the
same AttributeError a real record would, so getattr defaults are exercised.
"""

import logging
from collections.abc import Iterator
from datetime import UTC, date, datetime
from types import SimpleNamespace
from typing import Any, ClassVar, cast
from unittest.mock import AsyncMock, MagicMock, call, patch

import pytest

from api.schemas.lodging import AccessibilityFlagSummary, LodgingUnitSummary, RosterCounts
from api.services.jotform_bunking import JotformBunkingRows
from api.services.lodging_repository import RequestValueRow
from api.services.lodging_roster_service import (
    LodgingRosterService,
    OwnWriteIn,
    SessionNotFoundError,
    _BathroomIndex,
    _effective_sleeps,
    _or_flags,
    _party_child,
    _resolve_family_availability,
    _resolve_write_in_covers,
    write_in_covers,
)

# The boards below are 2026's, and most fixtures carry an age with no birthdate: what this season's board shows. From
# January 1, 2027 that would be a past season, whose ages come from birthdates (kindred#2819), so the clock stands still.
THIS_SEASON = datetime(2026, 8, 1, 19, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _in_the_2026_season() -> Iterator[None]:
    with patch("bunking.camp_time._utcnow", return_value=THIS_SEASON):
        yield


def _rec(**kwargs: Any) -> SimpleNamespace:
    return SimpleNamespace(**kwargs)


def _unit(
    pb_id: str,
    code: str,
    name: str,
    *,
    sleeps: int = 0,
    is_container: bool = False,
    inventory_class: str = "family_pool",
    # The registry season. `lodging_units` is year-scoped (1500000141) and
    # holds 2026 only on the snapshot; kindred#2332's naming resolver reads
    # the column to find the LATEST season, so it has to be on the fixture.
    year: int = 2026,
    is_active: bool = True,
    is_confirmed: bool = True,
    bathroom: str = "none",
    bathroom_group: str = "",
    map_x: float | None = 0.5,
    map_y: float | None = 0.5,
    default_combined: bool = False,
    parent_unit: str = "",
    shareability: str = "",
    has_power: bool = False,
    has_ac: bool = False,
    has_fridge: bool = False,
    # NARROWS `has_fridge` and can never contradict it (owner ruling,
    # kindred#2224): a shared fridge IS a fridge. No production
    # unit carries shared without the parent.
    has_shared_fridge: bool = False,
    has_heat: bool = False,
    is_weatherized: bool = False,
    # THREE-VALUE select, not a bool (migration 1500000131): "yes" / "no" /
    # "partial", and blank = NOT ASSESSED. A bool read of it reports 0
    # and erases every staff assessment, which is the trap kindred#2438
    # exists to undo -- so the fixture default is the blank string, exactly as
    # most production rows are.
    has_ramp: str = "",
    # THE COLUMN THE STEP-FREE GRADE IS RESOLVED FROM since kindred#2327.
    # `has_ramp` above is kept STORED as provenance for the staff ramp
    # assessments and is no longer graded from: `is_accessible` is a STRICT
    # SUBSET of `has_ramp = 'yes'`, so it can only ever narrow a ramp assessment
    # and never promise access one denies. Measurement:
    # `docs/reference/lodging-registry.md` § "Step-free grades from
    # `is_accessible`".
    is_accessible: bool = False,
    # False builds the fixture's default area (honouring `area_sort_order`);
    # True resolves the expanded `area` relation to None -- the missing-area
    # case.
    area_missing: bool = False,
    area_sort_order: int = 1,
    # A PocketBase JSON column added after rows existed: null, a list, or the
    # list's raw string (kindred#2858).
    beds: Any = None,
) -> SimpleNamespace:
    return _rec(
        id=pb_id,
        code=code,
        name=name,
        year=year,
        sleeps=sleeps,
        is_container=is_container,
        inventory_class=inventory_class,
        is_active=is_active,
        is_confirmed=is_confirmed,
        bathroom=bathroom,
        bathroom_group=bathroom_group,
        near_bathhouse=False,
        has_power=has_power,
        has_ac=has_ac,
        has_fridge=has_fridge,
        has_shared_fridge=has_shared_fridge,
        has_heat=has_heat,
        is_weatherized=is_weatherized,
        has_ramp=has_ramp,
        is_accessible=is_accessible,
        map_x=map_x,
        map_y=map_y,
        default_combined=default_combined,
        parent_unit=parent_unit,
        # Blank by default: the migration leaves an unclassifiable row empty
        # rather than guessing, so "" is a state the service really sees.
        shareability=shareability,
        beds=beds,
        expand={"area": None if area_missing else _rec(code="RIDGE", name="Ridge Side", sort_order=area_sort_order)},
    )


def _summary(code: str, **kwargs: Any) -> LodgingUnitSummary:
    """A typed `LodgingUnitSummary` double, keyed off its registry code.

    MODULE LEVEL, and shared: `TestWriteInCovers` owned this as a staticmethod
    until kindred#2503 needed the same double from the availability resolver's
    own class. One definition, two callers -- a copy is two fixtures free to
    drift about what a unit looks like.

    Named `_summary` rather than `_unit`, which is already taken above by the
    RAW-RECORD fixture of an entirely different shape (a `SimpleNamespace`
    standing in for a PocketBase row, not a parsed summary).

    ACTIVE by default, unlike the schema, and that is not a convenience.
    `_effective_sleeps` totals a combined container over its ACTIVE leaves
    only, so a double left at the schema's `is_active = False` gives every
    whole-house fixture a capacity of `None` -- "nobody measured this house" --
    and the arithmetic under test never runs. A retired room is the exception
    a test should have to ask for.
    """
    kwargs.setdefault("is_active", True)
    return LodgingUnitSummary(unit_id=f"id-{code}", code=code, name=code.title(), **kwargs)


def _written(units: list[LodgingUnitSummary], *codes: str) -> dict[str, list[OwnWriteIn]]:
    """The `lodging_write_ins` rows, indexed the way the walk is handed them.

    WHICH UNITS HOLD A WRITE-IN IS AN INPUT since kindred#2382, not a value
    read off the summary. It used to be `family_available_override is
    False`, which was the only spelling occupancy had while it shared one
    boolean with the staff<->family role; the two are separate tables now,
    so the walk is given the occupancy source directly.

    ONE ROW PER NAMED UNIT, read off that unit's own double. This was
    `_written_ids(*codes) -> frozenset[str]`, which carried no row at all
    because the cover walk read the occupant off `LodgingUnitSummary`'s flat
    fields -- the singular assumption the multi-row change removes. The
    double's `occupant_name` / `reason` / `party_size` still SAY what the row
    holds, so the fixture reads exactly as it did; a test that wants TWO rows
    on one unit builds the mapping itself, as `TestTwoWriteInRowsOnOneUnit`
    does through the repository fixture.

    `note`, not `reason`: the column is `note` and the API surfaces it as
    `reason` (1500000118). `OwnWriteIn` is the column side of that
    translation, `LodgingUnitSummary` the API side.
    """
    by_code = {unit.code: unit for unit in units}
    return {
        by_code[code].unit_id: [
            OwnWriteIn(
                occupant_name=by_code[code].occupant_name,
                note=by_code[code].reason,
                party_size=by_code[code].party_size,
            )
        ]
        for code in codes
    }


def _repo(**overrides: Any) -> MagicMock:
    """A repository mock with empty defaults; override only what a test needs."""
    repo = MagicMock()
    defaults: dict[str, Any] = {
        "fetch_weekend_sessions": [],
        # CampMinder's empty second copies of a weekend, and which of them hold something after all. Most seasons
        # have none.
        "fetch_holder_cm_ids": frozenset(),
        "fetch_weekends_in_use": frozenset(),
        # The staff-owned cancelled flag (kindred#2092), keyed by CampMinder
        # session id. EMPTY is the honest default: the migration seeds
        # nothing, so absence of a row means active.
        "fetch_session_statuses": {},
        # Successful runs of the housing-freshness job for the year, newest
        # first (kindred#2617). EMPTY is the honest default: a deployment with
        # no recorded run must show no timestamp, and every test that does not
        # set this up asserts against that silence.
        "fetch_session_scoped_sync_ends": [],
        "fetch_session": None,
        "fetch_units": [],
        "fetch_availability": [],
        # Write-in OCCUPANCY, split out of `lodging_availability` by
        # kindred#2382. Empty by default -- most weekends have no write-in at
        # all, and that must be the shape the board sees.
        "fetch_write_ins": [],
        # The scenario half of the same split (kindred#2382, PR 3). A request
        # naming a scenario reads THIS instead of `fetch_write_ins` and
        # REPLACES it -- see TestAScenariosWriteInsReplaceTheLiveOnes. Empty by
        # default for the same reason its live sibling is.
        "fetch_draft_write_ins": [],
        "fetch_assignments": [],
        # The scenario layer. Only read when a scenario is asked for, which is
        # itself asserted below -- no scenario must cost no extra fetches.
        "fetch_draft_assignments": [],
        # A container's draw-level override, at a scenario or at the
        # weekend. UNLIKE the draft placements above, this is now read
        # unconditionally (1500000140) -- the mirror gets the weekend-level
        # tier instead of skipping the round trip. See TestSlotMergeTiers.
        "fetch_slot_merges": [],
        "fetch_attendees_for_session": [],
        # OD-52: the paired Adult Reg session's adults. Empty by default --
        # most weekends have none, and an adult weekend must never read it.
        "fetch_adult_reg_attendees": [],
        "fetch_households": {},
        # The kindred#2143 fallback: a fresh attendee can name a household the
        # cached year snapshot above does not have yet. Empty by default so a
        # test that never sets it up fails loudly (AttributeError on a bare
        # dict, not a silently-invented MagicMock) if the service calls it
        # unexpectedly.
        "fetch_households_by_ids": {},
        "fetch_prior_household_cm_ids": set(),
        # kindred#2075: last year's staff-written cabin string, keyed by
        # household CampMinder id. Empty by default -- most families have no
        # prior-year cabin, and that must be the shape the card sees.
        "fetch_cabin_assignments_by_household_cm_id": {},
        # kindred#2767 (folding in the FC5 staff report): households with an
        # ENROLLED family attendee in one year. The family card's last-year
        # cabin needs this behind it. EMPTY is the honest default: a cabin
        # string with no attendance is exactly the stale value it screens out.
        "fetch_family_enrolled_household_cm_ids": set(),
        # kindred#2767's adult cohort reads. Empty by default: most guests
        # have no prior adult weekend, and no cabin value is keyed yet.
        "fetch_prior_adult_person_cm_ids": set(),
        "fetch_prior_adult_reg_person_cm_ids": set(),
        "fetch_adult_weekend_attendees": [],
        "fetch_adult_cabin_values": [],
        # kindred#2766: an adult guest's own housing-need answers, the four
        # allowlisted fields. Empty by default -- no answers must read as no
        # needs, which is the honest shape for a guest who skipped them.
        "fetch_adult_need_values": [],
        # kindred#2759: the year's Jotform rows. EMPTY by default -- a
        # bunking.manage caller on an adult weekend with no pull yet sees every
        # guest as "no form"; a caller without it must never trigger this read.
        "fetch_jotform_bunking_rows": JotformBunkingRows(forms=[], submissions=[], answers=[]),
        # The per-person journey reads. The roster must NEVER call these --
        # see TestAdultGuestCardLine2 -- and a bare MagicMock would make that
        # assertion vacuous.
        "fetch_person_cabin_values": [],
        "fetch_person_adult_attendees": [],
        # kindred#2775's live CampMinder-layer reads. Empty by default: a
        # board year with no live row keeps today's rendering, never blank.
        "fetch_live_assignments": [],
        "fetch_household_live_assignments": [],
        "fetch_family_enrolled_attendees": [],
        # DELIBERATELY still here, though both repository methods are gone
        # (kindred#3007, owner ruling 2026-12-17): the season-wide family-name
        # reads named a family from children enrolled in OTHER sessions. The
        # guard tests in TestFamilyNameIsTheWeekendsChildren and the journey's
        # assert they are never awaited, which a bare MagicMock would pass
        # vacuously.
        "fetch_family_name_enrollments": [],
        "fetch_household_family_name_enrollments": [],
        # kindred#2073's three cross-year reads, for ONE household. Empty by
        # default -- a first-time family is the shape the journey must handle,
        # and a bare MagicMock would return an un-awaitable attribute instead
        # of failing where the mistake is.
        "fetch_household_family_attendees": [],
        "fetch_household_adults_by_year": {},
        "fetch_household_registration_cabins": {},
        "fetch_family_camp_adults": {},
        "fetch_family_camp_registrations": {},
        # kindred#2330: the RAW per-field, per-child request answers, keyed by
        # household PB id. Empty by default -- almost a third of rostered 2026
        # households have no free-text signal at all, and that must be the
        # shape the panel sees.
        "fetch_request_text_values": {},
        "fetch_family_camp_medical": {},
        # The medical read takes one household, not the whole-year maps above.
        "fetch_household_by_cm_id": None,
        "fetch_medical_for_household": None,
        "count_open_unresolved_aliases": 0,
        # kindred#2332's registry read and kindred#2762's list. EMPTY is
        # the honest default and the one that keeps every other test in this
        # file meaningful: an empty registry resolves nothing, so a raw cabin
        # string travels through unchanged, which is exactly what a fresh
        # deployment does.
        "fetch_all_units": [],
        "fetch_name_meanings": [],
        # DELIBERATELY still here, though the repository method is gone: the
        # tests that pin the roster no longer asking for this count need an
        # attribute to run `assert_not_called()` against. A bare MagicMock
        # would invent one on access and pass no matter what, which is the
        # failure mode those tests exist to rule out.
        "count_unconfirmed_units": 0,
        # Same reason, same shape. 1500000135 deleted availability's scenario
        # dimension and this repository method with it, but the guard tests
        # that stop the overlay being REINTRODUCED assert `await_count == 0`
        # against it -- and on a bare MagicMock that assertion is vacuous,
        # because the attribute springs into existence on access with a fresh
        # count of 0. Deleting this line would leave those tests passing
        # against an implementation that reads the overlay twice.
        "fetch_scenario_availability": [],
        # Session lineages PR7: the resolver's two reads, on the adult and live-housing family paths. EMPTY is the
        # honest default (a deployment with no lineage file) and keeps the bare-id preference. Without them a bare
        # MagicMock is un-awaitable, the load degrades silently, and every board test would run the failure path.
        "fetch_session_lineage_rows": [],
        "fetch_lineage_sessions": [],
    }
    defaults.update(overrides)
    for method, value in defaults.items():
        setattr(repo, method, AsyncMock(return_value=value))
    lines = defaults["fetch_name_meanings"]
    repo.fetch_name_meanings = AsyncMock(side_effect=lambda year: [line for line in lines if line.year == year])
    return repo


FAMILY_SESSION = _rec(
    id="sess_1",
    cm_id=1000001,
    name="Family Camp 1",
    session_type="family",
    year=2026,
    start_date="2026-09-04",
    end_date="2026-09-07",
    sort_order=1,
)
ADULT_SESSION = _rec(
    id="sess_2",
    cm_id=1000002,
    name="Women's Weekend",
    session_type="adult",
    year=2026,
    start_date="2026-10-10",
    end_date="2026-10-12",
    sort_order=2,
)
# A SECOND family weekend, for the tests that need two of them in one year:
# per-weekend housing freshness (kindred#2617) only has anything to say when a
# run scoped to one weekend has to be told apart from a run covering another.
SECOND_FAMILY_SESSION = _rec(
    id="sess_3",
    cm_id=1000003,
    name="Family Camp 2",
    session_type="family",
    year=2026,
    start_date="2026-09-11",
    end_date="2026-09-14",
    sort_order=3,
)


def _household(pb_id: str = "hh_1", cm_id: int = 2000001, title: str = "The Johnson Family") -> SimpleNamespace:
    return _rec(id=pb_id, cm_id=cm_id, mailing_title=title, greeting="")


def _child(
    cm_id: int = 1000001,
    first: str = "Emma",
    last: str = "Johnson",
    age: float = 9,
    grade: int = 4,
    household_pb_id: str = "hh_1",
    birthdate: str = "",
    session: Any | None = None,
) -> SimpleNamespace:
    """An attendee row, `expand`ed the way `fetch_household_family_attendees`
    hands one back. `session` (kindred#2420) is the family-camp session THIS
    attendee row is enrolled in -- omitted by default because most fixtures
    here do not care, which is also the `as_of=None` / "keep the stored
    value" path every pre-existing journey fixture exercises.
    """
    person = _rec(
        cm_id=cm_id,
        first_name=first,
        last_name=last,
        preferred_name="",
        age=age,
        grade=grade,
        household=household_pb_id,
        # The bed-exemption input (kindred#2046). Blank by default because
        # most fixtures here do not care -- and a blank one must keep its
        # bed, which is itself pinned below.
        birthdate=birthdate,
    )
    expand: dict[str, Any] = {"person": person}
    if session is not None:
        expand["session"] = session
    return _rec(person_id=cm_id, expand=expand)


def _adult(
    adult_number: int = 1,
    name: str = "Olivia Johnson",
    first_name: str = "",
    last_name: str = "",
    relationship: str = "Parent",
) -> SimpleNamespace:
    return _rec(
        adult_number=adult_number,
        name=name,
        first_name=first_name,
        last_name=last_name,
        relationship_to_camper=relationship,
    )


class TestSessionLookup:
    @pytest.mark.asyncio
    async def test_unknown_session_raises_session_not_found(self) -> None:
        service = LodgingRosterService(_repo(fetch_session=None))
        with pytest.raises(SessionNotFoundError):
            await service.build_roster(2026, 9999999)

    @pytest.mark.asyncio
    async def test_list_sessions_maps_both_weekend_types(self) -> None:
        service = LodgingRosterService(_repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION]))

        result = await service.list_sessions(2026)

        assert result.year == 2026
        assert [s.session_cm_id for s in result.sessions] == [1000001, 1000002]
        assert [s.session_type for s in result.sessions] == ["family", "adult"]


class TestMaleOnlyWeekend:
    """kindred#2859: the Unplaced popout hides "Child under 2" on a male-only weekend.

    Read from CampMinder's session GenderID (0 Female, 1 Male, 2 coed), never
    the name. ONLY 1 is trusted: 0 is also the stored default for an unset
    number, so "female" cannot be told apart from "never set", and nothing
    here needs it.
    """

    @pytest.mark.asyncio
    async def test_gender_id_one_is_male_only(self) -> None:
        mens = _rec(**{**vars(ADULT_SESSION), "cm_id": 1000003, "name": "Men's Weekend", "gender_id": 1})
        womens = _rec(**{**vars(ADULT_SESSION), "gender_id": 0})
        coed = _rec(**{**vars(FAMILY_SESSION), "gender_id": 2})
        service = LodgingRosterService(_repo(fetch_weekend_sessions=[coed, womens, mens]))

        result = await service.list_sessions(2026)

        assert [s.male_only for s in result.sessions] == [False, False, True]

    @pytest.mark.asyncio
    async def test_a_row_without_gender_id_is_not_male_only(self) -> None:
        service = LodgingRosterService(_repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION]))

        result = await service.list_sessions(2026)

        assert [s.male_only for s in result.sessions] == [False, False]


class TestWeekendCancellation:
    """kindred#2092: a cancelled weekend is STAFF-OWNED data.

    CampMinder's Sessions API carries no status field, and neither derived
    rule the issue tried survived measurement -- "attendee rows exist but none
    are enrolled" fires on one owner-confirmed cancelled weekend and not on
    another, because a weekend cancelled before anyone registered is
    byte-identical to one that has not opened yet. So the flag is read from a
    table nothing syncs, and every weekend without a row is ACTIVE.

    BADGE, DO NOT HIDE: a cancelled weekend still holds lodging rows the sync
    deliberately cannot clean up (1500000124), and deep links to it must keep
    resolving, so it stays in both payloads.
    """

    @pytest.mark.asyncio
    async def test_a_weekend_with_no_status_row_is_active(self) -> None:
        service = LodgingRosterService(_repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION]))

        result = await service.list_sessions(2026)

        assert [s.status for s in result.sessions] == ["active", "active"]

    @pytest.mark.asyncio
    async def test_a_cancelled_weekend_is_reported_cancelled_and_still_listed(self) -> None:
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
                fetch_session_statuses={1000002: "cancelled"},
            )
        )

        result = await service.list_sessions(2026)

        assert [s.session_cm_id for s in result.sessions] == [1000001, 1000002]
        assert [s.status for s in result.sessions] == ["active", "cancelled"]

    @pytest.mark.asyncio
    async def test_an_unrecognised_stored_value_reads_as_active(self) -> None:
        """The select is widenable by decision (owner, 2026-08-07).

        Two values today, more later. A value this layer does not know must
        not be rendered as a cancellation -- saying a running weekend is
        cancelled is the one error that empties a board staff are working.
        """
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION],
                fetch_session_statuses={1000001: "closed_for_registration"},
            )
        )

        result = await service.list_sessions(2026)

        assert [s.status for s in result.sessions] == ["active"]

    @pytest.mark.asyncio
    async def test_a_status_row_for_another_weekend_does_not_leak(self) -> None:
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION],
                fetch_session_statuses={9999999: "cancelled"},
            )
        )

        result = await service.list_sessions(2026)

        assert [s.status for s in result.sessions] == ["active"]

    @pytest.mark.asyncio
    async def test_the_lander_summary_reports_the_same_status(self) -> None:
        """The lander reads `/summary`, not `/sessions`.

        Both build their identity block through `_session_summary`, so wiring
        only one of them is exactly the half-fix that would leave the badge
        invisible on the page it was asked for.
        """
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
                fetch_session_statuses={1000001: "cancelled"},
            )
        )

        summary = await service.build_summary(2026)

        assert [e.session.status for e in summary.weekends] == ["cancelled", "active"]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("page", ["list_sessions", "build_summary"])
    async def test_a_failed_status_read_is_no_list_of_running_weekends(self, page: str) -> None:
        """No row means active, so an empty answer for a read that failed showed a cancelled weekend as running."""
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])
        repo.fetch_session_statuses = AsyncMock(side_effect=RuntimeError("down"))

        with pytest.raises(ExceptionGroup) as raised:
            await getattr(LodgingRosterService(repo), page)(2026)

        assert [str(error) for error in raised.value.exceptions] == ["down"]

    @pytest.mark.asyncio
    async def test_a_failed_sync_time_leaves_only_the_time_blank(self) -> None:
        """It is no fact about the weekend, so it never takes the page with it."""
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_session_statuses={FAMILY_SESSION.cm_id: "cancelled"},
        )
        repo.fetch_session_scoped_sync_ends = AsyncMock(side_effect=RuntimeError("down"))
        service = LodgingRosterService(repo)

        listed = (await service.list_sessions(2026)).sessions[0]
        landed = (await service.build_summary(2026)).weekends[0].session

        assert [(w.status, w.housing_synced_at) for w in (listed, landed)] == [("cancelled", "")] * 2


class TestEmptyCopiesOfAWeekend:
    """CampMinder carried some weekends into the next season as empty copies. Both lists leave those out, by the marks
    Forecast and Manage > Registration read (`holder_ids`)."""

    @staticmethod
    async def _listed(repo: MagicMock) -> tuple[list[int], list[int]]:
        service = LodgingRosterService(repo)
        sessions = (await service.list_sessions(2026)).sessions
        weekends = (await service.build_summary(2026)).weekends
        return [s.session_cm_id for s in sessions], [w.session.session_cm_id for w in weekends]

    @pytest.mark.asyncio
    async def test_a_marked_copy_is_on_neither_list(self) -> None:
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
            fetch_holder_cm_ids=frozenset({FAMILY_SESSION.cm_id}),
        )
        assert await self._listed(repo) == ([ADULT_SESSION.cm_id], [ADULT_SESSION.cm_id])
        # Nothing is read for a weekend that is not on the page.
        assert {c.args[1] for c in repo.fetch_availability.await_args_list} == {ADULT_SESSION.cm_id}

    @pytest.mark.asyncio
    async def test_a_marked_weekend_with_a_sign_up_or_a_cabin_row_stays(self) -> None:
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
            fetch_holder_cm_ids=frozenset({FAMILY_SESSION.cm_id, ADULT_SESSION.cm_id, 7}),
            fetch_weekends_in_use=frozenset({FAMILY_SESSION.cm_id}),
        )
        assert await self._listed(repo) == ([FAMILY_SESSION.cm_id], [FAMILY_SESSION.cm_id])
        # Only the marked weekends are asked about, not the season's other marked sessions.
        repo.fetch_weekends_in_use.assert_awaited_with(2026, {FAMILY_SESSION.cm_id, ADULT_SESSION.cm_id})

    @pytest.mark.asyncio
    async def test_a_cancelled_weekend_stays_marked_or_not(self) -> None:
        """Cancelled is staff's own word for a weekend (kindred#2092): the lists show it, greyed."""
        cancelled = {FAMILY_SESSION.cm_id: "cancelled", ADULT_SESSION.cm_id: "cancelled"}
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
            fetch_holder_cm_ids=frozenset({FAMILY_SESSION.cm_id}),
            fetch_session_statuses=cancelled,
        )
        both = [FAMILY_SESSION.cm_id, ADULT_SESSION.cm_id]
        assert await self._listed(repo) == (both, both)

    @pytest.mark.asyncio
    async def test_a_season_without_copies_reads_nothing_more(self) -> None:
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION], fetch_holder_cm_ids=frozenset({7}))
        assert await self._listed(repo) == ([FAMILY_SESSION.cm_id], [FAMILY_SESSION.cm_id])
        repo.fetch_weekends_in_use.assert_not_awaited()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", ["fetch_holder_cm_ids", "fetch_weekends_in_use"])
    async def test_a_failed_read_lists_every_weekend(self, read: str) -> None:
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
            fetch_holder_cm_ids=frozenset({FAMILY_SESSION.cm_id}),
        )
        setattr(repo, read, AsyncMock(side_effect=RuntimeError("collection not found")))
        both = [FAMILY_SESSION.cm_id, ADULT_SESSION.cm_id]
        assert await self._listed(repo) == (both, both)


class TestWeekendHousingFreshness:
    """When CampMinder was last read for ONE weekend (kindred#2617).

    kindred#2601 scoped a Refresh Housing press to the weekend on screen and
    gave the run an in-memory `Status.Session`, which answers "is the run I
    can see mine?" about a LIVE run. The sync-status payload keeps ONE SLOT
    PER JOB, so the moment a press scoped to weekend A lands, the nightly cron
    run that covered weekend B is gone -- and B's freshness line went silent
    rather than claiming A's timestamp. Silence was the honest answer and it
    was still an absence.

    `sync_runs` keeps ninety days of history, and 1500000175 puts the session
    on the row. The rule this class pins is the issue's own table, read off
    the ORDERED history rather than one slot:

        unscoped run              -> covered this weekend
        scoped to this weekend    -> covered this weekend
        scoped to another weekend -> keep looking

    The FIRST row that covers the weekend wins, because the history arrives
    newest first.
    """

    NIGHTLY = "2026-08-23T03:04:05.000Z"
    PRESS = "2026-08-23T10:16:08.257Z"

    @pytest.mark.asyncio
    async def test_an_unscoped_run_dates_every_family_weekend(self) -> None:
        """EMPTY MEANS EVERY WEEKEND, and this is the case that keeps the cron
        working. Reading a blank session as "not mine" would take every
        weekend's readout silent every night."""
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION, SECOND_FAMILY_SESSION],
                fetch_session_scoped_sync_ends=[("", self.NIGHTLY)],
            )
        )

        result = await service.list_sessions(2026)

        assert [s.housing_synced_at for s in result.sessions] == [self.NIGHTLY, self.NIGHTLY]

    @pytest.mark.asyncio
    async def test_a_press_on_this_weekend_dates_it(self) -> None:
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION],
                fetch_session_scoped_sync_ends=[("1000001", self.PRESS), ("", self.NIGHTLY)],
            )
        )

        result = await service.list_sessions(2026)

        assert result.sessions[0].housing_synced_at == self.PRESS

    @pytest.mark.asyncio
    async def test_a_press_on_another_weekend_falls_through_to_the_cron(self) -> None:
        """THE WHOLE ISSUE. Weekend 1000003 was refreshed at 10:16 and weekend
        1000001 was not -- but the nightly cron covered 1000001 at 03:04, and
        that run is still in the history even though it is no longer in the
        status payload's single slot.

        Both wrong answers are worse than the silence this replaces: 10:16
        would credit 1000001 with a refresh it never had, and "" would go on
        withholding a timestamp that is right there.
        """
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION, SECOND_FAMILY_SESSION],
                fetch_session_scoped_sync_ends=[("1000003", self.PRESS), ("", self.NIGHTLY)],
            )
        )

        result = await service.list_sessions(2026)

        assert [s.housing_synced_at for s in result.sessions] == [self.NIGHTLY, self.PRESS]

    @pytest.mark.asyncio
    async def test_a_weekend_the_history_never_covered_is_silent(self) -> None:
        """WITHHOLD RATHER THAN BORROW. A weekend whose only runs belong to
        other weekends has no attributable time, and the neighbour's is not an
        approximation of it -- it is a different weekend's fact.
        """
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION],
                fetch_session_scoped_sync_ends=[("1000003", self.PRESS)],
            )
        )

        result = await service.list_sessions(2026)

        assert result.sessions[0].housing_synced_at == ""

    @pytest.mark.asyncio
    async def test_no_recorded_run_is_silence_not_a_guess(self) -> None:
        service = LodgingRosterService(_repo(fetch_weekend_sessions=[FAMILY_SESSION]))

        result = await service.list_sessions(2026)

        assert result.sessions[0].housing_synced_at == ""

    @staticmethod
    def _history_by_service(**by_service: list[tuple[str, str]]) -> AsyncMock:
        """A `fetch_session_scoped_sync_ends` whose answer depends on the job asked about."""

        async def read(service: str, year: int) -> list[tuple[str, str]]:
            return by_service.get(service, [])

        return AsyncMock(side_effect=read)

    @pytest.mark.asyncio
    async def test_an_adult_weekend_is_dated_by_the_person_pass(self) -> None:
        """REVERSES kindred#2478 section 5.1 (owner ruling 2026-09-23, kindred#2760).

        An adult weekend's cabin is a PERSON custom field, and the bounded
        daily PERSON pass now covers adult-program attendees -- so its run is a
        true claim about an adult weekend's data. The HOUSEHOLD pass still
        never reads an adult weekend's answers, so it must not date one: a
        weekend is dated only by the job that covers it.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])
        repo.fetch_session_scoped_sync_ends = self._history_by_service(
            household_custom_values_family_camp=[("", self.NIGHTLY)],
            person_custom_values_family_camp=[("", self.PRESS)],
        )

        result = await LodgingRosterService(repo).list_sessions(2026)

        assert [s.housing_synced_at for s in result.sessions] == [self.NIGHTLY, self.PRESS]

    @pytest.mark.asyncio
    async def test_the_household_pass_alone_never_dates_an_adult_weekend(self) -> None:
        repo = _repo(fetch_weekend_sessions=[ADULT_SESSION])
        repo.fetch_session_scoped_sync_ends = self._history_by_service(
            household_custom_values_family_camp=[("", self.NIGHTLY)],
        )

        result = await LodgingRosterService(repo).list_sessions(2026)

        assert result.sessions[0].housing_synced_at == ""

    @pytest.mark.asyncio
    async def test_a_person_run_scoped_to_a_family_weekend_does_not_date_an_adult_one(self) -> None:
        """A Refresh Housing press names a FAMILY weekend (its guard refuses an
        adult one), so its person-pass row covers that weekend only -- the
        adult weekend falls through to the last unscoped run."""
        repo = _repo(fetch_weekend_sessions=[ADULT_SESSION])
        repo.fetch_session_scoped_sync_ends = self._history_by_service(
            person_custom_values_family_camp=[("1000001", self.PRESS), ("", self.NIGHTLY)],
        )

        result = await LodgingRosterService(repo).list_sessions(2026)

        assert result.sessions[0].housing_synced_at == self.NIGHTLY

    @pytest.mark.asyncio
    async def test_the_lander_reports_the_same_time_as_the_session_list(self) -> None:
        """Two endpoints, one weekend, one answer. The lander links straight to
        the page whose nav renders this; a weekend dated differently on the two
        would be self-contradicting one click apart.
        """
        rows = [("1000003", self.PRESS), ("", self.NIGHTLY)]
        sessions = [FAMILY_SESSION, SECOND_FAMILY_SESSION]

        listed = await LodgingRosterService(
            _repo(fetch_weekend_sessions=sessions, fetch_session_scoped_sync_ends=rows)
        ).list_sessions(2026)
        summary = await LodgingRosterService(
            _repo(fetch_weekend_sessions=sessions, fetch_session_scoped_sync_ends=rows)
        ).build_summary(2026)

        assert [s.housing_synced_at for s in listed.sessions] == [e.session.housing_synced_at for e in summary.weekends]

    @pytest.mark.asyncio
    async def test_the_history_is_read_once_for_the_whole_year(self) -> None:
        """Year-scoped like the status map beside it, and read ONCE PER
        COVERING JOB rather than per weekend: it is one small filtered slice of `sync_runs` that
        answers every weekend in the year, and a per-weekend read would repeat
        it twelve times to reach twelve rows of the same list.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, SECOND_FAMILY_SESSION])

        await LodgingRosterService(repo).build_summary(2026)

        # Once per COVERING JOB, never per weekend: the household pass dates
        # family weekends and the person pass adult ones (kindred#2760).
        assert repo.fetch_session_scoped_sync_ends.await_count == 2
        assert sorted(call.args for call in repo.fetch_session_scoped_sync_ends.await_args_list) == [
            ("household_custom_values_family_camp", 2026),
            ("person_custom_values_family_camp", 2026),
        ]

    @pytest.mark.asyncio
    async def test_a_failed_history_read_degrades_to_silence(self) -> None:
        """Same shape as the `lodging_session_status` degrade beside it, and
        the same structural reason: this read sits in a TaskGroup with the
        reads the weekend surface cannot do without, so a raise cancels them
        and 500s the board. A decorative timestamp must never cost that.

        A not-yet-applied 1500000175 is NOT this case -- PocketBase omits an
        unknown `fields=` name rather than rejecting it, so that degrades in
        the repository instead (see its own SimpleNamespace test).
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION])
        repo.fetch_session_scoped_sync_ends = AsyncMock(side_effect=RuntimeError("no such field"))

        result = await LodgingRosterService(repo).list_sessions(2026)

        assert result.sessions[0].housing_synced_at == ""

    @pytest.mark.asyncio
    async def test_one_failed_job_read_silences_only_the_weekends_it_dates(self) -> None:
        """The two covering jobs are read independently, so they fail
        independently: a failed PERSON-pass read withholds the adult weekend's
        time and must not take the family weekend's, which the household pass
        answered, down with it (kindred#2760)."""

        async def read(service: str, year: int) -> list[tuple[str, str]]:
            if service == "person_custom_values_family_camp":
                raise RuntimeError("transient")
            return [("", self.NIGHTLY)]

        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])
        repo.fetch_session_scoped_sync_ends = AsyncMock(side_effect=read)

        result = await LodgingRosterService(repo).list_sessions(2026)

        assert [s.housing_synced_at for s in result.sessions] == [self.NIGHTLY, ""]


class TestFamilyCampParties:
    @pytest.mark.asyncio
    async def test_household_party_merges_adults_and_children(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={
                "hh_1": [
                    _rec(
                        adult_number=1,
                        name="Olivia Johnson",
                        first_name="Olivia",
                        last_name="Johnson",
                        relationship_to_camper="Parent",
                    ),
                    _rec(
                        adult_number=2,
                        name="Noah Johnson",
                        first_name="Noah",
                        last_name="Johnson",
                        relationship_to_camper="Parent",
                    ),
                ]
            },
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        assert len(roster.parties) == 1
        party = roster.parties[0]
        assert party.grain == "household"
        assert party.household_cm_id == 2000001
        assert party.person_cm_id == 0
        assert party.display_name == "The Johnson Family"
        assert [a.display_name for a in party.adults] == ["Olivia Johnson", "Noah Johnson"]
        assert [c.display_name for c in party.children] == ["Emma Johnson"]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_a_blank_name_column_falls_back_to_first_plus_last(self) -> None:
        """THE LOAD-BEARING COALESCE (kindred#1945). Do not remove it.

        `family_camp_adults.name` is the column of record, but it is blank on a
        small tail of rows. Re-measured directly against production
        2026-08-09: nearly every rostered family household has at least
        one non-blank `name`, and a few do not. This fallback rescues nearly
        all of those few -- and is the only thing that renders
        any adult at all for them. Deleting it in the name of "name is authoritative" would
        blank real adults off the board.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={
                "hh_1": [
                    _rec(
                        adult_number=1,
                        name="",
                        first_name="Olivia",
                        last_name="Johnson",
                        relationship_to_camper="Parent",
                    ),
                ]
            },
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [a.display_name for a in roster.parties[0].adults] == ["Olivia Johnson"]

    @pytest.mark.asyncio
    async def test_fractional_age_survives_as_the_raw_float(self) -> None:
        """kindred#2088: persons.age is CampMinder's yy.mm as a REAL --

        7 years 4 months is literally 7.04. `int()` truncated an infant's
        0.06 to 0 before `or None` ever saw it, so it rendered blank. The
        fix is to stop truncating: the raw float must pass through whole.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(age=0.06)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].children[0].age == 0.06

    @pytest.mark.asyncio
    async def test_zero_age_is_unknown_not_a_newborn(self) -> None:
        """age == 0.0 is the UNKNOWN-AGE population (no birthdate on file),

        not a newborn -- `or None` deliberately collapses it to None. Do
        NOT "fix" this into `is not None`; that would turn 18 unknown-age
        rows into fake newborns.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(age=0.0)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].children[0].age is None

    @pytest.mark.asyncio
    async def test_children_sort_oldest_first_by_the_raw_float(self) -> None:
        """1.11 (1 year 11 months) must sort above 1.02 (1 year 2 months).

        Truncated to int they both round to 1 and the sort becomes a coin
        flip on input order -- the sort key has to compare the float, not
        the int() of it.
        """
        # Leo (1.02) is listed BEFORE Mia (1.11) deliberately: truncated to
        # int they tie at 1, and a stable sort on the tied int key would
        # leave Leo ahead of Mia -- the wrong order. Only comparing the raw
        # float breaks the tie correctly.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000003, first="Leo", last="Nguyen", age=1.02),
                _child(cm_id=1000002, first="Mia", last="Nguyen", age=1.11),
                _child(cm_id=1000001, first="Ava", last="Nguyen", age=0.06),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [c.display_name for c in roster.parties[0].children] == [
            "Mia Nguyen",
            "Leo Nguyen",
            "Ava Nguyen",
        ]

    @pytest.mark.asyncio
    async def test_a_child_carries_its_structured_last_name_not_just_a_display_name(self) -> None:
        """kindred#2180: the board names a family from its children's surnames.

        `display_name` is `preferred_or_first + ' ' + last_name`, so splitting
        the trailing token back off it is the wrong surname for every child
        whose `last_name` itself contains a space -- one in twenty or so of 2026's
        rostered children, measured against production 2026-08-09. The client
        cannot recover the surname from the string, so the surname travels as
        its own field.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(first="Ava", last="Martinez Garcia")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        child = roster.parties[0].children[0]
        assert child.display_name == "Ava Martinez Garcia"
        assert child.last_name == "Martinez Garcia"

    @pytest.mark.asyncio
    async def test_a_child_with_no_last_name_on_file_sends_an_empty_surname(self) -> None:
        """Not the display name, and not a guess. No 2026 rostered child has a
        blank `last_name`, but the schema default has to be the
        honest empty string so the client's "every child shares one surname"
        test cannot pass on a household it knows nothing about.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(first="Ava", last="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        child = roster.parties[0].children[0]
        assert child.display_name == "Ava"
        assert child.last_name == ""

    @pytest.mark.asyncio
    async def test_returning_family_flag_from_prior_year_household(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Garcia Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Liam", last="Garcia")],
            fetch_prior_household_cm_ids={2000001},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].is_returning is True

    @pytest.mark.asyncio
    async def test_last_year_cabin_comes_from_the_directly_prior_year(self) -> None:
        """kindred#2075, ruled Option A: the DIRECTLY prior year, like summer.

        `year - 1` is computed here and nowhere else -- the repository read
        takes a plain year so kindred#2073 can sweep 2022-2025 with it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Garcia Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Liam", last="Garcia")],
            fetch_prior_household_cm_ids={2000001},
            fetch_cabin_assignments_by_household_cm_id={2000001: "Cedar Lodge - Room 2"},
            # kindred#2767: enrolled in 2025, so the cabin has attendance behind it.
            fetch_family_enrolled_household_cm_ids={2000001},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].last_year_cabin == "Cedar Lodge - Room 2"
        repo.fetch_cabin_assignments_by_household_cm_id.assert_awaited_once_with(2025)

    @pytest.mark.asyncio
    async def test_a_household_with_no_prior_year_cabin_carries_an_empty_string(self) -> None:
        """The COMMON case, and it must render as nothing at all.

        Almost half of 2026's registered households have no 2025 cabin -- a
        first-timer, a family who skipped a year, or anyone whose last visit
        predates 2022 (`cabin_assignment` is blank on every row from
        2017-2021). None of those is "nobody assigned them", so the field
        stays empty and the card prints no placeholder.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Johnson Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Noah", last="Johnson")],
            # Returning -- but the prior year they were here is not 2025.
            fetch_prior_household_cm_ids={2000001},
            fetch_cabin_assignments_by_household_cm_id={2000777: "Pine Cabin"},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].is_returning is True
        assert roster.parties[0].last_year_cabin == ""

    @pytest.mark.asyncio
    async def test_request_text_is_read_from_the_derived_column(self) -> None:
        """The ingest already collapsed sibling duplicates to household grain.

        `Shared-request` is Camper-partition, so two children carry the same
        sentence twice; the Go layer dedupes and joins the three request source
        fields before this surface ever sees it. Re-splitting the join here
        would be lossy, so the string is passed through whole.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Olivia", last="Chen", age=10, grade=5),
                _child(cm_id=1000003, first="Noah", last="Chen", age=7, grade=2),
            ],
            fetch_family_camp_registrations={"hh_1": _rec(request_text="Near the Garcia family please")},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        share = roster.parties[0].share
        assert share.request_text == "Near the Garcia family please"

    @pytest.mark.asyncio
    async def test_share_gate_and_proximity_are_read_not_reparsed(self) -> None:
        """The gate vocabulary is the ingest's, verbatim.

        Note the raw answer is kept alongside for staff, but the classification
        comes from share_cabin_gate. Re-deriving from the raw sentence here is
        what the "No requests" bug was.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Smith Family")},
            fetch_attendees_for_session=[_child(cm_id=1000001, first="Noah", last="Smith", age=11, grade=6)],
            fetch_family_camp_registrations={
                "hh_1": _rec(
                    share_cabin_gate="maybe_mutual",
                    share_cabin_preference="Maybe, if a specific family we know",
                    wants_near=True,
                    wants_with_named=False,
                    wants_similar_ages=False,
                    arrival_eta="Friday around 4pm",
                    needs_accommodation=True,
                    # Set by the ingest layer, not recomputed here -- the one
                    # stored VIP signal (owner ruling 2026-08-22).
                    accommodation_is_mandatory=True,
                )
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        party = roster.parties[0]
        assert party.share.preference == "maybe_mutual"
        assert party.share.preference_raw == "Maybe, if a specific family we know"
        assert party.share.proximity == ["near"]
        assert party.arrival_eta == "Friday around 4pm"
        assert party.flags.needs_accommodation is True
        assert party.flags.accommodation_is_mandatory is True

    @pytest.mark.asyncio
    async def test_similar_ages_accompanies_with_never_replaces_it(self) -> None:
        """similar_ages is a refinement of WITH: an unnamed partner.

        Anything filtering on "with" must still see these households, so both
        kinds are emitted. wants_with_named is deliberately left unset here
        (owner ruling 2026-08-22: the ticks are truly separate stored answers,
        and a similar-ages-only household never sets it) -- proving the
        "with" proximity kind still appears off wants_similar_ages alone.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_registrations={"hh_1": _rec(wants_near=False, wants_similar_ages=True)},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].share.proximity == ["with", "similar_ages"]

    @pytest.mark.asyncio
    async def test_unanswered_gate_is_unknown_not_open(self) -> None:
        """An empty column means nobody answered, never permission to pair."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_registrations={"hh_1": _rec(share_cabin_gate="")},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].share.preference == "unknown"

    @pytest.mark.asyncio
    async def test_household_with_no_registration_row_still_builds(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_registrations={},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.share.preference == "unknown"
        assert party.share.proximity == []
        assert party.flags.needs_private_bathroom is False


class TestShareWantsWithNamed:
    """wants_with_named is read verbatim off the registration row — never derived."""

    def _share_for(self, registration: Any) -> Any:
        service = LodgingRosterService(repository=MagicMock())
        return service._build_share(registration)

    def test_named_tick_surfaces_and_derives_with_proximity(self) -> None:
        share = self._share_for(_rec(wants_with_named=True))
        assert share.wants_with_named is True
        assert "with" in share.proximity  # superset derived, not stored

    def test_similar_only_keeps_the_with_superset_but_not_the_named_flag(self) -> None:
        # The similar-age tick: proximity 'with' still present (public semantics
        # unchanged — similar_ages accompanies with), named flag false.
        share = self._share_for(_rec(wants_similar_ages=True, wants_with_named=False))
        assert share.wants_with_named is False
        assert share.proximity == ["with", "similar_ages"]

    def test_missing_columns_default_false_and_empty(self) -> None:
        share = self._share_for(_rec())
        assert share.wants_with_named is False
        assert "with" not in share.proximity


class TestShareAnythingElse:
    """kindred#2857: read off the registration row the roster already fetched."""

    def _share_for(self, registration: Any) -> Any:
        return LodgingRosterService(repository=MagicMock())._build_share(registration)

    def test_the_answer_travels_and_moves_nothing_else(self) -> None:
        answer = "The kids may roll off a bunk bed; we are bringing a pack-n-play"
        share = self._share_for(_rec(notes=answer))
        assert share.anything_else == answer
        # No need mark, no share mark, no request block: only the panel row.
        assert share.model_copy(update={"anything_else": ""}) == self._share_for(_rec())

    def test_an_answer_that_says_nothing_and_no_registration_are_blank(self) -> None:
        assert self._share_for(_rec(notes="None")).anything_else == ""
        assert self._share_for(_rec()).anything_else == ""
        assert self._share_for(None).anything_else == ""


class TestShareSpecialOccasion:
    """The registration's special occasion answer: an icon and a panel line, nothing else."""

    def _share_for(self, registration: Any) -> Any:
        return LodgingRosterService(repository=MagicMock())._build_share(registration)

    def test_the_answer_travels_and_moves_nothing_else(self) -> None:
        share = self._share_for(_rec(special_occasions="Yes; Shiloh turns 9 on Saturday!"))
        assert share.special_occasions == "Shiloh turns 9 on Saturday!"
        assert share.model_copy(update={"special_occasions": ""}) == self._share_for(_rec())

    def test_a_no_a_blank_and_no_registration_are_blank(self) -> None:
        assert self._share_for(_rec(special_occasions="No")).special_occasions == ""
        assert self._share_for(_rec()).special_occasions == ""
        assert self._share_for(None).special_occasions == ""


class TestShareAdditionalAdults:
    """The registration's "Additional Adults" answer: a panel row and nothing else."""

    ANSWER = "Riley Sam and Samuel Johnson are coming too"

    def _share_for(self, registration: Any) -> Any:
        return LodgingRosterService(repository=MagicMock())._build_share(registration)

    def test_the_answer_travels(self) -> None:
        assert self._share_for(_rec(additional_adults=self.ANSWER)).additional_adults == self.ANSWER

    def test_an_answer_that_says_nothing_and_no_registration_are_blank(self) -> None:
        assert self._share_for(_rec(additional_adults="none; N/A")).additional_adults == ""
        assert self._share_for(_rec()).additional_adults == ""
        assert self._share_for(None).additional_adults == ""

    @pytest.mark.asyncio
    async def test_the_answer_moves_no_headcount_size_placement_match_or_flag(self) -> None:
        async def party_for(answer: str) -> Any:
            repo = _repo(
                fetch_session=FAMILY_SESSION,
                fetch_households={"hh_1": _household()},
                fetch_attendees_for_session=[_child()],
                fetch_family_camp_registrations={"hh_1": _rec(additional_adults=answer)},
            )
            return (await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)).parties[0]

        with_answer = await party_for(self.ANSWER)
        without = await party_for("")

        assert with_answer.share.additional_adults == self.ANSWER
        cleared = with_answer.share.model_copy(update={"additional_adults": ""})
        assert with_answer.model_copy(update={"share": cleared}) == without


class TestFreshHouseholdOutrunsTheCache:
    """kindred#2143: households is cached until a sync clear or the six-hour backstop (kindred#1963)
    but attendees is always fetched fresh, in the SAME TaskGroup. A household
    created after the cache snapshot was taken is absent from the cached dict
    even though a brand-new attendee can already name it. Left unhandled,
    `_build_household_parties` falls through to a blank record -- the
    confirmed failure rendered "Household 0" with a spurious
    `is_returning=False` on screen. The fix is a targeted live fetch for
    exactly the missing ids, never a second cache.
    """

    @pytest.mark.asyncio
    async def test_a_household_missing_from_the_cache_is_fetched_fresh_not_rendered_as_household_zero(
        self,
    ) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            # The cached year snapshot predates this household entirely --
            # it is absent, not present with a stale value.
            fetch_households={},
            fetch_households_by_ids={"hh_1": _household(cm_id=2000009, title="The Nguyen Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Mai", last="Nguyen", household_pb_id="hh_1")],
            fetch_prior_household_cm_ids={2000009},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert len(roster.parties) == 1
        party = roster.parties[0]
        assert party.household_cm_id == 2000009
        assert party.display_name == "The Nguyen Family"
        assert party.is_returning is True
        repo.fetch_households_by_ids.assert_awaited_once_with(["hh_1"])

    @pytest.mark.asyncio
    async def test_no_missing_households_never_calls_the_fallback(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_households_by_ids.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_adult_weekend_never_calls_the_household_fallback(self) -> None:
        """Person-grain parties never read the households dict at all, so
        there is nothing for this fallback to patch."""
        attendee = _rec(
            person_id=1000004,
            expand={
                "person": _rec(
                    cm_id=1000004,
                    first_name="Ava",
                    last_name="Kim",
                    preferred_name="",
                    age=34,
                    grade=0,
                    household="hh_missing",
                )
            },
        )
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[attendee])

        await LodgingRosterService(repo).build_roster(2026, 1000002)

        repo.fetch_households_by_ids.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_build_summary_gets_the_same_fallback_as_build_roster(self) -> None:
        """The parallel TaskGroup in build_summary carries the identical
        cached-households/fresh-attendees mix (see TestBuildSummary's own
        guard tests for this file's established pattern: fixing only one of
        the two TaskGroups is the half-fix those tests exist to catch)."""
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_session=FAMILY_SESSION,
            fetch_households={},
            fetch_households_by_ids={"hh_1": _household(cm_id=2000009, title="The Nguyen Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Mai", last="Nguyen", household_pb_id="hh_1")],
        )

        summary = await LodgingRosterService(repo).build_summary(2026)

        assert summary.weekends[0].counts.parties_total == 1
        repo.fetch_households_by_ids.assert_awaited_once_with(["hh_1"])


def _adult_reg(
    cm_id: int,
    first: str,
    last: str,
    household_pb_id: str,
    household_cm_id: int,
    age: float = 68.0,
    preferred: str = "",
) -> SimpleNamespace:
    """An Adult Reg attendee row, expanded the way `fetch_adult_reg_attendees` returns it."""
    person = _rec(
        cm_id=cm_id,
        first_name=first,
        last_name=last,
        preferred_name=preferred,
        age=age,
        grade=None,
        household=household_pb_id,
        household_id=household_cm_id,
    )
    return _rec(person_id=cm_id, expand={"person": person})


def _placement_row(*, household_cm_id: int = 0, person_cm_id: int = 0, code: str = "ridge-a") -> SimpleNamespace:
    return _rec(
        household_cm_id=household_cm_id,
        person_cm_id=person_cm_id,
        units=["u1"],
        expand={"units": [_rec(id="u1", code=code, name="Ridge A")]},
    )


class TestOrFlags:
    """`_or_flags` ORs every field of the summary, so it is only right while
    every field is a boolean. A field of another kind would be coerced to a
    bool, or fail validation, on Adult Reg cards alone."""

    def test_every_flag_summary_field_is_a_boolean(self) -> None:
        fields = AccessibilityFlagSummary.model_fields
        assert fields
        assert {name: f.annotation for name, f in fields.items() if f.annotation is not bool} == {}

    def test_a_need_raised_by_either_summary_is_kept(self) -> None:
        merged = _or_flags(
            AccessibilityFlagSummary(needs_power=True),
            AccessibilityFlagSummary(needs_fridge=True),
        )
        assert merged.needs_power is True
        assert merged.needs_fridge is True
        assert merged.needs_private_bathroom is False


class TestAdultRegOnFamilyBoard:
    """OD-52: a Family Camp board also shows its paired Adult Reg adults."""

    @pytest.mark.asyncio
    async def test_adult_reg_adult_in_a_family_household_joins_its_card(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={
                "hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "Noah Johnson")],
            },
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Grace", "Johnson", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert len(roster.parties) == 1
        party = roster.parties[0]
        assert party.adult_reg is False
        assert [a.display_name for a in party.adults] == ["Olivia Johnson", "Noah Johnson", "Grace Johnson"]
        joined = party.adults[-1]
        assert joined.adult_reg is True
        assert joined.adult_number == 3
        assert joined.age == 68.0
        assert joined.person_cm_id == 1000050
        assert party.party_size == 4
        repo.fetch_adult_reg_attendees.assert_awaited_once_with(2026, 1000001)

    @pytest.mark.asyncio
    async def test_adult_reg_adult_also_typed_in_a_slot_counts_once(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "Liam Chen")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Liam", "chen", "hh_1", 2000001)],
        )
        # A double space in the slot, as typed by a human.
        repo.fetch_family_camp_adults = AsyncMock(
            return_value={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "Liam  Chen")]}
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert len(party.adults) == 2
        assert [a.adult_reg for a in party.adults] == [False, True]
        # Olivia + Liam (slots) + Emma (child): the slot is flagged, not added.
        assert party.party_size == 3
        # The slot came from the family form, which has no age: the matched
        # adult's own CampMinder age is copied onto it, as an added adult has.
        assert party.adults[1].age == 68.0
        # Their own id rides along, so the panel reads THEIR needs text.
        assert party.adults[1].person_cm_id == 1000050
        assert party.adults[0].person_cm_id == 0

    @pytest.mark.asyncio
    async def test_adult_reg_adult_typed_by_legal_name_counts_once(self) -> None:
        # CampMinder carries a preferred name, but the slot holds the legal one.
        adult_reg = _adult_reg(1000050, "William", "Chen", "hh_1", 2000001)
        adult_reg.expand["person"].preferred_name = "Liam"
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "William Chen")]},
            fetch_adult_reg_attendees=[adult_reg],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("stored", "typed"),
        [("AnnaLise", "AnnaLise Rook"), ("AnnaLise Rook", "AnnaLise Rook"), ('"Annie"', '"Annie" Rook')],
    )
    async def test_adult_reg_adult_typed_as_the_nickname_is_stored_counts_once(self, stored: str, typed: str) -> None:
        # The card prints neither spelling, but the family's form may hold it.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, typed)]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Anna Lise", "Rook", "hh_1", 2000001, preferred=stored)],
        )

        party = (await LodgingRosterService(repo).build_roster(2026, 1000001)).parties[0]

        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_slot_typed_by_nickname_counts_the_adult_once(self) -> None:
        # The form says "Sam", CampMinder says "Samuel": one adult, one bed.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "Sam Chen")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Samuel", "Chen", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.display_name for a in party.adults] == ["Olivia Johnson", "Sam Chen"]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.adults[1].person_cm_id == 1000050
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_slot_typed_by_full_name_matches_a_nickname_record(self) -> None:
        # The other direction: CampMinder holds the short form.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "Samuel Chen")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Sam", "Chen", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_two_full_names_sharing_a_nickname_stay_two_adults(self) -> None:
        # Christopher and Christina both shorten to "Chris"; they are two people.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Christina Chen")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Christopher", "Chen", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.display_name for a in party.adults] == ["Christina Chen", "Christopher Chen"]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_a_full_name_slot_that_the_legal_name_contradicts_is_another_person(self) -> None:
        # Samantha goes by "Sam", and "Sam" shortens Samuel too -- but her
        # legal name says she is not Samuel. The "Samuel Chen" slot is a
        # second real adult, and merging them would hide his bed.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Samuel Chen")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Samantha", "Chen", "hh_1", 2000001, preferred="Sam")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.display_name for a in party.adults] == ["Samuel Chen", "Sam Chen"]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_a_slot_typed_by_another_nickname_of_the_legal_name_still_matches(self) -> None:
        # Legal "Robert", goes by "Bob", typed "Rob": a nickname of the legal
        # name, so the same adult.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "Rob Chen")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Robert", "Chen", "hh_1", 2000001, preferred="Bob")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_nickname_with_a_different_last_name_is_another_person(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Sam Lee")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Samuel", "Chen", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_a_nickname_two_adult_reg_adults_could_own_matches_neither(self) -> None:
        # "Sam" could be Samuel or Samantha: guessing would merge the wrong one.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Sam Chen")]},
            fetch_adult_reg_attendees=[
                _adult_reg(1000050, "Samuel", "Chen", "hh_1", 2000001),
                _adult_reg(1000051, "Samantha", "Chen", "hh_1", 2000001),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.adult_reg for a in party.adults] == [False, True, True]
        assert party.party_size == 4

    @pytest.mark.asyncio
    async def test_an_exact_slot_wins_over_a_nickname_slot(self) -> None:
        # Both "Sam Chen" and "Samuel Chen" are typed: Samuel takes his own
        # name, and "Sam" stays the family-form adult it was.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Sam Chen"), _adult(2, "Samuel Chen")]},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Samuel", "Chen", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.adult_reg for a in party.adults] == [False, True]
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_two_adult_reg_adults_with_one_name_never_share_a_slot(self) -> None:
        # Sr and Jr: one typed slot is one person, so the second adult is added.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Liam Chen")]},
            fetch_adult_reg_attendees=[
                _adult_reg(1000050, "Liam", "Chen", "hh_1", 2000001),
                _adult_reg(1000051, "Liam", "Chen", "hh_1", 2000001),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert [a.adult_reg for a in party.adults] == [True, True]
        # Liam (slot) + Liam (added) + Emma (child).
        assert party.party_size == 3

    @pytest.mark.asyncio
    async def test_lone_adult_reg_adult_gets_a_person_card(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_households={"hh_9": _household("hh_9", 2000009, "The Chen Family")},
            fetch_adult_reg_attendees=[_adult_reg(1000060, "Olivia", "Chen", "hh_9", 2000009)],
            fetch_prior_household_cm_ids={2000009},
            fetch_assignments=[_placement_row(person_cm_id=1000060)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert len(roster.parties) == 1
        party = roster.parties[0]
        assert party.grain == "person"
        assert party.person_cm_id == 1000060
        assert party.household_cm_id == 0
        assert party.adult_reg is True
        assert party.share.eligibility == "not_asked"
        assert party.party_size == 1
        assert party.display_name == "Olivia Chen"
        assert party.is_returning is True
        assert [a.person_cm_id for a in party.adults] == [1000060]
        assert party.unit_code == "ridge-a"
        assert roster.counts.parties_total == 1

    @pytest.mark.asyncio
    async def test_adults_only_household_gets_one_household_card(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_households={"hh_7": _household("hh_7", 2000007, "The Garcia Family")},
            fetch_adult_reg_attendees=[
                _adult_reg(1000071, "Samuel", "Garcia", "hh_7", 2000007),
                _adult_reg(1000070, "Emma", "Garcia", "hh_7", 2000007),
            ],
            fetch_assignments=[_placement_row(household_cm_id=2000007)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert len(roster.parties) == 1
        party = roster.parties[0]
        assert party.grain == "household"
        assert party.household_cm_id == 2000007
        assert party.person_cm_id == 0
        assert party.adult_reg is True
        assert party.display_name == "Emma · Samuel Garcia"
        assert party.party_size == 2
        assert party.children == []
        assert [a.display_name for a in party.adults] == ["Emma Garcia", "Samuel Garcia"]
        assert all(a.adult_reg for a in party.adults)
        assert [a.person_cm_id for a in party.adults] == [1000070, 1000071]
        assert party.share.eligibility == "not_asked"
        assert party.unit_code == "ridge-a"

    @pytest.mark.asyncio
    async def test_own_card_keeps_its_placement_when_a_household_card_becomes_a_person_card(self) -> None:
        # Placed as a two-adult household card (a household row); one cancels,
        # so the other is now a person card. The placement carries over, and
        # the card names the row it read so a move or unplace writes THAT row.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_households={"hh_7": _household("hh_7", 2000007, "The Garcia Family")},
            fetch_adult_reg_attendees=[_adult_reg(1000070, "Emma", "Garcia", "hh_7", 2000007)],
            fetch_assignments=[_placement_row(household_cm_id=2000007)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.grain == "person"
        assert party.unit_code == "ridge-a"
        assert party.placement_household_cm_id == 2000007
        assert party.placement_person_cm_id == 0

    @pytest.mark.asyncio
    async def test_own_card_keeps_its_placement_when_a_person_card_becomes_a_household_card(self) -> None:
        # Placed alone (a person row); a second household member registers.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_households={"hh_7": _household("hh_7", 2000007, "The Garcia Family")},
            fetch_adult_reg_attendees=[
                _adult_reg(1000071, "Samuel", "Garcia", "hh_7", 2000007),
                _adult_reg(1000070, "Emma", "Garcia", "hh_7", 2000007),
            ],
            fetch_assignments=[_placement_row(person_cm_id=1000071)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.grain == "household"
        assert party.unit_code == "ridge-a"
        assert party.placement_person_cm_id == 1000071
        assert party.placement_household_cm_id == 0

    @pytest.mark.asyncio
    async def test_a_lone_card_never_carries_a_family_row_named_by_the_legacy_household_id(self) -> None:
        # The grandparent's household RELATION is their own household, but
        # the legacy `household_id` column names the grandchildren's, which is
        # placed here. Carrying that row would make a drag of the grandparent
        # move the whole family, and an unplace delete the family's row.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_households={
                "hh_1": _household(),
                "hh_9": _household("hh_9", 2000009, "The Johnson Household"),
            },
            fetch_attendees_for_session=[_child()],
            fetch_adult_reg_attendees=[_adult_reg(1000090, "Olivia", "Johnson", "hh_9", 2000001)],
            fetch_assignments=[_placement_row(household_cm_id=2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        lone = next(p for p in roster.parties if p.grain == "person")
        assert lone.unit_code == ""
        assert lone.placement_household_cm_id == 0

    @pytest.mark.asyncio
    async def test_a_family_card_reads_the_row_of_its_household_relation(self) -> None:
        # Bug 57: the ingest and the draft cleanup key a placement by the same
        # household (`pocketbase/sync/lodging_two_households.go`). A row under
        # the child's legacy `household_id` would leave the family unplaced.
        child = _child()
        child.expand["person"].household_id = 2000009
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_households={"hh_1": _household(), "hh_9": _household("hh_9", 2000009, "The Garcia Family")},
            fetch_attendees_for_session=[child],
            fetch_assignments=[_placement_row(household_cm_id=2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [(p.household_cm_id, p.unit_code) for p in roster.parties] == [(2000001, "ridge-a")]

    @pytest.mark.asyncio
    async def test_a_lone_card_carries_its_household_relation_row(self) -> None:
        # The household card it used to be was keyed by the RELATION's
        # household, so that is the row it keeps -- not the legacy column's.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_households={"hh_7": _household("hh_7", 2000007, "The Garcia Family")},
            fetch_adult_reg_attendees=[_adult_reg(1000070, "Emma", "Garcia", "hh_7", 2000099)],
            fetch_assignments=[_placement_row(household_cm_id=2000007)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.unit_code == "ridge-a"
        assert party.placement_household_cm_id == 2000007

    @pytest.mark.asyncio
    async def test_own_key_wins_and_names_no_other_row(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "ridge-b", "Ridge B", sleeps=5),
            ],
            fetch_households={"hh_7": _household("hh_7", 2000007, "The Garcia Family")},
            fetch_adult_reg_attendees=[_adult_reg(1000070, "Emma", "Garcia", "hh_7", 2000007)],
            fetch_assignments=[
                _placement_row(household_cm_id=2000007, code="ridge-a"),
                SimpleNamespace(
                    household_cm_id=0,
                    person_cm_id=1000070,
                    units=["u2"],
                    expand={"units": [_rec(id="u2", code="ridge-b", name="Ridge B")]},
                ),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.unit_code == "ridge-b"
        assert party.placement_household_cm_id == 0
        assert party.placement_person_cm_id == 0

    @pytest.mark.asyncio
    async def test_household_with_no_cm_id_falls_back_to_person_cards(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_0": _household("hh_0", 0, "No Id")},
            fetch_adult_reg_attendees=[
                _adult_reg(1000080, "Emma", "Garcia", "hh_0", 0),
                _adult_reg(1000081, "Samuel", "Garcia", "hh_0", 0),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [p.grain for p in roster.parties] == ["person", "person"]
        assert all(p.adult_reg for p in roster.parties)

    @pytest.mark.asyncio
    async def test_adult_reg_person_already_on_the_weekend_is_not_doubled(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(cm_id=1000001)],
            fetch_adult_reg_attendees=[_adult_reg(1000001, "Emma", "Johnson", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert len(roster.parties) == 1
        party = roster.parties[0]
        assert party.party_size == 1
        assert [c.person_cm_id for c in party.children] == [1000001]
        assert party.adults == []

    @pytest.mark.asyncio
    async def test_adult_weekend_never_reads_adult_reg(self) -> None:
        repo = _repo(fetch_session=ADULT_SESSION)

        await LodgingRosterService(repo).build_roster(2026, 1000002)

        repo.fetch_adult_reg_attendees.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_summary_counts_adult_reg_cards(self) -> None:
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
            fetch_session=FAMILY_SESSION,
            fetch_households={
                "hh_1": _household(),
                "hh_9": _household("hh_9", 2000009, "The Chen Family"),
            },
            fetch_attendees_for_session=[_child()],
            fetch_adult_reg_attendees=[
                _adult_reg(1000050, "Grace", "Johnson", "hh_1", 2000001),
                _adult_reg(1000060, "Olivia", "Chen", "hh_9", 2000009),
            ],
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)
        summary = await service.build_summary(2026)

        family_entry = next(e for e in summary.weekends if e.session.session_cm_id == 1000001)
        assert roster.counts.parties_total == 2
        assert family_entry.counts.parties_total == roster.counts.parties_total
        assert family_entry.counts.parties_unassigned == roster.counts.parties_unassigned
        # One await from the roster, one from the family entry; the adult
        # weekend's entry adds none.
        assert [c.args for c in repo.fetch_adult_reg_attendees.await_args_list] == [(2026, 1000001)] * 2

    # -- Housing needs: an Adult Reg adult's OWN person-level answers ------

    @pytest.mark.asyncio
    async def test_lone_adult_reg_card_carries_its_own_needs(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_9": _household("hh_9", 2000009, "The Chen Family")},
            fetch_adult_reg_attendees=[_adult_reg(1000060, "Olivia", "Chen", "hh_9", 2000009)],
            fetch_adult_need_values=[
                _need_value(1000060, ADULT_BATHROOM, "Yes"),
                _need_value(1000060, HOUSING_ACCOMODATION, "Yes"),
                _need_value(1000060, ADULT_OPT_OUT, OPT_OUT_MANDATORY),
                # Someone else's answer never lands on this card.
                _need_value(1000099, ADULT_CPAP, "Yes"),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        flags = roster.parties[0].flags
        assert flags.needs_private_bathroom is True
        assert flags.needs_accommodation is True
        assert flags.accommodation_is_mandatory is True
        assert flags.needs_power is False
        repo.fetch_adult_need_values.assert_awaited_once_with(2026)

    @pytest.mark.asyncio
    async def test_adults_only_household_card_ors_its_members_needs(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_7": _household("hh_7", 2000007, "The Garcia Family")},
            fetch_adult_reg_attendees=[
                _adult_reg(1000071, "Samuel", "Garcia", "hh_7", 2000007),
                _adult_reg(1000070, "Emma", "Garcia", "hh_7", 2000007),
            ],
            fetch_adult_need_values=[
                _need_value(1000070, ADULT_BATHROOM, "Yes"),
                _need_value(1000071, ADULT_CPAP, "Yes"),
                _need_value(1000071, ADULT_BATHROOM, "No"),
                _need_value(1000071, HOUSING_ACCOMODATION, "Yes"),
                _need_value(1000071, ADULT_OPT_OUT, OPT_OUT_MANDATORY),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.grain == "household"
        # Emma's Yes is not cleared by Samuel's No.
        assert party.flags.needs_private_bathroom is True
        assert party.flags.needs_power is True
        assert party.flags.needs_accommodation is True
        assert party.flags.accommodation_is_mandatory is True

    @pytest.mark.asyncio
    async def test_joined_adult_needs_or_into_the_family_card(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
            fetch_family_camp_registrations={
                "hh_1": _rec(needs_power=True, needs_fridge=True, accommodation_is_mandatory=False),
            },
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Samuel", "Johnson", "hh_1", 2000001)],
            fetch_adult_need_values=[
                _need_value(1000050, ADULT_BATHROOM, "Yes"),
                # The adult says no power need; the family's Yes stays.
                _need_value(1000050, ADULT_CPAP, "No"),
                _need_value(1000050, HOUSING_ACCOMODATION, "Yes"),
                _need_value(1000050, ADULT_OPT_OUT, OPT_OUT_MANDATORY),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        flags = roster.parties[0].flags
        assert flags.needs_power is True
        assert flags.needs_fridge is True
        assert flags.needs_private_bathroom is True
        assert flags.needs_accommodation is True
        assert flags.accommodation_is_mandatory is True

    @pytest.mark.asyncio
    async def test_joined_adult_with_no_answers_leaves_the_family_flags_alone(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_registrations={"hh_1": _rec(needs_power=True)},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Samuel", "Johnson", "hh_1", 2000001)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        flags = roster.parties[0].flags
        assert flags.needs_power is True
        assert flags.needs_private_bathroom is False

    @pytest.mark.asyncio
    async def test_family_weekend_without_adult_reg_never_reads_need_answers(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_adult_need_values.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_summary_never_reads_need_answers(self) -> None:
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_9": _household("hh_9", 2000009, "The Chen Family")},
            fetch_adult_reg_attendees=[_adult_reg(1000060, "Olivia", "Chen", "hh_9", 2000009)],
        )

        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_adult_need_values.assert_not_awaited()


class TestAdultRegReturning:
    """Owner ruling 2026-12-21: an Adult Reg OWN card is also Returning when
    that adult came before to an adult weekend or an Adult Reg session. The
    household's Family Camp history still counts, a family card (with kids)
    never reads an adult's own history, and the adult-weekend boards keep
    their own rule."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("history", "expected"),
        [
            pytest.param({}, False, id="new-adult"),
            pytest.param({"fetch_prior_adult_person_cm_ids": {1000060}}, True, id="past-adult-weekend"),
            pytest.param({"fetch_prior_adult_reg_person_cm_ids": {1000060}}, True, id="past-adult-reg"),
            pytest.param({"fetch_prior_household_cm_ids": {2000009}}, True, id="household-family-camp"),
            pytest.param(
                {
                    # Someone else's history, and the adult's HOUSEHOLD id in
                    # the person-keyed sets: neither is this adult's.
                    "fetch_prior_adult_person_cm_ids": {1000061, 2000009},
                    "fetch_prior_adult_reg_person_cm_ids": {1000061, 2000009},
                },
                False,
                id="another-persons-history",
            ),
        ],
    )
    async def test_a_lone_adult_card(self, history: dict[str, set[int]], expected: bool) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_adult_reg_attendees=[_adult_reg(1000060, "Olivia", "Chen", "hh_9", 2000009)],
            **history,
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [(p.grain, p.is_returning) for p in roster.parties] == [("person", expected)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("history", "expected"),
        [
            pytest.param({}, False, id="both-new"),
            pytest.param({"fetch_prior_adult_person_cm_ids": {1000071}}, True, id="one-came-to-an-adult-weekend"),
            pytest.param({"fetch_prior_adult_reg_person_cm_ids": {1000070}}, True, id="one-came-on-adult-reg"),
            pytest.param({"fetch_prior_household_cm_ids": {2000007}}, True, id="household-family-camp"),
        ],
    )
    async def test_an_adults_only_household_card_reads_every_member(
        self, history: dict[str, set[int]], expected: bool
    ) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_7": _household(cm_id=2000007)},
            fetch_adult_reg_attendees=[
                _adult_reg(1000071, "Samuel", "Garcia", "hh_7", 2000007),
                _adult_reg(1000070, "Emma", "Garcia", "hh_7", 2000007),
            ],
            **history,
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [(p.grain, p.adult_reg, p.is_returning) for p in roster.parties] == [("household", True, expected)]

    @pytest.mark.asyncio
    async def test_a_joined_adults_history_never_marks_the_family(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Grace", "Johnson", "hh_1", 2000001)],
            fetch_prior_adult_person_cm_ids={1000050},
            fetch_prior_adult_reg_person_cm_ids={1000050},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert len(roster.parties) == 1
        assert roster.parties[0].adults[-1].adult_reg is True
        assert roster.parties[0].is_returning is False

    @pytest.mark.asyncio
    async def test_a_past_adult_reg_does_not_mark_an_adult_weekend_guest(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004)],
            fetch_prior_adult_reg_person_cm_ids={1000004},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].is_returning is False
        repo.fetch_prior_adult_reg_person_cm_ids.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_family_weekend_without_adult_reg_reads_no_adult_history(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_prior_adult_person_cm_ids.assert_not_awaited()
        repo.fetch_prior_adult_reg_person_cm_ids.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_the_lander_reads_no_adult_history(self) -> None:
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_adult_reg_attendees=[_adult_reg(1000060, "Olivia", "Chen", "hh_9", 2000009)],
        )

        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_prior_adult_person_cm_ids.assert_not_awaited()
        repo.fetch_prior_adult_reg_person_cm_ids.assert_not_awaited()


class TestAdultWeekendParties:
    @pytest.mark.asyncio
    async def test_adult_session_produces_person_grain_parties(self) -> None:
        attendee = _rec(
            person_id=1000004,
            expand={
                "person": _rec(
                    cm_id=1000004,
                    first_name="Olivia",
                    last_name="Chen",
                    preferred_name="",
                    age=41,
                    grade=None,
                    household="hh_9",
                )
            },
        )
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[attendee])

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert len(roster.parties) == 1
        party = roster.parties[0]
        assert party.grain == "person"
        assert party.person_cm_id == 1000004
        assert party.household_cm_id == 0
        assert party.display_name == "Olivia Chen"
        assert party.party_size == 1
        # The person-grain fallback path: no assignment row at all, so
        # placement_by_person is empty and the lookup default fires.
        assert party.unit_codes == []


class TestAdultGuestIdentity:
    """kindred#2754: what the guest panel's header and strip print about the
    person. The same fields `/camper/<id>` shows the same staff."""

    @staticmethod
    def _attendee(**fields: Any) -> Any:
        person = {
            "cm_id": 1000004,
            "first_name": "Priya",
            "last_name": "Greenhalgh",
            "preferred_name": "",
            "age": 41.03,
            "household": "hh_9",
            **fields,
        }
        return _rec(person_id=1000004, expand={"person": _rec(**person)})

    async def _guest_of(self, **fields: Any) -> Any:
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[self._attendee(**fields)])
        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)
        return roster.parties[0].guest

    @pytest.mark.asyncio
    async def test_a_guest_who_gave_everything(self) -> None:
        guest = await self._guest_of(
            preferred_name="Pri",
            gender="F",
            gender_pronoun_name="She/they",
            gender_identity_name="Non-binary",
            normalized_city="Ambervale, CA",
            address_city="ambervale",
            address_state="CA",
        )

        assert guest is not None
        assert guest.model_dump() == {
            "first_name": "Priya",
            "last_name": "Greenhalgh",
            "preferred_name": "Pri",
            "gender": "F",
            "pronouns": "She/they",
            "gender_identity": "Non-binary",
            "home_city": "Ambervale, CA",
            "retired_at": "",
        }

    @pytest.mark.asyncio
    async def test_blank_answers_stay_blank(self) -> None:
        """Almost every adult's pronouns are blank. Summer's "No Preference"
        would put an answer in their mouth."""
        guest = await self._guest_of()

        assert guest is not None
        assert (guest.gender, guest.pronouns, guest.gender_identity) == ("", "", "")
        assert (guest.preferred_name, guest.home_city) == ("", "")

    @pytest.mark.asyncio
    async def test_a_write_in_answer_wins_over_the_listed_one(self) -> None:
        guest = await self._guest_of(
            gender_pronoun_name="Not listed above",
            gender_pronoun_write_in=" Ze/zir ",
            gender_identity_name="Not listed above",
            gender_identity_write_in="Genderfluid",
        )

        assert guest is not None
        assert (guest.pronouns, guest.gender_identity) == ("Ze/zir", "Genderfluid")

    @pytest.mark.asyncio
    async def test_the_city_falls_back_to_the_address(self) -> None:
        guest = await self._guest_of(address_city="Ferncastle", address_state="OR")

        assert guest is not None
        assert guest.home_city == "Ferncastle, OR"

    @pytest.mark.asyncio
    async def test_a_retired_person_carries_the_stamp(self) -> None:
        """The panel prints a label where CampMinder has no page to link to."""
        guest = await self._guest_of(retired_at="2026-11-03 08:00:00.000Z")

        assert guest is not None
        assert guest.retired_at == "2026-11-03 08:00:00.000Z"

    @pytest.mark.asyncio
    async def test_a_family_camp_board_carries_it_for_a_lone_adult_only(self) -> None:
        """A lone Adult Reg adult's panel ends in a CampMinder button (kindred#2756), so it needs the
        retired stamp. A family's has no such button."""
        lone = _adult_reg(1000060, "Quiana", "Voss", "hh_9", 2000009)
        lone.expand["person"].retired_at = "2026-11-03 08:00:00.000Z"
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(), "hh_9": _household("hh_9", 2000009, "The Voss Family")},
            fetch_attendees_for_session=[_child()],
            fetch_adult_reg_attendees=[lone],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        guests = {party.grain: party.guest for party in roster.parties}
        assert guests["household"] is None
        assert guests["person"] is not None
        assert guests["person"].retired_at == "2026-11-03 08:00:00.000Z"


# A 2025 adult weekend sharing the board's program id: CampMinder reuses a
# program's session cm_id every season, so Women's Weekend 2025 and 2026 carry
# the same one. Fictional id and dates, real SHAPE (end_date is midnight
# Pacific of the last day).
ADULT_SESSION_LAST_YEAR = _rec(cm_id=1000002, end_date="2025-10-19 07:00:00.000Z")
OTHER_ADULT_SESSION_LAST_YEAR = _rec(cm_id=1000009, end_date="2025-10-26 07:00:00.000Z")


def _guest(cm_id: int = 1000004, first: str = "Olivia", last: str = "Chen", age: float | None = 41.03) -> Any:
    """An enrolled adult-weekend attendee, expanded the way
    `fetch_attendees_for_session` hands one back."""
    return _rec(
        person_id=cm_id,
        expand={
            "person": _rec(
                cm_id=cm_id,
                first_name=first,
                last_name=last,
                preferred_name="",
                age=age,
                grade=None,
                household="hh_9",
            )
        },
    )


def _adult_attendance(person_cm_id: int, session: Any = ADULT_SESSION_LAST_YEAR, year: int = 2025) -> Any:
    """One ENROLLED adult-weekend attendee row from the year-1 cohort read."""
    return _rec(person_id=person_cm_id, year=year, expand={"session": session})


def _adult_cabin_value(person_cm_id: int, raw: str, written: str = "2025-10-01T12:00:00Z", year: int = 2025) -> Any:
    """One allowlisted adult cabin value from the year-1 cohort read."""
    return _rec(
        year=year,
        value=raw,
        last_updated=written,
        expand={"person": _rec(cm_id=person_cm_id), "field_definition": _rec(cm_id=223823)},
    )


class TestAdultGuestCardLine2:
    """kindred#2767: an adult-weekend guest's card models summer's line 2 --
    CampMinder age on the left, last year's cabin on the right -- and carries
    the one returning rule, at person grain."""

    @pytest.mark.asyncio
    async def test_the_guest_carries_campminder_age(self) -> None:
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[_guest(age=37.11)])

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].adults[0].age == 37.11

    @pytest.mark.asyncio
    async def test_a_missing_age_is_none_never_zero(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004, age=None), _guest(cm_id=1000005, last="Garcia", age=0)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert [p.adults[0].age for p in roster.parties] == [None, None]

    @pytest.mark.asyncio
    async def test_a_household_adult_carries_no_age(self) -> None:
        """A household-grain card is otherwise unchanged: its adults come from
        the family_camp_adults form, which has no age."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult()]},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].adults[0].age is None

    @pytest.mark.asyncio
    async def test_last_years_cabin_is_the_year_minus_one_adult_cabin_by_registry_name(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_weekend_attendees=[_adult_attendance(1000004)],
            fetch_adult_cabin_values=[_adult_cabin_value(1000004, "Old Meadow 1")],
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
            fetch_name_meanings=[_meaning(2025, "old meadow 1", "meadow-1")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].last_year_cabin == "Meadow House 1"
        repo.fetch_adult_cabin_values.assert_awaited_once_with(2025)
        repo.fetch_adult_weekend_attendees.assert_awaited_once_with(2025)

    @pytest.mark.asyncio
    async def test_an_unresolved_string_shows_as_typed(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_weekend_attendees=[_adult_attendance(1000004)],
            fetch_adult_cabin_values=[_adult_cabin_value(1000004, "  Ridge Hut  ")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].last_year_cabin == "Ridge Hut"

    @pytest.mark.asyncio
    async def test_no_enrolled_adult_weekend_last_year_means_no_cabin(self) -> None:
        """The value survives a cancellation (staff typed it before; nothing
        clears it). The cohort read is enrolled-only, so a cancelled year
        arrives as no attendance row at all."""
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_weekend_attendees=[],
            fetch_adult_cabin_values=[_adult_cabin_value(1000004, "Ridge Hut")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].last_year_cabin == ""

    @pytest.mark.asyncio
    async def test_a_guest_with_no_cabin_value_gets_none(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004), _guest(cm_id=1000005, last="Garcia")],
            fetch_adult_weekend_attendees=[_adult_attendance(1000004), _adult_attendance(1000005)],
            fetch_adult_cabin_values=[_adult_cabin_value(1000004, "Ridge Hut")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        by_person = {p.person_cm_id: p.last_year_cabin for p in roster.parties}
        assert by_person == {1000004: "Ridge Hut", 1000005: ""}

    @pytest.mark.asyncio
    async def test_two_weekends_last_year_prefer_this_boards_program(self) -> None:
        """The other weekend ends LATER, so the preference, not the
        latest-ending fallback, is what picks the board's own program."""
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_weekend_attendees=[
                _adult_attendance(1000004, ADULT_SESSION_LAST_YEAR),
                _adult_attendance(1000004, OTHER_ADULT_SESSION_LAST_YEAR),
            ],
            fetch_adult_cabin_values=[
                # Written before the board's own weekend ended -> attributed to it.
                _adult_cabin_value(1000004, "Ridge Hut", written="2025-10-10T12:00:00Z"),
                # Written between the two -> attributed to the later one.
                _adult_cabin_value(1000004, "Lake Cabin", written="2025-10-22T12:00:00Z"),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].last_year_cabin == "Ridge Hut"

    @pytest.mark.asyncio
    async def test_the_cohort_is_read_once_never_per_guest(self) -> None:
        """`build_person_housing` is per person (three reads and a resolver
        build); looping it would cost a whole-registry read per guest."""
        guests = [_guest(cm_id=1000004), _guest(cm_id=1000005, last="Garcia"), _guest(cm_id=1000006, last="Sam")]
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=guests,
            fetch_adult_weekend_attendees=[_adult_attendance(g.person_id) for g in guests],
            fetch_adult_cabin_values=[_adult_cabin_value(g.person_id, "Ridge Hut") for g in guests],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert repo.fetch_adult_cabin_values.await_count == 1
        assert repo.fetch_adult_weekend_attendees.await_count == 1
        # ONE resolver: the one `build_roster` already builds.
        assert repo.fetch_all_units.await_count == 1
        repo.fetch_person_cabin_values.assert_not_called()
        repo.fetch_person_adult_attendees.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_guest_with_a_prior_adult_weekend_is_returning(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004), _guest(cm_id=1000005, last="Garcia")],
            fetch_prior_adult_person_cm_ids={1000004},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        by_person = {p.person_cm_id: p.is_returning for p in roster.parties}
        assert by_person == {1000004: True, 1000005: False}
        repo.fetch_prior_adult_person_cm_ids.assert_awaited_once_with(2026)

    @pytest.mark.asyncio
    async def test_returning_is_keyed_on_the_person_not_the_household(self) -> None:
        """A guest's household id appearing in the FAMILY prior set says
        nothing about the guest: returning is by program family."""
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004)],
            fetch_prior_household_cm_ids={1000004, 2000001},
            fetch_prior_adult_person_cm_ids=set(),
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].is_returning is False

    @pytest.mark.asyncio
    async def test_the_lander_pays_for_none_of_the_adult_cohort_reads(self) -> None:
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_adult_cabin_values.assert_not_called()
        repo.fetch_adult_weekend_attendees.assert_not_called()
        repo.fetch_family_enrolled_household_cm_ids.assert_not_called()


def _need_value(person_cm_id: int, field_cm_id: int, value: str, year: int = 2026) -> Any:
    """One allowlisted adult need answer from the board-year cohort read."""
    return _rec(
        year=year,
        value=value,
        expand={"person": _rec(cm_id=person_cm_id), "field_definition": _rec(cm_id=field_cm_id)},
    )


ADULT_BATHROOM = 274053
ADULT_CPAP = 256933
HOUSING_ACCOMODATION = 274055
ADULT_OPT_OUT = 256935
ADULT_INFANT = 257248
OPT_OUT_MANDATORY = "No, I am only able to attend with this accommodation in place"
OPT_OUT_FLEXIBLE = "Yes, please register regardless of cabin type"


class TestAdultGuestNeedFlags:
    """kindred#2766: an adult-weekend guest's need glyphs come from the
    guest's OWN answers, at person grain -- never from a household's
    `family_camp_registrations` row."""

    @pytest.mark.asyncio
    async def test_each_answer_lights_its_flag_on_the_guest(self) -> None:
        guests = [
            _guest(cm_id=1000004),
            _guest(cm_id=1000005, last="Garcia"),
            _guest(cm_id=1000006, last="Kim"),
            _guest(cm_id=1000007, last="Patel"),
        ]
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=guests,
            fetch_adult_need_values=[
                _need_value(1000004, ADULT_BATHROOM, "Yes"),
                _need_value(1000004, ADULT_CPAP, "No"),
                _need_value(1000005, ADULT_CPAP, "Yes"),
                _need_value(1000006, HOUSING_ACCOMODATION, "Yes"),
                _need_value(1000006, ADULT_OPT_OUT, OPT_OUT_MANDATORY),
                _need_value(1000007, HOUSING_ACCOMODATION, "Yes"),
                _need_value(1000007, ADULT_OPT_OUT, OPT_OUT_FLEXIBLE),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        flags = {p.person_cm_id: p.flags for p in roster.parties}
        assert flags[1000004].needs_private_bathroom is True
        assert flags[1000004].needs_power is False
        assert flags[1000005].needs_power is True
        assert flags[1000006].needs_accommodation is True
        # The "No, I am only able to attend..." answer is the BLOCKER.
        assert flags[1000006].accommodation_is_mandatory is True
        # "Yes, please register regardless..." is the flexible pole.
        assert flags[1000007].needs_accommodation is True
        assert flags[1000007].accommodation_is_mandatory is False

    @pytest.mark.asyncio
    async def test_the_board_year_is_read_once_for_the_whole_cohort(self) -> None:
        guests = [_guest(cm_id=1000004), _guest(cm_id=1000005, last="Garcia")]
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=guests)

        await LodgingRosterService(repo).build_roster(2026, 1000002)

        repo.fetch_adult_need_values.assert_awaited_once_with(2026)

    @pytest.mark.asyncio
    async def test_a_guest_with_no_answers_has_no_needs(self) -> None:
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[_guest()])

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert not any(roster.parties[0].flags.model_dump().values())

    @pytest.mark.asyncio
    async def test_a_household_registration_does_not_light_a_guest(self) -> None:
        """Only about a third of adult-cohort households have a registration
        row, more than a quarter of a measured sample were false positives, and two guests of
        one household would share one flag. The guest's household `hh_9`
        carries every need here; the guest answered none of them."""
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_family_camp_registrations={
                "hh_9": _rec(
                    needs_private_bathroom=True,
                    needs_power=True,
                    needs_accommodation=True,
                    accommodation_is_mandatory=True,
                    has_infant=True,
                    needs_fridge=True,
                    needs_step_free=True,
                )
            },
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert not any(roster.parties[0].flags.model_dump().values())

    @pytest.mark.asyncio
    async def test_sensitive_values_never_reach_the_response(self) -> None:
        """⛔ Even rows the allowlisted read should never return -- a Race
        answer and a salary-bearing staff history record on the same guest --
        must not surface anywhere in the payload, nor light a flag."""
        race_marker = "Fictional-Race-Answer-7Q"
        salary_marker = "2025 History: Counselor, $4,200 stipend"
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_need_values=[
                _need_value(1000004, ADULT_BATHROOM, "Yes"),
                _need_value(1000004, 9100001, race_marker),
                _need_value(1000004, 9100002, salary_marker),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        payload = roster.model_dump_json()
        assert race_marker not in payload
        assert "4,200" not in payload
        assert "9100001" not in payload
        assert "9100002" not in payload
        lit = {name for name, value in roster.parties[0].flags.model_dump().items() if value}
        assert lit == {"needs_private_bathroom"}

    @pytest.mark.asyncio
    async def test_a_yes_to_the_infant_question_reaches_the_roster(self) -> None:
        """Owner ruling 2026-12-23: the roster's "Infant in party" chip and icon
        read this flag, so a guest who said Yes has to carry it."""
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_need_values=[_need_value(1000004, ADULT_INFANT, "Yes")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].flags.has_infant is True

    @pytest.mark.asyncio
    async def test_a_bathroom_guest_in_a_camper_cabin_carries_the_family_shape(self) -> None:
        """Owner ruling 2026-09-23: marks identical to the family boards. A
        bathroom-flagged guest placed in a shared cabin carries the same pair a
        family does -- the need, and a unit with no bathroom -- which is what
        draws the red "No bathroom in unit"."""
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_units=[_unit("u1", "cabin-7", "Cabin 7", bathroom="none")],
            fetch_assignments=[
                _rec(
                    household_cm_id=0,
                    person_cm_id=1000004,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="cabin-7", name="Cabin 7")]},
                )
            ],
            fetch_adult_need_values=[_need_value(1000004, ADULT_BATHROOM, "Yes")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        party = roster.parties[0]
        assert party.flags.needs_private_bathroom is True
        assert party.effective_bathroom == "none"

    @pytest.mark.asyncio
    async def test_a_family_board_does_not_read_it(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_adult_need_values.assert_not_called()

    @pytest.mark.asyncio
    async def test_the_lander_does_not_read_it(self) -> None:
        """No count reads a flag, so the summary would pay for a field nothing
        renders."""
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_adult_need_values.assert_not_called()


class TestFamilyLastYearCabinNeedsAttendance:
    """kindred#2767, folding in the FC5 staff report (owner ruling
    2026-09-23): the family card's last-year cabin needs ENROLLED attendance
    that year, as the journey has since kindred#2618. `cabin_assignment`
    survives a cancellation; some households showed a 2025 cabin for a
    year they did not attend."""

    @pytest.mark.asyncio
    async def test_a_household_that_did_not_attend_last_year_shows_no_cabin(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_cabin_assignments_by_household_cm_id={2000001: "Pine Cabin"},
            # Cancelled rows or none at all: either way, no enrolled row.
            fetch_family_enrolled_household_cm_ids={2000555},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].last_year_cabin == ""
        repo.fetch_family_enrolled_household_cm_ids.assert_awaited_once_with(2025)

    @pytest.mark.asyncio
    async def test_a_household_that_attended_last_year_keeps_its_cabin(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_cabin_assignments_by_household_cm_id={2000001: "Pine Cabin"},
            fetch_family_enrolled_household_cm_ids={2000001},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].last_year_cabin == "Pine Cabin"


class TestLastYearCabinReadsLiveRowsFrom2027:
    """kindred#2775, surfaces (b) and (c): once year - 1 >= 2026, both cards'
    last-year cabin reads the per-weekend CampMinder-layer rows. Enrollment is
    implied -- the ingest places only enrolled parties -- and a party without
    a live row on EVERY enrolled weekend keeps today's rule, never blank."""

    UNITS: ClassVar[list[SimpleNamespace]] = [
        _unit("u1", "meadow-1", "Meadow House 1"),
        _unit("u2", "lake-1", "Lake Cabin 1"),
    ]
    FC1_2026 = _rec(cm_id=1000001, end_date="2026-05-25 07:00:00.000Z")
    FC4_2026 = _rec(cm_id=1000004, end_date="2026-09-21 07:00:00.000Z")
    WW_2026 = _rec(cm_id=1000002, end_date="2026-10-18 07:00:00.000Z")

    def _enrolled_family(self, *sessions: Any) -> list[SimpleNamespace]:
        return [
            _rec(person_id=1000001, year=2026, expand={"person": _rec(household_id=2000001), "session": session})
            for session in sessions
        ]

    def _family_repo(self, **overrides: Any) -> MagicMock:
        defaults: dict[str, Any] = {
            "fetch_session": FAMILY_SESSION,
            "fetch_households": {"hh_1": _household()},
            "fetch_attendees_for_session": [_child()],
            "fetch_cabin_assignments_by_household_cm_id": {2000001: "Meadow House 1"},
            "fetch_all_units": self.UNITS,
        }
        defaults.update(overrides)
        return _repo(**defaults)

    @pytest.mark.asyncio
    async def test_a_2026_board_never_reads_live_rows_for_last_year(self) -> None:
        repo = self._family_repo(fetch_family_enrolled_household_cm_ids={2000001})

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].last_year_cabin == "Meadow House 1"
        repo.fetch_live_assignments.assert_not_called()

    @pytest.mark.asyncio
    async def test_the_family_card_reads_last_years_live_row(self) -> None:
        repo = self._family_repo(
            fetch_family_enrolled_attendees=self._enrolled_family(self.FC4_2026),
            fetch_live_assignments=[_live_hh_row(2026, 1000004, "u2")],
        )

        roster = await LodgingRosterService(repo).build_roster(2027, 1000001)

        assert roster.parties[0].last_year_cabin == "Lake Cabin 1"
        repo.fetch_live_assignments.assert_awaited_once_with(2026)
        repo.fetch_family_enrolled_attendees.assert_awaited_once_with(2026)

    @pytest.mark.asyncio
    async def test_two_live_weekends_prefer_this_boards_own_weekend(self) -> None:
        """The board is FC1's id (1000001, reused every season), and FC4 ends
        later -- so the preference, not the latest-ending fallback, decides."""
        repo = self._family_repo(
            fetch_family_enrolled_attendees=self._enrolled_family(self.FC1_2026, self.FC4_2026),
            fetch_live_assignments=[_live_hh_row(2026, 1000001, "u1"), _live_hh_row(2026, 1000004, "u2")],
        )

        roster = await LodgingRosterService(repo).build_roster(2027, 1000001)

        assert roster.parties[0].last_year_cabin == "Meadow House 1"

    @pytest.mark.asyncio
    async def test_the_family_card_without_every_weekend_live_keeps_todays_cabin(self) -> None:
        repo = self._family_repo(
            fetch_family_enrolled_attendees=self._enrolled_family(self.FC1_2026, self.FC4_2026),
            fetch_live_assignments=[_live_hh_row(2026, 1000004, "u2")],
        )

        roster = await LodgingRosterService(repo).build_roster(2027, 1000001)

        # Today's one cabin for the year -- still behind enrolled attendance.
        assert roster.parties[0].last_year_cabin == "Meadow House 1"

    @pytest.mark.asyncio
    async def test_an_undated_enrolled_weekend_still_counts_toward_every_weekend(self) -> None:
        """Coverage is keyed on the weekend's id, never on whether its end date
        parses: an undated FC1 enrollment with no live row must keep the year
        on today's rule, not let FC4's live row stand for the whole year
        (CodeRabbit, #2789)."""
        undated_fc1 = _rec(cm_id=1000001, end_date="")
        repo = self._family_repo(
            fetch_family_enrolled_attendees=self._enrolled_family(undated_fc1, self.FC4_2026),
            fetch_live_assignments=[_live_hh_row(2026, 1000004, "u2")],
        )

        roster = await LodgingRosterService(repo).build_roster(2027, 1000001)

        assert roster.parties[0].last_year_cabin == "Meadow House 1"

    @pytest.mark.asyncio
    async def test_the_family_card_fallback_still_needs_attendance(self) -> None:
        repo = self._family_repo(fetch_family_enrolled_attendees=[])

        roster = await LodgingRosterService(repo).build_roster(2027, 1000001)

        assert roster.parties[0].last_year_cabin == ""

    @pytest.mark.asyncio
    async def test_the_adult_card_reads_last_years_live_row(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_weekend_attendees=[_adult_attendance(1000004, self.WW_2026, year=2026)],
            fetch_adult_cabin_values=[_adult_cabin_value(1000004, "Ridge Hut", "2026-10-01T12:00:00Z", year=2026)],
            fetch_live_assignments=[_live_person_row(2026, 1000002, 1000004, "u2")],
            fetch_all_units=self.UNITS,
        )

        roster = await LodgingRosterService(repo).build_roster(2027, 1000002)

        assert roster.parties[0].last_year_cabin == "Lake Cabin 1"
        repo.fetch_live_assignments.assert_awaited_once_with(2026)

    @pytest.mark.asyncio
    async def test_the_adult_card_without_a_live_row_keeps_todays_rule(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_weekend_attendees=[_adult_attendance(1000004, self.WW_2026, year=2026)],
            fetch_adult_cabin_values=[_adult_cabin_value(1000004, "Ridge Hut", "2026-10-01T12:00:00Z", year=2026)],
            fetch_all_units=self.UNITS,
        )

        roster = await LodgingRosterService(repo).build_roster(2027, 1000002)

        assert roster.parties[0].last_year_cabin == "Ridge Hut"


class TestUnitsAndCounts:
    @pytest.mark.asyncio
    async def test_build_roster_passes_its_year_to_the_unit_fetch(self) -> None:
        """Units became year-scoped in 1500000141.

        `fetch_units` filters to one season now, and `build_roster` already
        receives the year for every other fetch on this TaskGroup -- the unit
        read must not be the one left reading every season at once.
        """
        repo = _repo(fetch_session=FAMILY_SESSION)

        await LodgingRosterService(repo).build_roster(2027, 1000001)

        repo.fetch_units.assert_awaited_once_with(2027)

    @pytest.mark.asyncio
    async def test_containers_are_in_the_payload_but_not_in_counts(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "gt-wawona", "Wawona", sleeps=7, is_container=True),
                _unit("u2", "gt-wawona-front", "Wawona Front", sleeps=4),
                _unit("u3", "gt-wawona-back", "Wawona Back", sleeps=3),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert len(roster.units) == 3
        assert any(u.is_container for u in roster.units)
        assert roster.counts.units_total == 2
        assert roster.counts.spots_family_available == 7  # 4 + 3, NOT 14

    @pytest.mark.asyncio
    async def test_sleeps_zero_is_unknown_not_zero(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=0),
                _unit("u2", "ridge-b", "Ridge B", sleeps=5),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-a"].sleeps is None
        assert by_code["ridge-b"].sleeps == 5
        assert roster.counts.units_capacity_unknown == 1
        assert roster.counts.spots_family_available == 5

    @pytest.mark.asyncio
    async def test_a_unit_with_no_coordinates_reports_none_on_both_axes(self) -> None:
        """kindred#1941. `sleeps` already maps 0 -> None in this service; an
        unset coordinate arrives as 0.0 and renders in the map's exact
        top-left corner, reading as a real placement.

        `LodgingUnitForm` omits the key when the field is blank, so a cabin
        added through the admin UI without coordinates is how this arrives.
        Every unit today carries real coordinates, and every one the 2026
        rollout adds does too -- this is latent, not live.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5, map_x=0, map_y=0)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].map_x is None
        assert roster.units[0].map_y is None

    @pytest.mark.asyncio
    async def test_area_sort_order_travels_from_the_expanded_area_to_the_summary(self) -> None:
        """kindred#2076: the board keys area order off the Manage screen's
        rank, which lives on the expanded `area.sort_order` column. It never
        reached the payload before this -- see `LodgingUnitSummary`.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", area_sort_order=7),
                _unit("u2", "cedar-a", "Cedar A", area_sort_order=2),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-a"].area_sort_order == 7
        assert by_code["cedar-a"].area_sort_order == 2

    @pytest.mark.asyncio
    async def test_a_unit_with_no_expanded_area_reports_zero_sort_order(self) -> None:
        """No `area` relation resolves (a dangling or unset link) means the
        service has nothing to rank by -- 0, the schema default, same
        treatment `area_code`/`area_name` already give a missing area.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", area_missing=True)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].area_sort_order == 0

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("map_x", "map_y"),
        [(0, 0.47), (0.31, 0)],
    )
    async def test_a_zero_on_one_axis_is_a_real_edge_coordinate(self, map_x: float, map_y: float) -> None:
        """The rule is PAIR-level, and this is the whole reason.

        `sleeps` is per-field because 0 beds is never meaningful. Coordinates
        are not: they are normalised 0-1 fractions (observed x 0.074-0.888,
        y 0.154-0.761), so a single-axis zero means "exactly on the map edge"
        -- legitimate, and nothing sits there today only by accident.

        Anyone who mirrors `sleeps` by writing an `_f_or_none()` and swapping
        it in ships a bug for a unit at (0, 0.47). `_f` sees one field and
        structurally cannot decide this; the fix belongs where both axes are
        read together.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5, map_x=map_x, map_y=map_y)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].map_x == map_x
        assert roster.units[0].map_y == map_y

    @pytest.mark.asyncio
    async def test_a_missing_coordinate_key_stays_none(self) -> None:
        """The admin form omits the key rather than sending 0 -- the shape
        that reaches the API first. It must not become 0.0 on the way out.

        The attributes are DELETED rather than set to `None`, because those
        are not the same input and only one of them is what this test is
        named for. They travel the same path today solely because `_f` reads
        `getattr(record, field, None)`; swap that for `record.map_x` and the
        omitted key raises AttributeError while a `None` fixture sails
        through, which is exactly the regression this test should catch.
        """
        unit = _unit("u1", "ridge-a", "Ridge A", sleeps=5)
        del unit.map_x
        del unit.map_y
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[unit],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].map_x is None
        assert roster.units[0].map_y is None

    @pytest.mark.asyncio
    async def test_reserved_units_stay_visible_but_leave_availability(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "le-shack", "Le Shack", sleeps=4, inventory_class="staff_default"),
            ],
            fetch_availability=[_rec(unit="u1", family_available=False, note="Program director")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-a"].family_available_override is False
        assert by_code["ridge-a"].is_family_available is False
        assert by_code["le-shack"].is_family_available is False
        # Both units stay VISIBLE in `roster.units` -- that is what this test
        # is named for, and it is unchanged. What changed is the counts: the
        # staff cabin does not land in `units_total` at all, because it was
        # never bookable and so cannot be held back. It is planning inventory
        # that is missing, not planning inventory that is unavailable.
        assert len(roster.units) == 2
        assert roster.counts.units_total == 1
        assert roster.counts.units_family_available == 0
        assert roster.counts.units_staff_housing == 1
        assert roster.counts.spots_family_available == 0

    @pytest.mark.asyncio
    async def test_a_write_in_on_a_building_reaches_the_rooms_beneath_it(self) -> None:
        # THE WIRING, not the resolver -- `TestWriteInCovers` pins the rule
        # itself. This is the pass that puts the answer on the payload, and it
        # is a SECOND pass over the summaries for a reason: a unit's cover can
        # come from a row on a unit built after it, so there is no single order
        # in which one pass sees every own-row it needs.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "House", is_container=True, default_combined=True),
                _unit("u2", "house-a", "House A", sleeps=4, parent_unit="u1"),
            ],
            # kindred#2382: occupancy lives in `lodging_write_ins` now. The row
            # is the same row -- unit, occupant, note -- moved out of the
            # boolean it used to share with the staff<->family role.
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="Back Monday")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        by_code = {u.code: u for u in roster.units}
        # The room holds no row of its own -- and is closed all the same.
        assert by_code["house-a"].family_available_override is None
        assert by_code["house-a"].write_ins != []
        assert by_code["house-a"].write_ins[0].unit_id == "u1"
        assert by_code["house-a"].write_ins[0].occupant_name == "Liam Garcia"
        assert by_code["house-a"].write_ins[0].note == "Back Monday"
        # And the building still reads as its own, so the card that holds the
        # row does not start attributing it elsewhere.
        assert by_code["house"].write_ins != []
        assert by_code["house"].write_ins[0].unit_code == "house"

    @pytest.mark.asyncio
    async def test_a_write_in_on_a_room_reaches_the_building_over_it(self) -> None:
        # The mirror, through the same pass: merge a building over a
        # written-into room and the room stops being drawn, so without this the
        # building's card said nothing about the caretaker in it.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "House", is_container=True, default_combined=True),
                _unit("u2", "house-a", "House A", sleeps=4, parent_unit="u1"),
            ],
            fetch_write_ins=[_rec(unit="u2", occupant_name="Ava Martinez", note="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["house"].write_ins != []
        assert by_code["house"].write_ins[0].unit_id == "u2"
        assert by_code["house"].write_ins[0].occupant_name == "Ava Martinez"

    @pytest.mark.asyncio
    async def test_an_ordinary_open_cabin_carries_no_cover_at_all(self) -> None:
        # The common case by far, and the one that must stay None: a cover on
        # every unit would close the whole board.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_availability=[],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].write_ins == []

    @pytest.mark.asyncio
    async def test_a_true_override_beats_a_false_default(self) -> None:
        """THIS scenario says "combined", overriding a registry default of split."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=False)],
            # `scenario="scn_1"` set explicitly, matching the call below:
            # this is what puts the row in the SCENARIO tier rather than the
            # weekend-level one -- see TestSlotMergeTiers for a row that
            # deliberately omits it.
            fetch_slot_merges=[_rec(unit="u1", combined=True, scenario="scn_1")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.units[0].is_combined is True

    @pytest.mark.asyncio
    async def test_a_false_override_beats_a_true_default(self) -> None:
        """The direction that dies if `.get(id)` grows a `, False` default.

        The registry says this container draws combined; THIS scenario has
        split it. An absent-row-means-False bug would make this container
        look combined no matter what the scenario says, which is exactly
        backwards -- it would make split unreachable whenever the default is
        combined.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=True)],
            fetch_slot_merges=[_rec(unit="u1", combined=False, scenario="scn_1")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.units[0].is_combined is False

    @pytest.mark.asyncio
    async def test_no_override_row_inherits_a_true_default(self) -> None:
        """No row at EITHER tier is INHERIT, not False -- the whole reason
        `override` and `session_override` are each a tri-state.
        `merge_by_unit.get(_s(unit, "id"), False)` would flatten the absent
        row to False here and this would fail: the registry default is True
        and nothing in this scenario, or at the weekend level, has touched
        it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=True)],
            fetch_slot_merges=[],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.units[0].is_combined is True

    @pytest.mark.asyncio
    async def test_the_unit_index_is_built_once_per_roster_call(self) -> None:
        """`_BathroomIndex`'s own docstring says built ONCE per roster/summary
        call, not once per consumer. kindred#2041 added a second consumer
        (`_build_counts`'s `_effective_sleeps`) and an early draft rebuilt the
        index there instead of reusing `_build_parties`'s -- caught in
        review, not by a test. This pins the invariant down so a future
        consumer cannot reintroduce the same duplicate walk.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
        )

        with patch.object(_BathroomIndex, "build", wraps=_BathroomIndex.build) as spy:
            await LodgingRosterService(repo).build_roster(2026, 1000001)

        spy.assert_called_once()


class TestShareabilityPassthrough:
    """kindred#2026. The unit's classification is READ, never re-derived here.

    The registry is canonical (`feedback_registry_no_silent_fallback`): the
    rule that produces `shareable` / `single_party` lives in exactly two
    places, the migration backfill and the Go loader, and this layer must not
    grow a third copy that could disagree with the stored column. So the only
    thing worth pinning here is that the value arrives intact and that an
    unclassified row surfaces as `unknown` rather than being guessed into
    either real answer.
    """

    @pytest.mark.asyncio
    async def test_the_stored_classification_reaches_the_payload(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=15, shareability="shareable"),
                _unit("u2", "hc-upstairs-1", "Upstairs 1", sleeps=4, shareability="single_party"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-a"].shareability == "shareable"
        assert by_code["hc-upstairs-1"].shareability == "single_party"

    @pytest.mark.asyncio
    async def test_an_unclassified_row_reads_unknown_not_a_guess(self) -> None:
        """An empty column is the ONE case a read-time default would be
        tempting, and the one where it would do the damage: `sleeps` 15 is
        exactly the shape the rule calls shareable, so a service that
        re-derived would answer `shareable` here off a column nobody set.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=15, shareability="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].shareability == "unknown"

    @pytest.mark.asyncio
    async def test_an_unrecognised_stored_value_reads_unknown_not_permissive(self) -> None:
        """A select gains values over time and a stale API build must not fail
        open. Anything this layer does not recognise degrades to `unknown`,
        the non-permissive state, rather than raising or passing through into
        a Literal the frontend has no branch for.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=15, shareability="two_parties_max")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].shareability == "unknown"


class TestCountsFollowTheDrawLevel:
    """The counts describe the population the BOARD DRAWS, at its resolved level.

    `_is_planning_inventory` already states the invariant these pin: "If the
    two drift, the Housing tab and the stats bar describe different weekends
    -- the board drawing one number of cards beside a bar reporting more units is
    exactly the disagreement this shape exists to prevent." A combined container is
    ONE space a family can hold; its rooms are not separately lettable and
    never draw their own card.

    Owner ruling, kindred#2041: a container's `sleeps` is a DELTA over its
    rooms -- the beds in space belonging to no single room, e.g. a futon on a
    landing -- never a whole-house total. A combined container's true
    capacity is therefore its own `sleeps` PLUS every LEAF beneath it, walked
    past any intermediate container rather than stopping at its immediate
    children. An unset container reads as a delta of zero (real, not
    "unknown") and still totals its measured rooms.

    "Measured" is load-bearing in that last sentence (kindred#1945's PR): a
    delta of zero over rooms that HAVE numbers is a real total, but a delta of
    zero over a room nobody counted -- or over no rooms at all -- is not. Any
    active leaf with `sleeps` unset makes its container UNKNOWN, so it counts
    in `units_capacity_unknown` and contributes no beds.
    """

    @pytest.mark.asyncio
    async def test_a_combined_container_counts_its_own_delta_plus_every_leaf_beneath_it(self) -> None:
        """7 (the container's own delta) + 3 + 3 (its rooms) = 13, not 7.

        Summing ONLY the rooms would report 6 and silently drop the space the
        container's own row measures; reading the container's row ALONE (the
        pre-#2041 behaviour) would report 7 and silently drop the rooms.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "gt-wawona", "Wawona", sleeps=7, is_container=True, default_combined=True),
                _unit("u2", "gt-wawona-front", "Wawona Front", sleeps=3, parent_unit="u1"),
                _unit("u3", "gt-wawona-back", "Wawona Back", sleeps=3, parent_unit="u1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.units_family_available == 1
        assert roster.counts.spots_family_available == 13

    @pytest.mark.asyncio
    async def test_a_combined_containers_sleeps_is_a_delta_not_a_whole_house_total(self) -> None:
        """The real shape kindred#2041 measured against production: a
        whole-let building's own `sleeps` records ONE piece of shared
        furniture (a futon on a landing), not the building's capacity. Its
        four rooms sleep 8 between them. The whole-house total is 9 -- the
        live defect was reporting 1.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "wl-lodge", "Lodge", sleeps=1, is_container=True, default_combined=True),
                _unit("u2", "wl-lodge-1", "Lodge Room 1", sleeps=2, parent_unit="u1"),
                _unit("u3", "wl-lodge-2", "Lodge Room 2", sleeps=2, parent_unit="u1"),
                _unit("u4", "wl-lodge-3", "Lodge Room 3", sleeps=2, parent_unit="u1"),
                _unit("u5", "wl-lodge-4", "Lodge Room 4", sleeps=2, parent_unit="u1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.spots_family_available == 9

    @pytest.mark.asyncio
    async def test_a_split_container_still_counts_its_rooms_and_not_itself(self) -> None:
        """The pre-feature behaviour, unchanged. Regression guard: the fix for
        the combined case must not start counting a grouping row that never
        gets a card.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "gt-wawona", "Wawona", sleeps=7, is_container=True),
                _unit("u2", "gt-wawona-front", "Wawona Front", sleeps=3, parent_unit="u1"),
                _unit("u3", "gt-wawona-back", "Wawona Back", sleeps=3, parent_unit="u1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 2
        assert roster.counts.spots_family_available == 6

    @pytest.mark.asyncio
    async def test_a_combined_ancestor_swallows_an_intermediate_container(self) -> None:
        """Top-down, first-true -- the same rule `drawnUnits` applies. Two
        nodes on one root-to-leaf path can both resolve combined; the higher
        one draws and nothing beneath it gets its OWN card, or the block's
        rooms would be counted under a card that does not exist.

        The total still walks THROUGH the intermediate container to the real
        LEAVES beneath it (10 + room1 3 + room2 3 = 16). The intermediate
        container's own `sleeps` (7) is not itself a leaf, so it is not
        added a second time -- only the outermost drawn container's own
        delta and the actual rooms count.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u0", "block", "The Block", sleeps=10, is_container=True, default_combined=True),
                _unit("u1", "house", "The House", sleeps=7, is_container=True, default_combined=True, parent_unit="u0"),
                _unit("u2", "r1", "Room 1", sleeps=3, parent_unit="u1"),
                _unit("u3", "r2", "Room 2", sleeps=3, parent_unit="u1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.spots_family_available == 16

    @pytest.mark.asyncio
    async def test_a_container_with_an_unmeasured_room_is_unknown_not_a_confident_undercount(self) -> None:
        """An unmeasured ACTIVE room leaves its container's total UNKNOWN.

        This reverses what this test asserted before. It used to pin "6, not
        unknown", on the reasoning that an unmeasured room gets "the same
        silent-skip treatment an unmeasured LEAF gets everywhere else". That
        reasoning does not hold: a STANDALONE unmeasured leaf is not skipped at
        all -- it returns None and lands in `units_capacity_unknown`. Only a
        leaf that happened to sit under a container was silently read as zero.

        It also contradicted the kindred#2041 delta ruling the container branch
        is built on. If the container's own `sleeps` is a DELTA over its rooms
        -- the futon on the landing, not the house -- then 6 plus two unknowns
        is unknown, and reporting 6 is a confident undercount of a house nobody
        has measured. `_build_counts`' own comment already said so ("only a
        genuinely unmeasured LEAF can still leave a total unknown"); the code
        was what disagreed.

        Latent, not live, when this changed: measured against the production
        snapshot, no active container had an unmeasured active leaf, so
        no reported number moved. It goes live the moment staff add a room with
        no bed count under a combined house.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "hc-house", "Combined House", sleeps=6, is_container=True, default_combined=True),
                _unit("u2", "hc-house-a", "Combined House A", sleeps=4, parent_unit="u1"),
                _unit("u3", "hc-house-b", "Combined House B", sleeps=0, parent_unit="u1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        # NOT 10. The house is not measured, so it contributes no bed count
        # and is flagged for measurement instead.
        assert roster.counts.spots_family_available == 0
        assert roster.counts.units_capacity_unknown == 1

    @pytest.mark.asyncio
    async def test_an_inactive_room_does_not_make_its_container_unknown(self) -> None:
        """Only an ACTIVE leaf counts, in both directions.

        A retired room contributes no beds to the total (the behaviour that
        was already there) and equally must not drag the whole house into
        `units_capacity_unknown` because nobody bothered to measure a room
        that is out of service.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "hc-house", "Combined House", sleeps=6, is_container=True, default_combined=True),
                _unit("u2", "hc-house-a", "Combined House A", sleeps=4, parent_unit="u1"),
                _unit("u3", "hc-house-b", "Combined House B", sleeps=0, parent_unit="u1", is_active=False),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.spots_family_available == 10
        assert roster.counts.units_capacity_unknown == 0

    @pytest.mark.asyncio
    async def test_an_unset_container_with_nothing_measured_beneath_it_is_unknown(self) -> None:
        """The degenerate case: no figure of its own, and no leaf to total.

        "Unset container" reads as a delta of ZERO only because its rooms
        supply the rest of the answer. With no rooms to supply it, zero is not
        a delta over anything -- it is the claim "this house sleeps nobody",
        which is never a measurement anyone took.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "hc-house", "Combined House", sleeps=0, is_container=True, default_combined=True),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.spots_family_available == 0
        assert roster.counts.units_capacity_unknown == 1

    @pytest.mark.asyncio
    async def test_a_combined_container_with_no_own_figure_still_totals_its_measured_rooms(self) -> None:
        """The inverse of the case where a container's own figure already
        includes measured common-space furniture: none was ever recorded for
        this house, and that is a real zero, not a missing measurement
        (kindred#2041) -- nearly every production container
        is in exactly this state. The card drawn still totals what its
        rooms report: 0 + 2 + 2 = 4, and the total is KNOWN.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "The House", sleeps=0, is_container=True, default_combined=True),
                _unit("u2", "r1", "Room 1", sleeps=2, parent_unit="u1"),
                _unit("u3", "r2", "Room 2", sleeps=2, parent_unit="u1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.units_capacity_unknown == 0
        assert roster.counts.spots_family_available == 4

    @pytest.mark.asyncio
    async def test_a_scenario_merge_moves_the_counts_the_same_way_the_default_does(self) -> None:
        """The counts read the RESOLVED level, not `default_combined`. A
        scenario that merges a house the registry leaves split must move the
        bar with the board, or the two disagree the moment anybody drags.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "The House", sleeps=7, is_container=True),
                _unit("u2", "r1", "Room 1", sleeps=3, parent_unit="u1"),
                _unit("u3", "r2", "Room 2", sleeps=3, parent_unit="u1"),
            ],
            fetch_slot_merges=[_rec(unit="u1", scenario="scn_1", combined=True)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.counts.units_total == 1
        assert roster.counts.spots_family_available == 13

    @pytest.mark.asyncio
    async def test_an_inactive_room_does_not_swell_a_combined_containers_total(self) -> None:
        """A decommissioned room stays in the registry (kindred#1899-adjacent
        history), but never contributes beds -- the same guard `drawn` already
        applies to a container's OWN row. The inactive room here carries a
        deliberately large `sleeps` (10) so the assertion fails loudly if the
        leaf walk ever stops filtering it out.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "The House", sleeps=5, is_container=True, default_combined=True),
                _unit("u2", "r1", "Room 1", sleeps=3, parent_unit="u1"),
                _unit("u3", "r2", "Room 2 (decommissioned)", sleeps=10, parent_unit="u1", is_active=False),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.spots_family_available == 8


class TestSlotMergeTiers:
    """resolve_combined's three tiers, exercised through the roster assembly.

    Highest first: THIS scenario's own `lodging_slot_merges` row, the
    WEEKEND-LEVEL row (`scenario == ""`, inherited by every scenario and seen
    on the CampMinder mirror), then `lodging_units.default_combined`.
    1500000140 added the middle tier -- these are the cases
    `TestUnitsAndCounts` above could not previously express, because
    `fetch_slot_merges` used to be skipped outright for the mirror and
    `scenario` was a required relation. A merge is a fact about the weekend,
    not only about a plan (LodgingBoard.tsx:100-104 makes the identical
    argument for availability), which is why the mirror participates here at
    all rather than only in TestScenarioResolution's call-count guards.
    """

    @pytest.mark.asyncio
    async def test_a_scenario_row_beats_a_weekend_level_row(self) -> None:
        """A scenario can un-combine a house the weekend has combined.

        Two rows on the same unit, different tiers: the weekend-level row
        says True, THIS scenario's own row says False. A resolver that only
        looked as far as the first row it found -- or that let the
        weekend-level tier shadow the scenario tier -- would report this
        container as combined in a plan that has explicitly split it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=False)],
            fetch_slot_merges=[
                _rec(unit="u1", combined=False, scenario="scn_1"),
                _rec(unit="u1", combined=True, scenario=""),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.units[0].is_combined is False

    @pytest.mark.asyncio
    async def test_a_weekend_level_false_beats_a_true_default(self) -> None:
        """The weekend has split a house the registry defaults to combined.

        No scenario row at all -- only the weekend-level one -- so this also
        proves the middle tier is reachable with an EMPTY scenario tier, not
        only when a scenario row happens to agree with it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=True)],
            fetch_slot_merges=[_rec(unit="u1", combined=False, scenario="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.units[0].is_combined is False

    @pytest.mark.asyncio
    async def test_a_weekend_level_true_beats_a_false_default(self) -> None:
        """The weekend has combined a house the registry defaults to split.

        The direction that dies if the weekend-level lookup grows a
        `, False` default the way the scenario one already guards against
        above: an absent-row-means-False bug at this tier would make a
        weekend-level combine unreachable whenever the registry default is
        split.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=False)],
            fetch_slot_merges=[_rec(unit="u1", combined=True, scenario="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.units[0].is_combined is True

    @pytest.mark.asyncio
    async def test_no_rows_at_either_tier_inherits_the_registry_default(self) -> None:
        """Nothing has touched this container, at any tier."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=True),
                _unit("u2", "le-shack", "Le Shack", sleeps=4, default_combined=False),
            ],
            fetch_slot_merges=[],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-wawona"].is_combined is True
        assert by_code["le-shack"].is_combined is False

    @pytest.mark.asyncio
    async def test_the_mirror_sees_a_weekend_level_row(self) -> None:
        """The whole point of 1500000140: the CampMinder mirror is no longer
        blind to `lodging_slot_merges`.

        No `scenario` argument at all -- this is the production/no-plan call,
        which used to skip `fetch_slot_merges` entirely (see
        TestScenarioResolution.test_no_scenario_never_reads_the_draft, which
        pinned `await_count == 0` for exactly this call before the reversal).
        The weekend-level row must still resolve, proving the mirror is not
        merely CALLING fetch_slot_merges now but actually seeing what it
        returns.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona", "Wawona", sleeps=7, default_combined=False)],
            fetch_slot_merges=[_rec(unit="u1", combined=True, scenario="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].is_combined is True
        repo.fetch_slot_merges.assert_awaited_once_with(2026, 1000001, "")

    @pytest.mark.asyncio
    async def test_parent_code_resolves_through_the_id_to_code_map(self) -> None:
        """`parent_unit` stores an id; the payload publishes the sibling's code."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "gt-wawona", "Wawona", sleeps=7, is_container=True),
                _unit("u2", "gt-wawona-front", "Wawona Front", sleeps=4, parent_unit="u1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-wawona-front"].parent_code == "gt-wawona"

    @pytest.mark.asyncio
    async def test_a_dangling_parent_id_yields_an_empty_parent_code(self) -> None:
        """`parent_unit` names an id absent from this batch of units.

        Distinct from "no parent set at all": that path never reaches
        `code_by_id` with a truthy key. This one does, misses, and must fall
        back to "" rather than leaking the raw id onto the wire -- exactly
        the failure mode `parent_code` exists to rule out. 1500000139's
        header flags this as live once `lodging_units` is year-scoped, which
        lands right after this branch.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "gt-wawona-front", "Wawona Front", sleeps=4, parent_unit="ghost-id")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].parent_code == ""

    @pytest.mark.asyncio
    async def test_staff_housing_leaves_the_planning_inventory_counts(self) -> None:
        """Staff housing was never inventory, so it is not "held back" either.

        `units_total` counting staff housing says staff took those cabins out of
        service this weekend. They were never in service -- they hold
        full-time staff who are not enrolled per session and never appear on
        a roster. Same for `units_capacity_unknown`: not one of them has a
        measured `sleeps` and none ever will, so counting them reads as a
        data-quality backlog somebody still owes.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "aspen-lodge", "Aspen Lodge", inventory_class="staff_default"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.units_family_available == 1
        assert roster.counts.units_staff_housing == 1
        assert roster.counts.units_capacity_unknown == 0

    @pytest.mark.asyncio
    async def test_a_write_in_surfaces_its_occupant_name_beside_the_note(self) -> None:
        """kindred#2078: a hold IS a write-in, and a write-in has an occupant.

        `occupant_name` is its own column, translated nowhere -- unlike `note`,
        which the API renames to `reason` on the way out. The two travel
        together so the card can print the occupant as a NAME and keep the
        note as the note.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_availability=[
                _rec(unit="u1", family_available=False, note="Kitchen lead, Fri-Sun", occupant_name="Emma Johnson")
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-a"].occupant_name == "Emma Johnson"
        assert by_code["ridge-a"].reason == "Kitchen lead, Fri-Sun"

    @pytest.mark.asyncio
    async def test_a_unit_with_no_availability_row_names_no_occupant(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_availability=[],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].occupant_name == ""

    @pytest.mark.asyncio
    async def test_a_released_staff_cabin_rejoins_the_planning_inventory(self) -> None:
        """Releasing is the whole reason the capability is kept."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "aspen-lodge", "Aspen Lodge", sleeps=4, inventory_class="staff_default"),
            ],
            fetch_availability=[_rec(unit="u2", family_available=True, note="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 2
        assert roster.counts.units_staff_housing == 0
        assert roster.counts.units_family_available == 2

    @pytest.mark.asyncio
    async def test_a_held_family_cabin_is_reserved_not_staff_housing(self) -> None:
        """The two must not blur: one is temporary, the other never was ours.

        A burst pipe closes a cabin for the weekend and it is still inventory
        -- it stays in `units_total` and out of `units_family_available`.
        Staff housing is not inventory at all. Folding both into one number is
        what made the old "reserved" count unreadable.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "ridge-b", "Ridge B", sleeps=4),
            ],
            fetch_availability=[_rec(unit="u2", family_available=False, note="Burst pipe")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 2
        assert roster.counts.units_family_available == 1
        assert roster.counts.units_staff_housing == 0

    @pytest.mark.asyncio
    async def test_staff_default_released_to_family_counts_as_available(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "manzanita-7", "New Trailer (Manzanitas)", sleeps=4, inventory_class="staff_default")
            ],
            fetch_availability=[_rec(unit="u1", family_available=True, note="")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_family_available == 1
        assert roster.counts.spots_family_available == 4

    @pytest.mark.asyncio
    async def test_unresolved_alias_and_unconfirmed_counts_are_surfaced(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5, is_confirmed=False),
                _unit("u2", "ridge-b", "Ridge B", sleeps=4, is_confirmed=False),
            ],
            count_open_unresolved_aliases=3,
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.unresolved_aliases == 3
        assert roster.counts.units_unconfirmed == 2

    @pytest.mark.asyncio
    async def test_unconfirmed_counts_the_same_population_as_units_total(self) -> None:
        """The stats bar divides one by the other, so they must agree.

        `count_unconfirmed_units` asked PocketBase for is_confirmed = false
        && is_container = false && is_active = true -- no inventory predicate.
        Once `units_total` stopped counting staff housing the two described
        different populations, and the bar's note reads "N of M cabins have
        unconfirmed amenities" off both. With every staff cabin unconfirmed it
        could claim more unconfirmed cabins than cabins, or trip its
        `unconfirmed >= unitsTotal` branch and report "No cabin amenities
        confirmed yet" while planning-inventory cabins were confirmed.

        The repository value is deliberately non-zero here: the count now comes
        from the units the roster already holds, so this pins that the stale
        fetch is not consulted.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5, is_confirmed=True),
                _unit("u2", "aspen-lodge", "Aspen Lodge", inventory_class="staff_default"),
            ],
            count_unconfirmed_units=1,
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 1
        assert roster.counts.units_staff_housing == 1
        assert roster.counts.units_unconfirmed == 0

    @pytest.mark.asyncio
    async def test_the_roster_no_longer_asks_pocketbase_for_the_unconfirmed_count(self) -> None:
        """One fewer fetch on both paths, because the units already say.

        Every unit is already in the payload with its `is_confirmed`, so the
        separate count query was a second answer to a question the roster could
        answer itself -- and the two could disagree.
        """
        repo = _repo(fetch_session=FAMILY_SESSION)
        await LodgingRosterService(repo).build_roster(2026, 1000001)
        repo.count_unconfirmed_units.assert_not_called()

    @pytest.mark.asyncio
    async def test_full_bathroom_group_merge_is_not_assumed_for_a_lone_unit(self) -> None:
        """A unit is evaluated as its own one-element slot in slice 1.

        One room alone does not get the whole group's bathroom, so it stays
        shared. Only merging every member of the group upgrades it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "gt-tioga-1", "Tioga 1", sleeps=4, bathroom="shared", bathroom_group="gt-tioga-12"),
                _unit("u2", "gt-tioga-2", "Tioga 2", sleeps=4, bathroom="shared", bathroom_group="gt-tioga-12"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.bathroom for u in roster.units} == {"shared"}


class TestPartyEffectiveBathroom:
    """kindred#2022 -- `RosterParty.effective_bathroom`, resolved against the
    OCCUPYING placement rather than any single unit's own view.

    `TestUnitsAndCounts.test_full_bathroom_group_merge_is_not_assumed_for_a_lone_unit`
    above pins that the units INVENTORY is unaffected by this fix -- it has
    no occupant, so `roster.units[*].bathroom` keeps evaluating one unit at
    a time. This class is the party-level half: the same exclusivity rule,
    now reachable, plus the container-inheritance arm #2022's re-measurement
    widened the issue to cover.

    SCORE ONLY: this field feeds matching/scoring. It is not surfaced as a
    claim to staff on any card or panel in this PR -- that is #1982's.
    """

    @pytest.mark.asyncio
    async def test_full_group_merge_upgrades_the_party_to_private(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Garcia Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Liam", last="Garcia")],
            fetch_units=[
                _unit("u1", "gt-tioga-1", "Tioga 1", sleeps=4, bathroom="shared", bathroom_group="gt-tioga-12"),
                _unit("u2", "gt-tioga-2", "Tioga 2", sleeps=4, bathroom="shared", bathroom_group="gt-tioga-12"),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1", "u2"],
                    expand={
                        "units": [
                            _rec(id="u1", code="gt-tioga-1", name="Tioga 1"),
                            _rec(id="u2", code="gt-tioga-2", name="Tioga 2"),
                        ]
                    },
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.is_merged_slot is True
        assert party.effective_bathroom == "private"
        # The units inventory has no occupant and is untouched by this fix.
        assert {u.bathroom for u in roster.units} == {"shared"}

    @pytest.mark.asyncio
    async def test_a_placement_naming_an_unindexed_code_is_unknown_not_scored_on_the_rest(self) -> None:
        """A code the index cannot resolve makes the WHOLE placement unknown.

        Skipping the absent code and scoring from whatever is left asserts a
        bathroom for a placement we cannot see all of: the party below spans
        two units, only one of which is in the registry, and that one is
        private. Answering "private" would claim exclusivity on the strength
        of half the evidence. `unknown` is the same answer the function
        already gives for an empty `unit_codes` -- absence of evidence, not
        evidence of a private bathroom.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            # Only u1 is in the registry. u2's code is named by the placement
            # but resolves to nothing -- a stale or not-yet-rolled-forward row.
            fetch_units=[
                _unit("u1", "gt-tioga-1", "Tioga 1", sleeps=4, bathroom="private", bathroom_group=""),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1", "u2"],
                    expand={
                        "units": [
                            _rec(id="u1", code="gt-tioga-1", name="Tioga 1"),
                            _rec(id="u2", code="gt-absent-9", name="Absent 9"),
                        ]
                    },
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].effective_bathroom == "unknown"

    @pytest.mark.asyncio
    async def test_partial_group_merge_stays_shared(self) -> None:
        """merge{Upstairs 1, Upstairs 2} leaves a third member of the group
        out, so the party does not clear the bar -- same fixture shape as
        `TestEffectiveBathroom.test_partial_group_merge_stays_shared`."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[
                _unit("u1", "hc-upstairs-1", "Upstairs 1", bathroom="shared", bathroom_group="hc-upstairs-hall"),
                _unit("u2", "hc-upstairs-2", "Upstairs 2", bathroom="shared", bathroom_group="hc-upstairs-hall"),
                _unit("u3", "hc-upstairs-3", "Upstairs 3", bathroom="shared", bathroom_group="hc-upstairs-hall"),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1", "u2"],
                    expand={
                        "units": [
                            _rec(id="u1", code="hc-upstairs-1", name="Upstairs 1"),
                            _rec(id="u2", code="hc-upstairs-2", name="Upstairs 2"),
                        ]
                    },
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].effective_bathroom == "shared"

    @pytest.mark.asyncio
    async def test_lone_leaf_in_a_group_stays_shared(self) -> None:
        """One occupant does not clear the bar alone. Party-level mirror of
        `test_full_bathroom_group_merge_is_not_assumed_for_a_lone_unit`."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[
                _unit("u1", "gt-tioga-1", "Tioga 1", bathroom="shared", bathroom_group="gt-tioga-12"),
                _unit("u2", "gt-tioga-2", "Tioga 2", bathroom="shared", bathroom_group="gt-tioga-12"),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="gt-tioga-1", name="Tioga 1")]},
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].effective_bathroom == "shared"

    @pytest.mark.asyncio
    async def test_genuinely_private_single_unit_passes_through(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[_unit("u1", "hc-upstairs-5", "Upstairs 5", bathroom="private")],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="hc-upstairs-5", name="Upstairs 5")]},
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].effective_bathroom == "private"

    @pytest.mark.asyncio
    async def test_whole_container_let_covering_its_bathroom_group_is_private(self) -> None:
        """A party placed on the CONTAINER id alone -- staff booked the whole
        container rather than naming its two bedrooms. The container's
        own row is bathroom="none" (a building is not a room), so without
        inheritance from its leaves this reads as no bathroom at all -- the
        "container whole-let" gap #2022's re-measurement widened the issue
        to cover, separate from the plain multi-leaf merge above.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[
                _unit("u1", "hc-dh", "Doctor's House", sleeps=6, is_container=True, default_combined=True),
                _unit(
                    "u2",
                    "hc-dh-a",
                    "Doctor's House A",
                    sleeps=3,
                    bathroom="shared",
                    bathroom_group="hc-dh-bath",
                    parent_unit="u1",
                ),
                _unit(
                    "u3",
                    "hc-dh-b",
                    "Doctor's House B",
                    sleeps=3,
                    bathroom="shared",
                    bathroom_group="hc-dh-bath",
                    parent_unit="u1",
                ),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="hc-dh", name="Doctor's House")]},
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.is_merged_slot is False  # one unit named -- the container itself
        assert party.effective_bathroom == "private"

    @pytest.mark.asyncio
    async def test_partial_container_stays_at_its_own_value(self) -> None:
        """A container whose leaves DISAGREE on a group has nothing to
        inherit, and reports its own registry row -- "none" -- unchanged."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[
                _unit("u1", "block", "The Block", sleeps=6, is_container=True, default_combined=True),
                _unit(
                    "u2", "block-a", "Block A", sleeps=3, bathroom="shared", bathroom_group="group-a", parent_unit="u1"
                ),
                _unit(
                    "u3", "block-b", "Block B", sleeps=3, bathroom="shared", bathroom_group="group-b", parent_unit="u1"
                ),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="block", name="The Block")]},
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].effective_bathroom == "none"

    @pytest.mark.asyncio
    async def test_a_retired_room_does_not_supply_the_placement_its_bathroom(self) -> None:
        """THE TWO LANES MUST AGREE, and this is the shape that split them.

        `_resolve_bathroom` (the empty-card lane) filters its leaf walk to
        `is_active`, on `_resolve_power_coverage`'s rule -- nobody can be
        placed in a retired room, so it does not answer for its building.
        This lane walked the same tree UNFILTERED, so a decommissioned room
        still spoke.

        The container below has one live room with no bathroom and one
        retired room that records a shared one, both in the same group. The
        card therefore says "no bathroom", correctly. Without the filter the
        placed party read `private` -- upgraded, because the retired room
        counted twice over: once to supply a bathroom nobody can use, and
        again to complete the group the exclusivity branch checks. Picker and
        placement disagreeing on one field is the defect class this whole
        change exists to close, so the two walks take the same filter.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[
                _unit("u1", "annex", "The Annex", sleeps=4, is_container=True, default_combined=True),
                _unit(
                    "u2",
                    "annex-1",
                    "Annex 1",
                    sleeps=2,
                    bathroom="none",
                    bathroom_group="annex-bath",
                    parent_unit="u1",
                ),
                _unit(
                    "u3",
                    "annex-2",
                    "Annex 2 (decommissioned)",
                    sleeps=2,
                    bathroom="shared",
                    bathroom_group="annex-bath",
                    is_active=False,
                    parent_unit="u1",
                ),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="annex", name="The Annex")]},
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.bathroom for u in roster.units}["annex"] == "none"
        assert roster.parties[0].effective_bathroom == "none"

    @pytest.mark.asyncio
    async def test_unplaced_party_is_unknown(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].effective_bathroom == "unknown"

    @pytest.mark.asyncio
    async def test_adult_weekend_party_gets_the_same_scoring(self) -> None:
        """Adult weekends place PERSONS, not households -- the resolver must
        not be wired to the household branch alone."""
        attendee = _rec(
            person_id=1000004,
            expand={
                "person": _rec(
                    cm_id=1000004,
                    first_name="Olivia",
                    last_name="Chen",
                    preferred_name="",
                    age=41,
                    grade=None,
                    household="hh_9",
                )
            },
        )
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[attendee],
            fetch_units=[
                _unit("u1", "gt-tioga-1", "Tioga 1", bathroom="shared", bathroom_group="gt-tioga-12"),
                _unit("u2", "gt-tioga-2", "Tioga 2", bathroom="shared", bathroom_group="gt-tioga-12"),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=0,
                    person_cm_id=1000004,
                    units=["u1", "u2"],
                    expand={
                        "units": [
                            _rec(id="u1", code="gt-tioga-1", name="Tioga 1"),
                            _rec(id="u2", code="gt-tioga-2", name="Tioga 2"),
                        ]
                    },
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].effective_bathroom == "private"


class TestPlacementOf:
    """`_placement_of` in isolation.

    The roster-level tests below thread it through households, attendees and
    counts, which is right for pinning the API response shape but too noisy
    for pinning the primitive's own rules -- ordering and unresolvable ids
    would be buried in party-assembly detail that has nothing to do with
    them.
    """

    def test_single_unit_returns_its_code(self) -> None:
        row = _rec(units=["u1"], expand={"units": [_rec(id="u1", code="ridge-a", name="Ridge A")]})

        assert LodgingRosterService._placement_of(row) == ("ridge-a", "Ridge A", False, ("ridge-a",))

    def test_two_units_read_as_a_merged_slot(self) -> None:
        row = _rec(
            units=["u1", "u2"],
            expand={
                "units": [
                    _rec(id="u1", code="gt-tioga-1", name="Tioga 1"),
                    _rec(id="u2", code="gt-tioga-2", name="Tioga 2"),
                ]
            },
        )

        placement = LodgingRosterService._placement_of(row)

        assert placement is not None
        code, name, merged, unit_codes = placement
        assert code == ""
        assert merged is True
        assert "Tioga 1" in name
        assert "Tioga 2" in name
        assert unit_codes == ("gt-tioga-1", "gt-tioga-2")

    def test_no_units_is_none(self) -> None:
        assert LodgingRosterService._placement_of(_rec(units=[], expand={})) is None

    def test_label_and_codes_order_follows_the_stored_relation_not_the_expand_order(self) -> None:
        """`expand` comes back from an IN-clause query, which PocketBase does
        not promise matches the relation field's own stored order. Building
        the label -- and unit_codes -- from `units` (the id list) rather than
        from `expand["units"]` directly keeps both stable across requests
        even if the query's row order is not."""
        row = _rec(
            units=["u2", "u1"],
            expand={
                "units": [
                    _rec(id="u1", code="gt-tioga-1", name="Tioga 1"),
                    _rec(id="u2", code="gt-tioga-2", name="Tioga 2"),
                ]
            },
        )

        placement = LodgingRosterService._placement_of(row)

        assert placement is not None
        assert placement.unit_name == "Tioga 2 + Tioga 1"
        assert placement.unit_codes == ("gt-tioga-2", "gt-tioga-1")

    def test_an_unresolvable_id_is_dropped_not_treated_as_a_full_orphan(self) -> None:
        """PocketBase tolerates a relation id whose target record is gone --
        its own cascade cleanup relies on that. The surviving id still places
        the party, as a single unit rather than a merge, instead of the whole
        row reading as unplaced."""
        row = _rec(units=["u1", "u_deleted"], expand={"units": [_rec(id="u1", code="ridge-a", name="Ridge A")]})

        assert LodgingRosterService._placement_of(row) == ("ridge-a", "Ridge A", False, ("ridge-a",))

    def test_a_row_naming_a_container_or_inactive_unit_still_places(self) -> None:
        """`_placement_of` has no opinion about bookability, only about
        whether the relation resolves. If it ever grew one, a row naming a
        container (or an inactive unit) would read as unresolvable -- and
        with zero units left, as no placement at all. That is a severe silent
        failure: the party would read as unplaced instead of showing where it
        was actually placed, and on a scenario there is no longer a mirror
        underneath to disguise it. Filtering what staff can PLACE a party onto
        belongs to the write path, not here.
        """
        row = _rec(
            units=["u1"],
            expand={"units": [_rec(id="u1", code="gt-wawona", name="Wawona", is_container=True, is_active=False)]},
        )

        assert LodgingRosterService._placement_of(row) is not None


class TestAssignments:
    @pytest.mark.asyncio
    async def test_household_assignment_resolves_to_a_unit(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="ridge-a", name="Ridge A")]},
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.unit_code == "ridge-a"
        assert party.unit_name == "Ridge A"
        assert party.is_merged_slot is False
        assert party.unit_codes == ["ridge-a"]
        assert roster.counts.parties_assigned == 1
        assert roster.counts.parties_unassigned == 0

    @pytest.mark.asyncio
    async def test_unplaced_party_has_empty_unit_codes(self) -> None:
        """The fallback path for a party with no assignment row at all: the
        lookup dict is empty, so `.get(key, default)` returns the DEFAULT
        rather than anything `_placement_of` built. A bare 3-tuple default
        would still satisfy that lookup and still unpack into
        unit_code/unit_name/is_merged_slot -- a plain tuple unpacks into
        however many names ask for it -- and only fail later, on
        `.unit_codes` attribute access, which a plain tuple does not have.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].unit_codes == []

    @pytest.mark.asyncio
    async def test_two_unit_assignment_reads_as_a_merged_slot(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Garcia Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Liam", last="Garcia")],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1", "u2"],
                    expand={
                        "units": [
                            _rec(id="u1", code="gt-wawona-front", name="Wawona Front"),
                            _rec(id="u2", code="gt-wawona-back", name="Wawona Back"),
                        ]
                    },
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.unit_code == ""
        assert party.is_merged_slot is True
        assert "Wawona Front" in party.unit_name
        assert "Wawona Back" in party.unit_name
        assert party.unit_codes == ["gt-wawona-front", "gt-wawona-back"]

    @pytest.mark.asyncio
    async def test_orphaned_assignment_leaves_the_party_unassigned(self) -> None:
        """lodging_assignments.units is optional, so deleting every unit it
        named leaves the row pointing at nothing. That is not a placement."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_assignments=[
                _rec(household_cm_id=2000001, person_cm_id=0, units=[], expand={}),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].unit_code == ""
        assert roster.counts.parties_assigned == 0
        assert roster.counts.parties_unassigned == 1
        assert roster.parties[0].unit_codes == []


class TestScenarioResolution:
    """Draft REPLACES truth, as summer's scenarios do (kindred#1974).

    The board has two modes, taken verbatim from summer: NO scenario is the
    CampMinder mirror and is read-only for everyone, and a SELECTED scenario is
    the draft and is editable. Selecting a scenario swaps the source of
    placements outright -- `useCohortBunkAssignments.ts:47` swaps the
    collection, and this does the same thing one layer down.

    A scenario therefore starts EMPTY and is seeded by an explicit copy
    (`LodgingWriteService.copy_from_mirror`). The overlay this replaced made a
    fresh scenario render the synced placements with no seed step, at the cost
    of a three-state table -- placed / tombstoned / untouched -- that summer
    does not have and that the board had to get right on every read and every
    write.

    Availability arrived at the same place by a different route. It was the one
    lodging read left as an overlay after kindred#1974, on the argument that
    nothing syncs into `lodging_availability` so there was no record of truth
    to replace. That argued only against a draft TWIN; it never established
    that availability varies by scenario, and it does not -- a burst pipe
    closes a cabin in every plan for that weekend. 1500000135 deleted the
    dimension outright, so there is now exactly one availability layer and a
    scenario reads it unchanged.
    """

    @pytest.mark.asyncio
    async def test_no_scenario_never_reads_the_draft(self) -> None:
        """Production mode costs exactly what it did before this layer existed."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert repo.fetch_draft_assignments.await_count == 0
        assert repo.fetch_scenario_availability.await_count == 0
        # REVERSED by 1500000140 (was `== 0`): a merge is a fact about the
        # weekend, not only about a plan, so the mirror is no longer skipped
        # here -- it reads the WEEKEND-LEVEL tier (`scenario = ""`) exactly
        # as a named scenario reads its own tier plus this one.
        # TestSlotMergeTiers.test_the_mirror_sees_a_weekend_level_row covers
        # the content this now returns, not just the call count.
        assert repo.fetch_slot_merges.await_count == 1

    @pytest.mark.asyncio
    async def test_a_scenario_never_reads_the_campminder_mirror(self) -> None:
        """The structural half of "no fall-through".

        Every behavioural test below could be satisfied by reading the mirror
        and then discarding it. This asserts the read is not issued at all,
        which is what makes "the scenario replaces the mirror" a property of
        the request rather than of the merge that follows it -- and is a
        session-scoped round trip saved per weekend on `/summary`.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert repo.fetch_assignments.await_count == 0
        assert repo.fetch_draft_assignments.await_count == 1
        # A named scenario CAN carry container overrides -- the same "one
        # source, chosen once" rule as the placements above.
        assert repo.fetch_slot_merges.await_count == 1

    @pytest.mark.asyncio
    async def test_a_draft_placement_is_what_the_scenario_shows(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "ridge-b", "Ridge B", sleeps=5),
            ],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="ridge-a", name="Ridge A")]},
                ),
            ],
            fetch_draft_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u2"],
                    expand={"units": [_rec(id="u2", code="ridge-b", name="Ridge B")]},
                ),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.parties[0].unit_code == "ridge-b"
        assert roster.counts.parties_assigned == 1

    @pytest.mark.asyncio
    async def test_a_party_with_no_draft_row_is_unplaced_in_the_scenario(self) -> None:
        """No draft row means UNPLACED, not "wherever CampMinder put them".

        This is the whole of kindred#1974 in one assertion, and the exact
        behaviour that inverted: under the overlay this party kept its synced
        cabin. A scenario is now a plan of its own, seeded by an explicit copy
        or by hand, and a party nobody placed in it is a party nobody placed.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(), "hh_2": _household("hh_2", 2000002, "The Garcia Family")},
            fetch_attendees_for_session=[
                _child(),
                _child(cm_id=1000002, first="Liam", last="Garcia", household_pb_id="hh_2"),
            ],
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_assignments=[
                _rec(
                    household_cm_id=2000002,
                    person_cm_id=0,
                    units=["u1"],
                    expand={"units": [_rec(id="u1", code="ridge-a", name="Ridge A")]},
                ),
            ],
            fetch_draft_assignments=[],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        placed = {p.display_name: p.unit_code for p in roster.parties}
        assert placed["The Garcia Family"] == "", "the mirror leaked into a scenario"
        assert roster.counts.parties_assigned == 0
        assert roster.counts.parties_unassigned == 2

    @pytest.mark.asyncio
    async def test_a_draft_row_naming_no_unit_reads_as_unplaced(self) -> None:
        """The retired tombstone degrades to what it always meant.

        Rows shaped like this exist on any database written before
        kindred#1974 -- an empty `units` set was how the overlay spelled
        "staff took this party off the board" -- and `deleteRefRecords` can
        still produce one by removing a placement's last unit id. Under
        replace semantics there is nothing left to suppress, so such a row is
        simply a row that places nobody. The write path no longer creates one:
        `PlacementWriteRequest.unit_ids` refuses an empty list, and DELETE is
        how a party is unplaced.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_draft_assignments=[
                _rec(household_cm_id=2000001, person_cm_id=0, units=[], expand={}),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert roster.parties[0].unit_code == ""
        assert roster.counts.parties_assigned == 0
        assert roster.counts.parties_unassigned == 1

    @pytest.mark.asyncio
    async def test_a_draft_placement_onto_two_units_reads_as_a_merged_slot(self) -> None:
        """The board can place a party across multiple rooms directly.

        There is no separate merge concept any more: any row -- synced or a
        scenario's own draft -- that names 2+ ids in `units` reads as merged.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_draft_assignments=[
                _rec(
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1", "u2"],
                    expand={
                        "units": [
                            _rec(id="u1", code="gt-tenaya-1", name="Tenaya 1"),
                            _rec(id="u2", code="gt-tenaya-2", name="Tenaya 2"),
                        ]
                    },
                ),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        party = roster.parties[0]
        assert "Tenaya 1" in party.unit_name
        assert "Tenaya 2" in party.unit_name
        assert party.is_merged_slot is True
        assert party.unit_codes == ["gt-tenaya-1", "gt-tenaya-2"]

    @pytest.mark.asyncio
    async def test_the_person_grain_resolves_independently(self) -> None:
        """Adult weekends place PERSONS, and the draft keys on that grain."""
        person = _rec(
            cm_id=1000001,
            first_name="Riley",
            last_name="Sam",
            preferred_name="",
            age=42,
            grade=0,
            household="hh_1",
        )
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_rec(person_id=1000001, expand={"person": person})],
            fetch_units=[_unit("u2", "ridge-b", "Ridge B", sleeps=5)],
            fetch_draft_assignments=[
                _rec(
                    household_cm_id=0,
                    person_cm_id=1000001,
                    units=["u2"],
                    expand={"units": [_rec(id="u2", code="ridge-b", name="Ridge B")]},
                ),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002, scenario="scn_1")

        assert roster.parties[0].unit_code == "ridge-b"

    @pytest.mark.asyncio
    async def test_a_scenario_reads_no_second_availability_layer(self) -> None:
        """The overlay is GONE: a scenario and the live plan see one table.

        This is the assertion that stops it being reintroduced. 1500000135
        deleted availability's scenario dimension rather than mirroring it with
        a draft twin, because availability is a fact about the WEEKEND and not
        about the plan -- a burst pipe closes a cabin in every scenario for
        that weekend, so there was never anything for a scenario to disagree
        about.

        Two assertions, because either alone is satisfiable by a half-fix: one
        read issued, and the scenario read not issued at all.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn123")

        repo.fetch_availability.assert_awaited_once()
        assert repo.fetch_scenario_availability.await_count == 0

    @pytest.mark.asyncio
    async def test_a_scenario_resolves_availability_identically_to_the_live_plan(self) -> None:
        """The behavioural half of the same fact.

        The previous specification had a scenario's own rows overlay the live
        ones. There is now one layer, so naming a scenario changes nothing
        about which cabins are open -- only which PLACEMENTS are read.
        """
        units = [
            _unit("u1", "ridge-a", "Ridge A", sleeps=5),
            _unit("u2", "ridge-b", "Ridge B", sleeps=4),
        ]
        availability = [_rec(unit="u1", family_available=False, note="Burst pipe")]
        service = LodgingRosterService(
            _repo(fetch_session=FAMILY_SESSION, fetch_units=units, fetch_availability=availability)
        )
        scenario_service = LodgingRosterService(
            _repo(fetch_session=FAMILY_SESSION, fetch_units=units, fetch_availability=availability)
        )

        live = await service.build_roster(2026, 1000001, include_private_notes=True)
        scoped = await scenario_service.build_roster(2026, 1000001, scenario="scn_1", include_private_notes=True)

        assert [u.is_family_available for u in live.units] == [u.is_family_available for u in scoped.units]
        assert live.counts.units_family_available == scoped.counts.units_family_available == 1
        by_code = {u.code: u for u in scoped.units}
        assert by_code["ridge-a"].family_available_override is False
        assert by_code["ridge-a"].reason == "Burst pipe"
        # No row for the second unit: absence means "ask the unit's role", which
        # is not the same answer as a stored False and must not be flattened
        # into one.
        assert by_code["ridge-b"].family_available_override is None


class TestMedicalFlagsAndNarrative:
    @pytest.mark.asyncio
    async def test_the_narrative_never_reaches_the_roster_payload(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Smith Family")},
            fetch_attendees_for_session=[_child(cm_id=1000001, first="Noah", last="Smith", age=12, grade=7)],
            fetch_family_camp_registrations={"hh_1": _rec(needs_power=True)},
            fetch_family_camp_medical={"hh_1": _rec(cpap_info="Uses a CPAP nightly and needs an outlet")},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        party = roster.parties[0]
        assert party.flags.needs_power is True
        # The narrative itself must not appear anywhere in the payload.
        assert "CPAP nightly" not in roster.model_dump_json()

    @pytest.mark.asyncio
    async def test_the_roster_never_reads_the_years_medical_narratives(self) -> None:
        """kindred#1889, and the reason the fix is a deletion.

        `has_medical_narrative` was the ONLY consumer of the whole-year
        `family_camp_medical` map in this read path. Deriving a boolean that
        was true for every household cost a fetch of every household's
        narrative into API memory on every roster build.

        The gated endpoint is unaffected: `get_household_medical` reads ONE
        household through `fetch_medical_for_household`, which is a different
        repository call and is what `Permission.BUNKING_MANAGE` actually guards
        (kindred#2312 retargeted the gate from the now-removed `lodging.phi`).
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_medical={"hh_1": _rec(cpap_info="Uses a CPAP nightly")},
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_family_camp_medical.assert_not_called()

    @pytest.mark.asyncio
    async def test_the_summary_never_reads_the_years_medical_narratives(self) -> None:
        """The lander inherits the same read helpers, so it inherits the win.

        `build_summary` hoists the year-scoped reads out of its per-weekend
        loop, and the medical map was one of them.
        """
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_medical={"hh_1": _rec(cpap_info="Uses a CPAP nightly")},
        )

        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_family_camp_medical.assert_not_called()

    @pytest.mark.asyncio
    async def test_cpap_narrative_alone_does_not_imply_power(self) -> None:
        """kindred#1875: many households answered a CPAP field to say their need
        is a bathroom and explicitly *not* CPAP-related. Their narrative lands
        in cpap_info, so inferring needs_power from narrative presence -- which
        this service used to do -- gives them an outlet instead of a bathroom.
        The ingest layer classifies at the option level; this surface obeys it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[_child(cm_id=1000001, first="Olivia", last="Chen", age=10, grade=5)],
            fetch_family_camp_registrations={"hh_1": _rec(needs_power=False, needs_private_bathroom=True)},
            fetch_family_camp_medical={
                "hh_1": _rec(
                    cpap_info="Bathroom or other housing accommodation for a medical (not CPAP related) reason needed"
                )
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        flags = roster.parties[0].flags
        assert flags.needs_power is False
        assert flags.needs_private_bathroom is True

    @pytest.mark.asyncio
    async def test_bathroom_need_comes_from_the_derived_column(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[_child(cm_id=1000001, first="Olivia", last="Chen", age=10, grade=5)],
            fetch_family_camp_registrations={"hh_1": _rec(needs_private_bathroom=True)},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.needs_private_bathroom is True

    @pytest.mark.asyncio
    async def test_fridge_need_comes_from_the_derived_column(self) -> None:
        """kindred#2224. Derived in the SYNC layer from the accommodation
        narrative and read here as a column, for the same reason the three
        flags above are: the narrative is PHI-adjacent, so only the boolean
        crosses into a payload this service builds."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[_child(cm_id=1000001, first="Olivia", last="Chen", age=10, grade=5)],
            fetch_family_camp_registrations={"hh_1": _rec(needs_fridge=True)},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.needs_fridge is True

    @pytest.mark.asyncio
    async def test_step_free_need_comes_from_the_derived_column(self) -> None:
        """kindred#2438. Derived in the SYNC layer from the accommodation
        narrative ALONE since the 2026-08-23 owner ruling, and read here as a
        column for the same reason `needs_fridge` above is: the narrative is
        PHI-adjacent, so only the boolean crosses into a payload this service
        builds."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[_child(cm_id=1000001, first="Olivia", last="Chen", age=10, grade=5)],
            fetch_family_camp_registrations={"hh_1": _rec(needs_step_free=True)},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.needs_step_free is True

    @pytest.mark.asyncio
    async def test_has_infant_reaches_the_roster(self) -> None:
        """kindred#1876: Adult-Infant was loaded every sync and discarded. An
        infant changes what a unit has to provide, so it reaches the board."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[_child(cm_id=1000001, first="Olivia", last="Chen", age=10, grade=5)],
            fetch_family_camp_registrations={"hh_1": _rec(has_infant=True)},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_infant is True

    @pytest.mark.asyncio
    async def test_get_household_medical_returns_the_narrative(self) -> None:
        repo = _repo(
            fetch_household_by_cm_id=_rec(id="hh_1", cm_id=2000001),
            fetch_medical_for_household=_rec(cpap_info="Uses a CPAP nightly", allergy_info="Peanut"),
        )
        result = await LodgingRosterService(repo).get_household_medical(2026, 2000001)

        assert result.household_cm_id == 2000001
        assert result.cpap_info == "Uses a CPAP nightly"
        assert result.allergy_info == "Peanut"
        # The medical read is anchored to the household the caller asked for.
        repo.fetch_medical_for_household.assert_awaited_once_with(2026, "hh_1")
        # ...and no whole-year map was materialised to get there.
        repo.fetch_households.assert_not_awaited()
        repo.fetch_family_camp_medical.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_get_household_medical_for_an_unknown_household_is_empty(self) -> None:
        result = await LodgingRosterService(_repo()).get_household_medical(2026, 9999999)

        assert result.household_cm_id == 9999999
        assert result.cpap_info == ""

    @pytest.mark.asyncio
    async def test_get_household_medical_reads_an_unanswered_gate_as_unknown(self) -> None:
        """The column's empty string is "never asked", never a denial.

        In 2026 a quarter of the households never answered the allergy gate and
        almost half answered it No; rendering the first as "no" would tell staff a family
        declined a question they were never shown.
        """
        repo = _repo(
            fetch_household_by_cm_id=_rec(id="hh_1", cm_id=2000001),
            fetch_medical_for_household=_rec(allergy_gate="yes", dietary_gate="no", physician_gate=""),
        )
        result = await LodgingRosterService(repo).get_household_medical(2026, 2000001)

        assert result.allergy_gate == "yes"
        assert result.dietary_gate == "no"
        assert result.physician_gate == "unknown"

    @pytest.mark.asyncio
    async def test_get_household_medical_reads_a_value_outside_the_vocabulary_as_unknown(
        self,
    ) -> None:
        """A garbage NON-EMPTY value falls back to "unknown" rather than raising.

        Only the empty-string case was pinned above. `_gate`'s own docstring
        promises this: a value outside the vocabulary should read as "unknown"
        so the panel shows no pill, rather than the endpoint 500ing on a row a
        future migration widened.
        """
        repo = _repo(
            fetch_household_by_cm_id=_rec(id="hh_1", cm_id=2000001),
            fetch_medical_for_household=_rec(allergy_gate="maybe"),
        )
        result = await LodgingRosterService(repo).get_household_medical(2026, 2000001)

        assert result.allergy_gate == "unknown"


class TestChildUnderTwoFlag:
    """The COMPUTED baby/toddler mark (staff ruling, 2026-08-21).

    `has_infant` beside it is form-declared (CampMinder Adult-Infant) and is
    dead-by-construction on family weekends -- false on every production
    `family_camp_registrations` row there, because the source question is only
    answered on adult sessions. So this flag is computed at roster build time
    from the children's real birthdates instead, against the session's start
    date.

    TWO deliberate distinctions from the 18-month bed rule beside it
    (`_consumes_a_bed`):

      * TWENTY-FOUR months, not 18 -- "is there a baby or toddler in this
        party" is a different question from "does this child need a bed".
      * OPPOSITE POLARITY on the unknowns. The bed rule falls back toward
        KEEPING the bed; this icon ASSERTS knowledge, so a missing or
        unparseable birthdate, or an unreadable session start, contributes
        FALSE. An absent mark reads as "nothing known", never as "no baby".

    Birthdates are computed relative to FAMILY_SESSION's start_date
    (2026-09-04), never to today -- `persons.age` is a snapshot and is
    forbidden as a threshold input.
    """

    @pytest.mark.asyncio
    async def test_a_child_23_months_at_session_start_sets_the_flag(self) -> None:
        # Born 2024-10-04: exactly 23 completed months on 2026-09-04. The
        # older sibling beside them proves ANY-child semantics.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=9, birthdate="2017-05-01"),
                _child(cm_id=1000002, first="Liam", last="Johnson", age=1, grade=0, birthdate="2024-10-04"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_child_under_two is True

    @pytest.mark.asyncio
    async def test_exactly_24_months_at_session_start_is_not_under_two(self) -> None:
        # Born 2024-09-04: the second birthday-in-months lands ON the session
        # start, so the child is two and the mark does not draw. The boundary
        # is `< 24`, matching the bed rule's `>=` shape at its own threshold.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=2, grade=0, birthdate="2024-09-04"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_child_under_two is False

    @pytest.mark.asyncio
    async def test_a_missing_birthdate_contributes_false(self) -> None:
        # OPPOSITE of the bed rule's fallback: no birthdate keeps the BED, but
        # it never draws the ICON -- the mark asserts knowledge we lack.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=1, grade=0, birthdate=""),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_child_under_two is False

    @pytest.mark.asyncio
    async def test_an_unparseable_birthdate_contributes_false(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=1, grade=0, birthdate="not-a-date"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_child_under_two is False

    @pytest.mark.asyncio
    async def test_adults_and_older_children_never_set_the_flag(self) -> None:
        # A full household -- two adults, one school-age child -- and nothing
        # under two. Adults have no birthdate column at all in
        # `family_camp_adults`; only the CHILDREN are read.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=9, birthdate="2017-05-01"),
            ],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "Samuel Johnson")]},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_child_under_two is False

    @pytest.mark.asyncio
    async def test_a_person_grain_party_is_false(self) -> None:
        # Adult weekends enrol individuals; there are no children to read, so
        # the flag rides the Pydantic default and never computes.
        attendee = _rec(
            person_id=1000004,
            expand={
                "person": _rec(
                    cm_id=1000004,
                    first_name="Olivia",
                    last_name="Chen",
                    preferred_name="",
                    age=41,
                    grade=None,
                    household="hh_9",
                )
            },
        )
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[attendee])

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.parties[0].grain == "person"
        assert roster.parties[0].flags.has_child_under_two is False

    @pytest.mark.asyncio
    async def test_a_missing_session_start_date_contributes_false(self) -> None:
        # The same broken-weekend path that switches the bed discount off --
        # but where THAT rule keeps every bed, THIS one draws no icon: with no
        # session date there is no "at session start" to assert.
        undated = _rec(
            id="sess_1",
            cm_id=1000001,
            name="Family Camp 1",
            session_type="family",
            year=2026,
            start_date="",
            end_date="2026-09-07",
            sort_order=1,
        )
        repo = _repo(
            fetch_session=undated,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=1, grade=0, birthdate="2026-07-01"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_child_under_two is False


class TestPartyChildIsUnderTwo:
    """`PartyChild.is_under_two` (kindred#2480): the per-child twin of
    `TestChildUnderTwoFlag`'s household-level `has_child_under_two`.

    Same birthdate source and the same `UNDER_TWO_MONTHS = 24` threshold, so
    the filter and the per-child mark can never disagree -- see
    `_party_child`'s docstring on why this is the one mapping the roster and
    the journey both share.

    Fixtures here are `_rec(...)` -- a `SimpleNamespace` -- not a dict:
    `_s`/`_i`/`_f` read fields with `getattr`, which a plain dict never
    satisfies (it silently falls through to each accessor's default instead
    of raising), so a dict fixture would make every one of these pass or fail
    for the wrong reason.
    """

    def test_party_child_is_under_two_from_birthdate_not_age(self) -> None:
        """`age` is CampMinder's yy.mm snapshot and marks a few rostered
        children who are not under two. The flag must read birthdate."""
        # 25 completed months at session start: age rounds to 2, birthdate says no.
        child = _rec(cm_id=1000001, first_name="Olivia", last_name="Chen", age=2.01, birthdate="2024-05-01")
        result = _party_child(child, session_start=date(2026, 6, 1))
        assert result.is_under_two is False

    def test_party_child_is_under_two_true_under_24_months(self) -> None:
        child = _rec(cm_id=1000002, first_name="Riley", last_name="Sam", age=1.05, birthdate="2025-01-01")
        result = _party_child(child, session_start=date(2026, 6, 1))
        assert result.is_under_two is True

    def test_party_child_is_under_two_false_without_a_reference_date(self) -> None:
        """Absent mark reads as 'nothing known', never as 'no baby' -- the
        same polarity `_has_child_under_two` documents."""
        child = _rec(cm_id=1000003, first_name="Emma", last_name="Johnson", age=1.0, birthdate="2025-01-01")
        assert _party_child(child).is_under_two is False

    def test_party_child_is_under_two_false_without_a_birthdate(self) -> None:
        child = _rec(cm_id=1000004, first_name="Samuel", last_name="Johnson", age=1.0, birthdate="")
        assert _party_child(child, session_start=date(2026, 6, 1)).is_under_two is False


class TestPartyChildGradeName:
    """`PartyChild.grade_name` (kindred#2779): the grade staff read.

    `grade` cannot tell kindergarten from "no grade" -- both are 0 -- and
    reads -1 for Pre-K, so the panels display `grade_name` instead. An empty
    column means CampMinder has no grade, and publishes as None.
    """

    def test_party_child_publishes_grade_name(self) -> None:
        child = _rec(cm_id=1000001, first_name="Emma", last_name="Johnson", grade=-1, grade_name="Pre-K")
        result = _party_child(child)
        assert result.grade_name == "Pre-K"

    def test_party_child_kindergarten_keeps_its_name(self) -> None:
        child = _rec(cm_id=1000002, first_name="Liam", last_name="Garcia", grade=0, grade_name="K")
        assert _party_child(child).grade_name == "K"

    def test_party_child_without_a_grade_publishes_none(self) -> None:
        child = _rec(cm_id=1000003, first_name="Noah", last_name="Martinez", grade=0, grade_name="")
        assert _party_child(child).grade_name is None


class TestBedExemptChildFlag:
    """`has_bed_exempt_child` feeds the baby mark's capacity note (staff
    ruling, 2026-08-21, supersedes the kindred#2212 inline icon).

    The flag MUST be derived from the same `_consumes_a_bed` call that
    discounts `party_size` -- one calculation, so the tooltip's "doesn't
    count toward capacity" and the bed count itself can never disagree.
    That inherits the bed rule's conservatism wholesale: sentinel age,
    missing birthdate, unreadable session start all KEEP the bed, and a
    kept bed is never claimed exempt.
    """

    @pytest.mark.asyncio
    async def test_a_17_month_old_is_bed_exempt(self) -> None:
        # Born 2025-04-04: 17 completed months on 2026-09-04 -- under the
        # 18-month bed rule, so exempt, and party_size already discounts them.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=1, grade=0, birthdate="2025-04-04"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_bed_exempt_child is True
        assert roster.parties[0].flags.has_child_under_two is True

    @pytest.mark.asyncio
    async def test_a_19_month_old_is_under_two_but_not_bed_exempt(self) -> None:
        # Born 2025-02-04: 19 completed months -- past the 18-month bed rule
        # but under the 24-month mark. THE differential case: the icon draws,
        # the capacity note must not.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=1, grade=0, birthdate="2025-02-04"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_bed_exempt_child is False
        assert roster.parties[0].flags.has_child_under_two is True

    @pytest.mark.asyncio
    async def test_the_unknown_age_sentinel_is_never_claimed_exempt(self) -> None:
        # Same fixture shape as the bed rule's sentinel test: age == 0.0 with
        # a newborn birthdate beside it. `_consumes_a_bed` keeps the bed, so
        # the tooltip must not claim the child doesn't count -- they do.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=0.0, birthdate="2026-08-01"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_bed_exempt_child is False

    @pytest.mark.asyncio
    async def test_a_missing_birthdate_is_never_claimed_exempt(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", age=1, grade=0, birthdate=""),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].flags.has_bed_exempt_child is False


class TestBuildSummary:
    """The lander's batched read.

    It exists for one reason: `build_roster` makes sixteen reads of which TEN
    are constant across every weekend of the year -- eight year-scoped, plus
    kindred#2332's two year-agnostic registry-naming reads -- so filling a
    lander weekend-by-weekend repeats that year-wide work once per weekend.
    The point of these tests is that the batch does it ONCE and still agrees
    with the roster.

    The constant count has only ever grown: kindred#2075 added last year's
    cabins, kindred#2330 the raw request answers, kindred#2332 the naming
    pair; kindred#1889 removed the whole-year medical read from both paths.
    The lander batches SIX of the ten and declines four -- see
    `test_the_lander_never_reads_last_years_cabins`,
    `test_the_lander_summary_does_not_pay_for_the_raw_request_read` and
    `test_the_lander_pays_for_neither_registry_read`.
    """

    @pytest.mark.asyncio
    async def test_year_scoped_reads_happen_once_for_the_whole_year(self) -> None:
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])
        service = LodgingRosterService(repo)

        await service.build_summary(2026)

        # Six year-scoped fetches, two weekends: each must still be one call.
        # `fetch_family_camp_medical` was the eighth until kindred#1889 deleted
        # its only consumer, and `count_unconfirmed_units` the seventh until
        # `_build_counts` started counting `is_confirmed` off the units it
        # already holds -- see the assertions below, which pin that neither is
        # read at all rather than merely read once.
        for method in (
            "fetch_units",
            "fetch_households",
            "fetch_prior_household_cm_ids",
            "fetch_family_camp_adults",
            "fetch_family_camp_registrations",
            "count_open_unresolved_aliases",
        ):
            assert getattr(repo, method).await_count == 1, f"{method} was not batched"

        repo.fetch_family_camp_medical.assert_not_called()
        repo.count_unconfirmed_units.assert_not_called()

    @pytest.mark.asyncio
    async def test_the_lander_never_reads_last_years_cabins(self) -> None:
        """kindred#2075's read belongs to the ROSTER, not the lander.

        `build_summary` shares `_build_parties`, but it keeps only
        `_build_counts`' numbers off the result -- no `WeekendSummaryEntry`
        carries a party. Fetching a whole prior year of registrations and
        households to fill a field nothing reads would put the cost back that
        kindred#1963 bought out.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_cabin_assignments_by_household_cm_id.assert_not_called()

    @pytest.mark.asyncio
    async def test_session_scoped_reads_happen_once_per_weekend(self) -> None:
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])
        service = LodgingRosterService(repo)

        await service.build_summary(2026)

        for method in ("fetch_availability", "fetch_assignments", "fetch_attendees_for_session"):
            assert getattr(repo, method).await_count == 2, f"{method} should be per-weekend"

    @pytest.mark.asyncio
    async def test_build_summary_passes_its_year_to_the_unit_fetch(self) -> None:
        """The batched sibling of `build_roster`'s equivalent guard.

        Both methods carry their own TaskGroup calling `fetch_units`, so
        fixing one and leaving the other is the half-fix this file's own
        `test_the_summary_reads_no_second_availability_layer` warns about.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2027)

        repo.fetch_units.assert_awaited_once_with(2027)

    @pytest.mark.asyncio
    async def test_a_scenario_reads_the_draft_per_weekend_and_the_mirror_never(self) -> None:
        """The lander resolves a scenario exactly as the roster does.

        A `/summary` that still read `lodging_assignments` under a scenario
        would report a family placed while the page it links to shows them
        unplaced -- the two disagreeing by resolving the scenario differently
        rather than by drifting apart in code.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026, scenario="scn_1")

        assert repo.fetch_assignments.await_count == 0
        assert repo.fetch_draft_assignments.await_count == 2

    @pytest.mark.asyncio
    async def test_the_summary_reads_no_second_availability_layer(self) -> None:
        """`build_summary` has its OWN TaskGroup, and that is the whole point.

        Fixing `build_roster` and leaving this one is the obvious half-fix --
        the two methods carry parallel blocks that must be edited separately --
        and this is the test that catches it. One availability read per
        weekend, with or without a scenario.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026, scenario="scn123")

        assert repo.fetch_availability.await_count == 2

    @pytest.mark.asyncio
    async def test_returns_one_entry_per_weekend_carrying_its_identity(self) -> None:
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])
        service = LodgingRosterService(repo)

        summary = await service.build_summary(2026)

        assert summary.year == 2026
        assert [entry.session.session_cm_id for entry in summary.weekends] == [1000001, 1000002]
        assert [entry.session.session_type for entry in summary.weekends] == ["family", "adult"]

    @pytest.mark.asyncio
    async def test_counts_match_what_the_roster_reports_for_the_same_weekend(self) -> None:
        """The lander links to the roster; they must not disagree about it."""
        units = [
            _unit("u1", "ridge-a", "Ridge A", sleeps=5),
            _unit("u2", "wawona", "Wawona", sleeps=7, is_container=True),
        ]
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION], fetch_session=FAMILY_SESSION, fetch_units=units)
        service = LodgingRosterService(repo)

        summary = await service.build_summary(2026)
        roster = await service.build_roster(2026, 1000001)

        assert summary.weekends[0].counts == roster.counts

    @pytest.mark.asyncio
    async def test_counts_match_the_roster_under_a_scenario_too(self) -> None:
        """The same guarantee, under replace semantics.

        Before the draft layer the two endpoints could only disagree by
        drifting apart in code. They can now disagree by resolving the
        scenario differently, which is a live hazard rather than a
        hypothetical one, so the fixture is built so that ONE of them falling
        back to the mirror changes the number: the Johnson household is placed
        in the mirror and absent from the draft, the Garcia household is the
        other way round. Under replace, both endpoints must count exactly one
        assigned party -- an overlay would count two.
        """
        units = [
            _unit("u1", "ridge-a", "Ridge A", sleeps=5),
            _unit("u2", "ridge-b", "Ridge B", sleeps=4),
        ]
        mirror = [
            _rec(
                household_cm_id=2000001,
                person_cm_id=0,
                units=["u1"],
                expand={"units": [_rec(id="u1", code="ridge-a", name="Ridge A")]},
            ),
        ]
        draft = [
            _rec(
                household_cm_id=2000002,
                person_cm_id=0,
                units=["u2"],
                expand={"units": [_rec(id="u2", code="ridge-b", name="Ridge B")]},
            ),
        ]
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_session=FAMILY_SESSION,
            fetch_units=units,
            fetch_households={"hh_1": _household(), "hh_2": _household("hh_2", 2000002, "The Garcia Family")},
            fetch_attendees_for_session=[
                _child(),
                _child(cm_id=1000002, first="Liam", last="Garcia", household_pb_id="hh_2"),
            ],
            fetch_assignments=mirror,
            fetch_draft_assignments=draft,
            fetch_availability=[_rec(unit="u1", family_available=False)],
        )
        service = LodgingRosterService(repo)

        summary = await service.build_summary(2026, scenario="scn_1")
        roster = await service.build_roster(2026, 1000001, scenario="scn_1")

        assert summary.weekends[0].counts == roster.counts
        # The scenario actually moved something, so the equality above is not
        # two identical empty results agreeing with each other -- and 1 rather
        # than 2 is what pins out the mirror.
        assert roster.counts.parties_total == 2
        assert roster.counts.parties_assigned == 1
        assert roster.counts.units_family_available == 1
        assert {p.display_name: p.unit_code for p in roster.parties} == {
            "The Johnson Family": "",
            "The Garcia Family": "ridge-b",
        }

    @pytest.mark.asyncio
    async def test_a_year_with_no_weekends_does_no_year_scoped_work(self) -> None:
        repo = _repo(fetch_weekend_sessions=[])
        service = LodgingRosterService(repo)

        summary = await service.build_summary(2026)

        assert summary.weekends == []
        assert repo.fetch_units.await_count == 0


class TestShareEligibility:
    """The board places on ELIGIBILITY, not on the registration gate.

    Share intent lives in two CampMinder fields asked at different times, and
    staff treat the later Family Camp information form as authoritative. The
    resolution is done once, in the Go ingest, so this layer only READS it --
    the same one-writer rule that keeps `preference` from being recomputed.

    Measured on 2026 family-camp attendees, reading the gate instead of the
    eligibility is wrong both ways: a few households said no at registration then
    named a partner (flagged though legitimate), and many more said yes-or-maybe
    then declined on the form (silent, and read as permissive).
    """

    @pytest.mark.asyncio
    async def test_eligibility_is_read_not_derived_from_the_gate(self) -> None:
        """A no_share gate with a form WITH answer is SHAREABLE.

        The gate stays visible as `preference` because it is what a staff
        member sees when asked why a household is flagged, but it must not
        drive placement.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_attendees_for_session=[_child()],
            fetch_households={"hh_1": _household()},
            fetch_family_camp_registrations={
                "hh_1": _rec(
                    share_cabin_gate="no_share",
                    wants_with_named=True,
                    share_eligibility="named",
                    share_eligibility_source="form",
                )
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        share = roster.parties[0].share
        assert share.preference == "no_share", "the raw gate stays visible"
        assert share.eligibility == "named", "the form outranks the gate"
        assert share.eligibility_source == "form"

    @pytest.mark.asyncio
    async def test_registration_fallback_is_marked_provisional(self) -> None:
        """No form answer falls back to the gate, and says that it did.

        The fallback verdict is provisional -- the household has not answered
        the authoritative question -- so the surface must be able to tell the
        two apart rather than presenting both as settled.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_attendees_for_session=[_child()],
            fetch_households={"hh_1": _household()},
            fetch_family_camp_registrations={
                "hh_1": _rec(
                    share_cabin_gate="maybe_mutual",
                    share_eligibility="named",
                    share_eligibility_source="registration",
                )
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        share = roster.parties[0].share
        assert share.eligibility == "named"
        assert share.eligibility_source == "registration"

    @pytest.mark.asyncio
    async def test_absent_columns_read_as_unknown_never_as_open(self) -> None:
        """An unpopulated column is UNKNOWN, which never consents.

        These columns are written by family_camp_derived, so on any database
        that has not re-run it they are empty. Empty must fall to the safe
        side: `unknown` places as no-share. Defaulting to `open` would let the
        board green-light every household on a stale database.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_attendees_for_session=[_child()],
            fetch_households={"hh_1": _household()},
            fetch_family_camp_registrations={"hh_1": _rec(share_cabin_gate="")},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        share = roster.parties[0].share
        assert share.eligibility == "unknown"
        assert share.eligibility_source == "none"

    @pytest.mark.asyncio
    async def test_adult_weekend_parties_carry_no_eligibility(self) -> None:
        """Adult weekends have no share question AT ALL, so nothing is claimed.

        The fields are partition ["Camper"] and no Adult-Share field exists;
        nearly all adult-only households are blank on registration and none
        answered the form. A person-grain party therefore gets the default
        summary, and `unknown` is the honest value -- the board must not read
        a household's family-camp answers onto an adult attendee, since those
        may belong to a different weekend and different people.
        """
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_child()],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        share = roster.parties[0].share
        assert share.eligibility == "unknown"
        assert share.eligibility_source == "none"


class TestPartySortName:
    """A household's display_name is a mailing title, so it cannot be the sort key.

    "The Johnson Family" would file under T. sort_name carries the surname the
    list actually needs, read from the ENROLLED CHILD's `last_name` column.

    There used to be a rung above it reading `family_camp_adults.last_name`.
    kindred#1945 retired it: that column is dead upstream. Its two CampMinder
    source fields (`Family Camp-P1/P2 Last Name`) have carried nothing since
    2022, so the column holds nothing in 2026 and next to nothing in
    2023-2025. The rung could not fire, and the child rung it shadowed reads a
    column that is actually populated.
    """

    @pytest.mark.asyncio
    async def test_household_sorts_under_the_enrolled_childs_surname(self) -> None:
        # The adults carry a `last_name` that DISAGREES with the child, so the
        # two rungs give different answers and the test pins which one wins.
        # A fixture where they agreed would pass against either implementation.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Johnson Family")},
            fetch_attendees_for_session=[_child(first="Emma", last="Johnson")],
            fetch_family_camp_adults={
                "hh_1": [
                    _rec(
                        adult_number=2,
                        name="Noah Garcia",
                        first_name="Noah",
                        last_name="Garcia",
                        relationship_to_camper="Parent",
                    ),
                    _rec(
                        adult_number=1,
                        name="Liam Silva",
                        first_name="Liam",
                        last_name="Silva",
                        relationship_to_camper="Parent",
                    ),
                ]
            },
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        # NOT "Silva" (adult 1's dead column) and NOT "Garcia" (adult 2's).
        assert roster.parties[0].sort_name == "Johnson"

    @pytest.mark.asyncio
    async def test_the_adults_are_name_only_which_is_productions_actual_shape(self) -> None:
        """Adults 3-5 carry ONLY the combined `name`; 1-2 usually do too.

        first_name/last_name are empty for 100% of adult_number 3-5 rows in
        every measured year, so this fixture is the common case, not an edge.
        The sort key still has to come out right.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[_child(first="Olivia", last="Chen")],
            fetch_family_camp_adults={
                "hh_1": [
                    _rec(
                        adult_number=1,
                        name="Sofia Chen",
                        first_name="",
                        last_name="",
                        relationship_to_camper="Parent",
                    ),
                    _rec(
                        adult_number=3,
                        name="Mateo Rivera",
                        first_name="",
                        last_name="",
                        relationship_to_camper="Grandparent",
                    ),
                ]
            },
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        assert roster.parties[0].sort_name == "Chen"
        assert [a.display_name for a in roster.parties[0].adults] == ["Sofia Chen", "Mateo Rivera"]

    @pytest.mark.asyncio
    async def test_falls_back_to_the_enrolled_child_when_no_adult_has_a_surname(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Sam Family")},
            fetch_attendees_for_session=[_child(first="Riley", last="Sam")],
            fetch_family_camp_adults={},
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        assert roster.parties[0].sort_name == "Sam"

    @pytest.mark.asyncio
    async def test_last_resort_is_the_display_names_last_token(self) -> None:
        # No adults, and a child whose person row carries no last_name at all.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="Household of Olivia Chen")},
            fetch_attendees_for_session=[_child(first="Olivia", last="")],
            fetch_family_camp_adults={},
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        assert roster.parties[0].sort_name == "Chen"

    @pytest.mark.asyncio
    async def test_last_resort_yields_family_for_a_real_mailing_title(self) -> None:
        # The rung above uses a title that happens to END in a surname. The
        # shape RosterParty.sort_name's own comment names as production's does
        # not: CampMinder's mailing_title is "The Chen Family", whose last
        # token is "Family". So the last resort files every household that
        # reaches it under F, not under its surname.
        #
        # Pinned rather than fixed. Since kindred#1945 retired the dead adult
        # rung this is the ONLY rung below the child's `last_name`, so it is
        # worth saying how rare it is rather than leaving that implied: every
        # household party has an enrolled child by construction
        # (`_build_household_parties` iterates them), and measured against
        # production ZERO rostered households in any year 2022-2026 lack a
        # child surname. Nothing reaches this rung today, and the pair still
        # tie-break on display_name. Recorded here so the rung's real output is
        # on the page instead of implied by a kinder fixture.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Chen Family")},
            fetch_attendees_for_session=[_child(first="Olivia", last="")],
            fetch_family_camp_adults={},
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        assert roster.parties[0].sort_name == "Family"

    @pytest.mark.asyncio
    async def test_adult_weekend_person_sorts_under_their_own_surname(self) -> None:
        person = _rec(
            cm_id=1000002,
            first_name="Liam",
            last_name="Garcia",
            preferred_name="",
            age=41,
            grade=0,
            household="",
        )
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_rec(person_id=1000002, expand={"person": person})],
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000002)

        assert roster.parties[0].sort_name == "Garcia"

    @pytest.mark.asyncio
    async def test_roster_is_ordered_by_surname_not_by_mailing_title(self) -> None:
        # THE defect. The two titles are chosen so the orderings DISAGREE:
        # by surname it is Chen then Johnson, by mailing title it is "Johnson
        # Household" then "The Chen Family". A pair that sorted the same either
        # way would pass against the bug and pin nothing.
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={
                "hh_1": _household(pb_id="hh_1", cm_id=2000001, title="Johnson Household"),
                "hh_2": _household(pb_id="hh_2", cm_id=2000002, title="The Chen Family"),
            },
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", household_pb_id="hh_1"),
                _child(cm_id=1000002, first="Olivia", last="Chen", household_pb_id="hh_2"),
            ],
            fetch_family_camp_adults={},
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        assert [p.sort_name for p in roster.parties] == ["Chen", "Johnson"]

    @pytest.mark.asyncio
    async def test_board_order_across_the_three_adult_shapes(self) -> None:
        """BOARD SORT ORDER IS VISIBLE OUTPUT -- pin it across every adult shape.

        The three households cover what `family_camp_adults` actually contains:
        name-only rows (all of adults 3-5, and most of 1-2), first+last rows
        (the adults 1-2 tail), and no adult row at all. Retiring the dead
        `last_name` rung changes the answer for exactly the middle one, so the
        surnames are chosen to make that a REORDER rather than a relabel: under
        the old chain hh_2 filed under "Rivera" and the order was
        Adams/Johnson/Rivera.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={
                "hh_1": _household(pb_id="hh_1", cm_id=2000001, title="The Johnson Family"),
                "hh_2": _household(pb_id="hh_2", cm_id=2000002, title="The Chen Family"),
                "hh_3": _household(pb_id="hh_3", cm_id=2000003, title="The Adams Family"),
            },
            fetch_attendees_for_session=[
                _child(cm_id=1000001, first="Emma", last="Johnson", household_pb_id="hh_1"),
                _child(cm_id=1000002, first="Olivia", last="Chen", household_pb_id="hh_2"),
                _child(cm_id=1000003, first="Noah", last="Adams", household_pb_id="hh_3"),
            ],
            fetch_family_camp_adults={
                # Name-only: the shape 100% of adults 3-5 arrive in.
                "hh_1": [
                    _rec(
                        adult_number=1,
                        name="Sofia Silva",
                        first_name="",
                        last_name="",
                        relationship_to_camper="Parent",
                    ),
                ],
                # first + last populated, and DISAGREEING with the child.
                "hh_2": [
                    _rec(
                        adult_number=1,
                        name="Mateo Rivera",
                        first_name="Mateo",
                        last_name="Rivera",
                        relationship_to_camper="Parent",
                    ),
                ],
                # hh_3 has no adult row at all.
            },
        )
        service = LodgingRosterService(repo)

        roster = await service.build_roster(2026, 1000001)

        assert [p.sort_name for p in roster.parties] == ["Adams", "Chen", "Johnson"]
        assert [p.household_cm_id for p in roster.parties] == [2000003, 2000002, 2000001]


class TestTheRosterNamesTheWeekendByItsCampMinderId:
    """kindred#2042: the four lodging reads key on `session_cm_id`.

    `build_roster` and `build_summary` each carry their OWN TaskGroup issuing
    the same four lodging reads, so re-keying one and not the other is the
    obvious half-fix -- the same shape `test_the_summary_reads_no_second_availability_layer`
    guards against. Both are pinned here.

    `fetch_attendees_for_session` is deliberately still passed the PocketBase
    record id: `attendees` is not a lodging table and has no `session_cm_id`
    column to key on.
    """

    @pytest.mark.asyncio
    async def test_build_roster_passes_the_campminder_id_to_the_lodging_reads(self) -> None:
        repo = _repo(fetch_session=FAMILY_SESSION)

        await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        repo.fetch_availability.assert_awaited_once_with(2026, 1000001)
        repo.fetch_draft_assignments.assert_awaited_once_with(2026, 1000001, "scn_1")
        repo.fetch_slot_merges.assert_awaited_once_with(2026, 1000001, "scn_1")
        repo.fetch_attendees_for_session.assert_awaited_once_with(2026, "sess_1")

    @pytest.mark.asyncio
    async def test_build_roster_without_a_scenario_reads_the_mirror_by_campminder_id(self) -> None:
        repo = _repo(fetch_session=FAMILY_SESSION)

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_assignments.assert_awaited_once_with(2026, 1000001)

    @pytest.mark.asyncio
    async def test_build_summary_passes_each_weekends_own_campminder_id(self) -> None:
        """Two weekends, two different CampMinder ids -- not one repeated.

        `_entry` runs per session, so reading the id off the wrong record
        would report both weekends against the first one's placements.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026)

        assert sorted(call.args[1] for call in repo.fetch_availability.await_args_list) == [1000001, 1000002]
        assert sorted(call.args[1] for call in repo.fetch_assignments.await_args_list) == [1000001, 1000002]
        assert sorted(call.args[1] for call in repo.fetch_slot_merges.await_args_list) == [1000001, 1000002]


class TestPartySizeIsABedCount:
    """`party_size` counts BEDS, not bodies (kindred#1925 + kindred#2046).

    Two independent corrections to the same expression, one per term:

    * ADULTS -- a `family_camp_adults` slot only counts when the load-bearing
      `name`/`first+last` coalesce yields a name that is not blank and not a
      placeholder. Measured on 2026's rostered households: a few blank rows
      and placeholder rows (`NA`, `0`) were being counted as people, and
      the placeholders were RENDERED on the family card -- staff were
      looking at an adult called "NA".
    * CHILDREN -- a child under 18 months at session start travels in a cot
      or shares with a parent, so consumes no bed (owner ruling). Derived
      from `persons.birthdate` against `camp_sessions.start_date`, never from
      `persons.age`.

    Because the chip is now beds rather than names, the card deliberately
    shows one fewer than the people it prints for a household with an
    infant. That two-numbers split is kindred#2152's, not this layer's: the
    payload keeps every adult row it always did, placeholders included, and
    only the COUNT changes here.
    """

    @staticmethod
    async def _party(**repo_overrides: Any) -> Any:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            **repo_overrides,
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)
        assert len(roster.parties) == 1
        return roster.parties[0]

    @pytest.mark.asyncio
    async def test_placeholder_adult_name_is_not_a_bed(self) -> None:
        party = await self._party(
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={
                "hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "NA")],
            },
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_placeholder_adult_row_is_still_in_the_payload(self) -> None:
        """The COUNT drops it; the payload does not.

        Provenance stays server-side so the board can explain itself, and the
        frontend applies the SAME predicate at render time
        (`householdIdentity.isAttendingAdultName`). Filtering the row out here
        instead would leave the two surfaces unable to disagree only because
        one of them had been blinded.
        """
        party = await self._party(
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={
                "hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "NA")],
            },
        )
        assert [a.display_name for a in party.adults] == ["Olivia Johnson", "NA"]

    @pytest.mark.asyncio
    async def test_a_zero_in_the_name_column_is_not_a_bed(self) -> None:
        party = await self._party(
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson"), _adult(3, "0")]},
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_a_blank_adult_slot_is_not_a_bed(self) -> None:
        """`family_camp_adults` leaves an unused slot blank rather than
        omitting the row, so `len(adults)` counted furniture."""
        party = await self._party(
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={
                "hh_1": [_adult(1, "Olivia Johnson"), _adult(2, "", "", ""), _adult(3, "   ")],
            },
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_the_coalesce_still_feeds_the_count(self) -> None:
        """A row blank in `name` but populated in first/last is a real adult
        and a real bed -- there are such rows in 2022-2026 (kindred#1945)."""
        party = await self._party(
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "", "Olivia", "Johnson")]},
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_a_child_under_eighteen_months_consumes_no_bed(self) -> None:
        # 2025-04-04 is 17 months before the 2026-09-04 session start.
        party = await self._party(
            fetch_attendees_for_session=[
                _child(cm_id=1, first="Emma", age=9, birthdate="2016-05-01"),
                _child(cm_id=2, first="Liam", age=1.05, birthdate="2025-04-04"),
            ],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        assert len(party.children) == 2
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_a_child_of_exactly_eighteen_months_keeps_its_bed(self) -> None:
        """The cutoff is `< 18`, not `<= 18`."""
        party = await self._party(
            fetch_attendees_for_session=[_child(cm_id=2, age=1.06, birthdate="2025-03-04")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_the_last_month_counts_only_once_it_has_finished(self) -> None:
        """Born 2025-03-10, session starts 2026-09-04: eighteen calendar
        months have been ENTERED but only seventeen completed, so the child is
        still exempt. Dropping the day-of-month adjustment ages every child
        born after the session's day-of-month by a month.
        """
        party = await self._party(
            fetch_attendees_for_session=[_child(cm_id=2, age=1.05, birthdate="2025-03-10")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        assert party.party_size == 1

    @pytest.mark.asyncio
    async def test_a_nineteen_month_old_keeps_its_bed_despite_the_yy_mm_trap(self) -> None:
        """THE TRAP kindred#2046 exists to stop being re-introduced.

        This child's `persons.age` is 1.07 -- CampMinder's `yy.mm`, meaning
        one year seven months. Every naive threshold spelled against that
        column (`age < 1.5`, and any decimal-years reading of it) discounts
        this child, because months never exceed `.11` so `1.5` is really "24
        months". The owner's ruling is 18 months and this child is 19.
        """
        party = await self._party(
            fetch_attendees_for_session=[_child(cm_id=2, age=1.07, birthdate="2025-02-04")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_the_unknown_age_sentinel_keeps_its_bed(self) -> None:
        """`persons.age == 0.0` is the UNKNOWN-AGE sentinel, and a bed is
        never removed on the strength of a sentinel. The birthdate here says
        one month old; the sentinel outranks it, and the party keeps the bed.
        Re-measured 2026-08-21 (kindred#2212): zero rostered 2026 children
        carry the sentinel -- the guard is inert on today's data, not wrong.
        """
        party = await self._party(
            fetch_attendees_for_session=[_child(cm_id=2, age=0.0, birthdate="2026-08-01")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_a_child_with_no_birthdate_keeps_its_bed(self) -> None:
        """Coverage is 100% on the rostered cohort, so this is a guard rather
        than a live case -- and it fails toward the bed, which is the safe
        direction for a capacity read."""
        party = await self._party(
            fetch_attendees_for_session=[_child(cm_id=2, age=0.05, birthdate="")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        assert party.party_size == 2

    @pytest.mark.asyncio
    async def test_an_unreadable_session_start_keeps_every_bed(self) -> None:
        repo = _repo(
            fetch_session=_rec(
                id="sess_1",
                cm_id=1000001,
                name="Family Camp 1",
                session_type="family",
                year=2026,
                start_date="",
                end_date="",
                sort_order=1,
            ),
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(cm_id=2, age=0.05, birthdate="2026-08-01")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)
        assert roster.parties[0].party_size == 2

    @pytest.mark.asyncio
    async def test_an_unreadable_session_start_says_so_out_loud(self, caplog: pytest.LogCaptureFixture) -> None:
        """The discount switching itself off must not be silent.

        `_build_parties` takes `session_start` as a REQUIRED keyword precisely
        so a caller that omitted it would raise rather than "stop discounting
        on every weekend at once with nothing to notice" -- its own comment.
        An unreadable `start_date` produces the identical outage from the DATA
        side, and the keyword guard cannot see it: every party on the weekend
        quietly keeps its infant bed and the board looks ordinary. One
        WARNING per roster build, bounded, is the whole cost of noticing.

        Deliberately NOT extended to a child's missing `birthdate`: that fails
        one bed at a time toward keeping it, and coverage on the rostered
        cohort is 100%. This one fails a whole weekend.
        """
        repo = _repo(
            fetch_session=_rec(
                id="sess_1",
                cm_id=1000001,
                name="Family Camp 1",
                session_type="family",
                year=2026,
                start_date="not-a-date",
                end_date="",
                sort_order=1,
            ),
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(cm_id=2, age=0.05, birthdate="2026-08-01")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        with caplog.at_level(logging.WARNING, logger="api.services.lodging_roster_service"):
            roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].party_size == 2
        warnings = [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING]
        assert any("infant" in message and "start_date" in message for message in warnings), warnings

    @pytest.mark.asyncio
    async def test_a_readable_session_start_warns_about_nothing(self, caplog: pytest.LogCaptureFixture) -> None:
        """The mutation guard on the test above: a warning on the ordinary
        path would be noise on every weekend and would stop being read."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        with caplog.at_level(logging.WARNING, logger="api.services.lodging_roster_service"):
            await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING] == []

    @pytest.mark.asyncio
    async def test_a_timestamped_session_start_is_read_as_a_date(self) -> None:
        """PocketBase hands dates back as `YYYY-MM-DD HH:MM:SS.mmmZ`."""
        repo = _repo(
            fetch_session=_rec(
                id="sess_1",
                cm_id=1000001,
                name="Family Camp 1",
                session_type="family",
                year=2026,
                start_date="2026-09-04 07:00:00.000Z",
                end_date="2026-09-07 07:00:00.000Z",
                sort_order=1,
            ),
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(cm_id=2, age=1.05, birthdate="2025-04-04")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Johnson")]},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)
        assert roster.parties[0].party_size == 1

    @pytest.mark.asyncio
    async def test_the_summary_lander_dates_every_weekend_it_builds(self) -> None:
        """`build_summary` shares `_build_parties` with `build_roster`, so it
        must supply the SAME as-of date -- its own weekend's start, not the
        first one it happened to fetch.

        The lander publishes counts rather than parties, so there is no bed
        figure in its response to assert against; this pins the wiring at the
        seam instead. A summary that passed `None` would silently stop
        discounting infants on every weekend at once.
        """
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )
        service = LodgingRosterService(repo)
        with patch.object(LodgingRosterService, "_build_parties", return_value=[]) as build_parties:
            await service.build_summary(2026)

        seen = {call.kwargs["session_start"] for call in build_parties.call_args_list}
        assert seen == {date(2026, 9, 4), date(2026, 10, 10)}


class TestUnitBeds:
    """kindred#2858 -- `LodgingUnitSummary.beds`, the registry's bed list.

    Each unit carries its OWN beds only. Folding a combined house's rooms in
    is the reader's job, as it is for `sleeps`.
    """

    @staticmethod
    async def _beds(raw: Any) -> list[tuple[str, int]]:
        repo = _repo(fetch_session=FAMILY_SESSION, fetch_units=[_unit("u1", "ridge-a", "Ridge A", beds=raw)])
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)
        return [(bed.type, bed.count) for bed in roster.units[0].beds]

    @pytest.mark.asyncio
    async def test_the_beds_reach_the_roster_in_recorded_order(self) -> None:
        raw = [{"count": 6, "type": "twin_bunk"}, {"count": 3, "type": "twin"}]
        assert await self._beds(raw) == [("twin_bunk", 6), ("twin", 3)]

    @pytest.mark.asyncio
    async def test_a_json_string_reads_the_same_as_a_list(self) -> None:
        assert await self._beds('[{"count": 1, "type": "queen"}]') == [("queen", 1)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("raw", [None, "", "null", "{oh no", [], {"type": "twin", "count": 1}, 4])
    async def test_nothing_usable_is_no_beds_rather_than_a_failed_roster(self, raw: Any) -> None:
        assert await self._beds(raw) == []

    @pytest.mark.asyncio
    async def test_a_malformed_entry_is_dropped_and_its_neighbours_kept(self) -> None:
        raw = [
            "garbage",
            {"type": "twin"},
            {"type": "twin", "count": 0},
            {"type": "twin", "count": "2"},
            {"type": "twin", "count": True},
            {"type": None, "count": 2},
            {"type": "queen", "count": 1.0},
        ]
        assert await self._beds(raw) == [("queen", 1)]


class TestUnitAcCoverage:
    """kindred#2502 -- `LodgingUnitSummary.ac_coverage`.

    `has_ac` was the one amenity on the card with no resolver at all: it sat
    in the schema between two fields that both have twins, and three surfaces
    read it raw. About half of the production containers record `has_ac = 0`
    with AC-bearing rooms, so merging a house hid an AC mark both its rooms
    carry and splitting brought it back.

    Display-only -- AC has no demand glyph, ruled deliberately because no
    housing narrative mentions it. This is about the amenity strip telling
    the truth, not about grading a need.
    """

    @pytest.mark.asyncio
    async def test_a_container_inherits_ac_from_its_rooms(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "lodge", "Lodge", is_container=True, has_ac=False),
                _unit("u1", "lodge-1", "Lodge 1", sleeps=2, has_ac=True, parent_unit="c1"),
                _unit("u2", "lodge-2", "Lodge 2", sleeps=2, has_ac=True, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["lodge"].ac_coverage == "all"
        assert by_code["lodge"].has_ac is False

    @pytest.mark.asyncio
    async def test_a_partly_cooled_container_reports_some(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "lodge", "Lodge", is_container=True, has_ac=False),
                _unit("u1", "lodge-1", "Lodge 1", sleeps=2, has_ac=True, parent_unit="c1"),
                _unit("u2", "lodge-2", "Lodge 2", sleeps=2, has_ac=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.ac_coverage for u in roster.units}["lodge"] == "some"

    @pytest.mark.asyncio
    async def test_a_leaf_answers_for_itself(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_ac=True)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].ac_coverage == "all"

    @pytest.mark.asyncio
    async def test_an_unconfirmed_room_answers_at_face_value(self) -> None:
        """kindred#2526, on the fourth and last resolver sharing the walk.

        Pinned per resolver rather than once, because the gate came out of
        the SHARED walk and a re-added special case would show up on exactly
        one of them.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_confirmed=False, has_ac=False),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, is_confirmed=False, has_ac=True),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.ac_coverage for u in roster.units}
        assert by_code["ridge-1"] == "none"
        assert by_code["ridge-2"] == "all"


class TestUnitHeatCoverage:
    """kindred#2327 -- `LodgingUnitSummary.heat_coverage`, the fifth caller of
    `_resolve_amenity_coverage` and `has_heat`'s first appearance in `api/` at
    all. Owner ruling 2026-08-17: the icon set is bathroom / power / fridge /
    heat / AC, heat and AC counted as two separate marks rather than one
    combined "temperature control" -- `has_ac` is a strict subset of
    `has_heat` on the 2026 snapshot (no unit has AC without heat, and about
    half of the heated ones have no AC), so folding them would hide the heated,
    uncooled rooms.

    Display-only, like `ac_coverage` -- this resolver publishes the coverage
    grain so a future card can read it; whether and how it renders is a
    separate design question this change does not answer.
    """

    @pytest.mark.asyncio
    async def test_a_container_inherits_heat_from_its_rooms(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "lodge", "Lodge", is_container=True, has_heat=False),
                _unit("u1", "lodge-1", "Lodge 1", sleeps=2, has_heat=True, parent_unit="c1"),
                _unit("u2", "lodge-2", "Lodge 2", sleeps=2, has_heat=True, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["lodge"].heat_coverage == "all"
        assert by_code["lodge"].has_heat is False

    @pytest.mark.asyncio
    async def test_a_partly_heated_container_reports_some(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "lodge", "Lodge", is_container=True, has_heat=False),
                _unit("u1", "lodge-1", "Lodge 1", sleeps=2, has_heat=True, parent_unit="c1"),
                _unit("u2", "lodge-2", "Lodge 2", sleeps=2, has_heat=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.heat_coverage for u in roster.units}["lodge"] == "some"

    @pytest.mark.asyncio
    async def test_a_leaf_answers_for_itself(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_heat=True)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].heat_coverage == "all"

    @pytest.mark.asyncio
    async def test_an_unconfirmed_room_answers_at_face_value(self) -> None:
        """kindred#2526, on the same shared walk every resolver above pins
        this against separately -- a re-added special case would show up on
        exactly one of them."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_confirmed=False, has_heat=False),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, is_confirmed=False, has_heat=True),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.heat_coverage for u in roster.units}
        assert by_code["ridge-1"] == "none"
        assert by_code["ridge-2"] == "all"


class TestUnitWeatherizedCoverage:
    """kindred#2327 -- `LodgingUnitSummary.weatherized_coverage`, the sixth
    caller of `_resolve_amenity_coverage` and `is_weatherized`'s first
    appearance in `api/` at all. Owner ruling 2026-08-17/18: most
    production units are weatherized, and the ones that are not are
    containers and leaves, with zero containers holding a single
    non-weatherized leaf beneath them -- weatherized never splits inside a
    container, so `some` is reachable in principle through this same walk but
    does not occur on production data today.

    Display-only, exactly like `ac_coverage` and `heat_coverage` above. The
    ruled TREATMENT (a negated/slashed glyph, chosen 2026-08-18) shipped in
    kindred#2646: `LodgingUnitCard.tsx` draws a struck-through `CloudOff` on
    the AND-policy's complement. This resolver only makes the fact available
    on the wire; the card is what reads it.
    """

    @pytest.mark.asyncio
    async def test_a_container_inherits_weatherized_from_its_rooms(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "lodge", "Lodge", is_container=True, is_weatherized=False),
                _unit("u1", "lodge-1", "Lodge 1", sleeps=2, is_weatherized=True, parent_unit="c1"),
                _unit("u2", "lodge-2", "Lodge 2", sleeps=2, is_weatherized=True, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["lodge"].weatherized_coverage == "all"
        assert by_code["lodge"].is_weatherized is False

    @pytest.mark.asyncio
    async def test_a_partly_weatherized_container_reports_some(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "lodge", "Lodge", is_container=True, is_weatherized=False),
                _unit("u1", "lodge-1", "Lodge 1", sleeps=2, is_weatherized=True, parent_unit="c1"),
                _unit("u2", "lodge-2", "Lodge 2", sleeps=2, is_weatherized=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.weatherized_coverage for u in roster.units}["lodge"] == "some"

    @pytest.mark.asyncio
    async def test_a_leaf_answers_for_itself(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_weatherized=True)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].weatherized_coverage == "all"

    @pytest.mark.asyncio
    async def test_an_unconfirmed_room_answers_at_face_value(self) -> None:
        """kindred#2526, on the same shared walk every resolver above pins
        this against separately -- a re-added special case would show up on
        exactly one of them."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_confirmed=False, is_weatherized=False),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, is_confirmed=False, is_weatherized=True),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.weatherized_coverage for u in roster.units}
        assert by_code["ridge-1"] == "none"
        assert by_code["ridge-2"] == "all"


class TestUnitBathroomResolution:
    """kindred#2502 -- `LodgingUnitSummary.bathroom`, resolved over LEAF
    descendants rather than read off the container's own row.

    The fifth in-place resolver, beside `power_coverage`, `fridge_coverage`,
    `ramp_coverage` and `ac_coverage` — and the last amenity that was still
    answered from the row itself. It is the only one of the five that
    overwrites the registry column rather than writing a `*_coverage` grade
    beside it, because `bathroom` is a four-value enum every surface already
    reads. Every
    production container stores `bathroom = "none"` -- a building is not a
    room -- while nearly all of them have at least one room that records one, so the
    unit card drew no bathroom on every whole-house card while both its
    leaves drew one the moment staff split it.

    ⚠️ THIS MUST ANSWER FOR AN UNOCCUPIED CONTAINER. The party path already
    answers correctly via `_resolve_party_bathroom`, but only once something
    is placed -- so the same building graded UNMET in the picker and MET once
    the family landed in it. A resolver has no placement to read, which is
    exactly why the fix is a resolver and not the slot-code threading the
    issue body originally proposed.
    """

    @pytest.mark.asyncio
    async def test_the_five_resolvers_agree_on_an_unconfirmed_row(self) -> None:
        """kindred#2526 -- the divergence that drove the change.

        `_resolve_bathroom` has NEVER gated on `is_confirmed`, so an
        unconfirmed room's bathroom was already taken at face value while the
        same room's power, fridge, step-free and AC were discarded. The
        divergence was invisible because every production unit is confirmed, and
        kindred#2500 (roll-forward creates units unconfirmed) is what fires
        it. This pins the resolution: the four agree with the fifth.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit(
                    "c1",
                    "gt-lodge",
                    "Lodge",
                    is_container=True,
                    is_confirmed=False,
                    bathroom="none",
                ),
                _unit(
                    "u1",
                    "gt-lodge-1",
                    "Lodge 1",
                    sleeps=4,
                    parent_unit="c1",
                    is_confirmed=False,
                    # `container_bathroom` inherits only through a GROUP --
                    # a group says which rooms share one bathroom, and a
                    # whole-let covers it by construction. A bare `private`
                    # leaf with no group inherits nothing, which is settled
                    # behaviour and not what this test is about.
                    bathroom="shared",
                    bathroom_group="gt-lodge-bath",
                    has_power=True,
                    has_fridge=True,
                    has_ac=True,
                    # STEP-FREE'S SUPPLY COLUMN, since kindred#2327 reversed
                    # kindred#2502 back onto `is_accessible`. The test is about
                    # the five resolvers agreeing on an UNCONFIRMED row, which
                    # is unchanged; only which column carries the step-free
                    # fact moved.
                    is_accessible=True,
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        lodge = {u.code: u for u in roster.units}["gt-lodge"]
        assert lodge.bathroom == "private"
        assert lodge.power_coverage == "all"
        assert lodge.fridge_coverage == "all"
        assert lodge.ac_coverage == "all"
        assert lodge.ramp_coverage == "all"

    @pytest.mark.asyncio
    async def test_a_leaf_still_answers_for_itself(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, bathroom="private"),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, bathroom="none"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-1"].bathroom == "private"
        assert by_code["ridge-2"].bathroom == "none"

    @pytest.mark.asyncio
    async def test_a_container_inherits_the_bathroom_its_rooms_share(self) -> None:
        """The reported symptom: the building says none, both rooms say shared.

        A whole-let covers the whole group by construction, so the container
        resolves to the exclusive grade its rooms cannot claim alone.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "lodge", "Lodge", is_container=True, bathroom="none"),
                _unit(
                    "u1",
                    "lodge-1",
                    "Lodge 1",
                    sleeps=2,
                    bathroom="shared",
                    bathroom_group="lodge-bath",
                    parent_unit="c1",
                ),
                _unit(
                    "u2",
                    "lodge-2",
                    "Lodge 2",
                    sleeps=3,
                    bathroom="shared",
                    bathroom_group="lodge-bath",
                    parent_unit="c1",
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["lodge"].bathroom == "private"
        assert by_code["lodge-1"].bathroom == "shared"
        assert by_code["lodge-2"].bathroom == "shared"

    @pytest.mark.asyncio
    async def test_a_container_whose_rooms_walk_to_a_bathhouse_inherits_nothing(self) -> None:
        """The false positive this resolver must not publish to a second
        surface. Both rooms record no bathroom while sharing one group -- the
        group names the bathhouse they walk to, not a bathroom in either
        room."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "village", "Village", is_container=True, bathroom="none"),
                _unit(
                    "u1",
                    "village-a",
                    "Village A",
                    sleeps=2,
                    bathroom="none",
                    bathroom_group="village-bathhouse",
                    parent_unit="c1",
                ),
                _unit(
                    "u2",
                    "village-b",
                    "Village B",
                    sleeps=2,
                    bathroom="none",
                    bathroom_group="village-bathhouse",
                    parent_unit="c1",
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.bathroom for u in roster.units}["village"] == "none"

    @pytest.mark.asyncio
    async def test_it_resolves_through_an_intermediate_container(self) -> None:
        """Some units are grandchildren, and some top-level containers
        have no leaf children at all -- only container children. A one-level
        walk answers "none" here."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c0", "block", "Block", is_container=True, bathroom="none"),
                _unit("c1", "block-wing", "Wing", is_container=True, bathroom="none", parent_unit="c0"),
                _unit(
                    "u1",
                    "block-wing-1",
                    "Wing 1",
                    sleeps=2,
                    bathroom="shared",
                    bathroom_group="wing-bath",
                    parent_unit="c1",
                ),
                _unit(
                    "u2",
                    "block-wing-2",
                    "Wing 2",
                    sleeps=2,
                    bathroom="shared",
                    bathroom_group="wing-bath",
                    parent_unit="c1",
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.bathroom for u in roster.units}["block"] == "private"

    @pytest.mark.asyncio
    async def test_a_deactivated_room_does_not_answer_for_the_building(self) -> None:
        """The twin of `TestUnitPowerCoverage`'s test of the same name, and the
        case this class had no coverage for while the power and fridge classes
        both did.

        Nobody can be placed in a retired room, so it cannot supply the
        building's bathroom -- the same `is_active` filter `_effective_sleeps`
        applies when totalling a combined container's rooms. The live room
        below records none; only the retired one records a bathroom, so the
        building has none to inherit.

        `TestPartyEffectiveBathroom.test_a_retired_room_does_not_supply_the
        _placement_its_bathroom` is the OTHER LANE on this identical registry,
        and it read `private` until the filter went on both walks. The pair is
        pinned on both sides now, because one field answering differently in
        the picker and in the placement is the defect this whole change closes.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "annex", "The Annex", is_container=True, bathroom="none"),
                _unit(
                    "u1",
                    "annex-1",
                    "Annex 1",
                    sleeps=2,
                    bathroom="none",
                    bathroom_group="annex-bath",
                    parent_unit="c1",
                ),
                _unit(
                    "u2",
                    "annex-2",
                    "Annex 2 (decommissioned)",
                    sleeps=2,
                    bathroom="shared",
                    bathroom_group="annex-bath",
                    is_active=False,
                    parent_unit="c1",
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.bathroom for u in roster.units}["annex"] == "none"

    @pytest.mark.asyncio
    async def test_a_building_with_no_active_room_left_keeps_its_own_row(self) -> None:
        """The degenerate case, and it is ruled the OPPOSITE way to power.

        `_resolve_power_coverage` refuses to answer here and reports `unknown`,
        because a container's stored `has_power = 0` is not a claim anybody
        made -- nearly every production container carries it while its rooms
        are powered. `bathroom` is different, and the difference is the whole
        reason this resolver may fall back at all: a container's stored `none`
        IS a deliberate registry convention, entered because a building is not
        a room. So with nothing left to inherit, the row it already holds is
        the honest answer rather than an absence of one.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "annex", "The Annex", is_container=True, bathroom="none"),
                _unit(
                    "u1",
                    "annex-1",
                    "Annex 1",
                    sleeps=2,
                    bathroom="shared",
                    bathroom_group="annex-bath",
                    is_active=False,
                    parent_unit="c1",
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.bathroom for u in roster.units}["annex"] == "none"


class TestUnitPowerCoverage:
    """kindred#1912 -- `LodgingUnitSummary.power_coverage`, resolved over LEAF
    descendants rather than read off the row.

    A container's stored amenity flags describe the CONTAINER, not its rooms:
    the same shape as the settled "a container's `sleeps` is a delta" ruling,
    on a different column. Most of the 2026 family-pool containers
    record `has_power = 0` while every leaf beneath them has power, so reading
    the row marks entirely-powered buildings unpowered.

    Computed here rather than stored, because the admin panels write
    `lodging_units` straight to PocketBase from the browser
    (`frontend/src/services/lodgingCrud.ts`), bypassing FastAPI entirely -- a
    stored `effective_has_power` would have no recompute trigger on the one
    path that actually edits amenities.
    """

    @pytest.mark.asyncio
    async def test_a_leaf_answers_for_itself(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_power=True),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, has_power=False),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-1"].power_coverage == "all"
        assert by_code["ridge-2"].power_coverage == "none"

    @pytest.mark.asyncio
    async def test_a_container_inherits_from_its_rooms_not_its_own_row(self) -> None:
        """The 12-of-14 trap. The building records no power; every room has it."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_power=True, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-lodge"].power_coverage == "all"
        assert by_code["gt-lodge"].has_power is False

    @pytest.mark.asyncio
    async def test_it_resolves_to_leaves_at_any_depth_never_direct_children(self) -> None:
        """The three-level container shape below, which is why one level is not
        enough.

        The building's two direct children are themselves containers recording
        no power, and every leaf beneath THEM has power. A one-level walk
        answers "none" here -- wrong in the direction that looks plausible.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "hc-block", "Health Block", is_container=True, has_power=False),
                _unit("c2", "hc-wing-a", "Wing A", is_container=True, has_power=False, parent_unit="c1"),
                _unit("c3", "hc-wing-b", "Wing B", is_container=True, has_power=False, parent_unit="c1"),
                _unit("u1", "hc-a-1", "A1", sleeps=2, has_power=True, parent_unit="c2"),
                _unit("u2", "hc-b-1", "B1", sleeps=2, has_power=True, parent_unit="c3"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.power_coverage for u in roster.units}["hc-block"] == "all"

    @pytest.mark.asyncio
    async def test_a_split_building_is_some_not_all_or_none(self) -> None:
        """THE BUILDING RECORDS NOTHING, and it has to for `some` to be
        reachable: under the roll-down ruling of 2026-08-30 a container that
        records `has_power = 1` covers everything beneath it, so a split is a
        case only a non-asserting container can be in. The fixture used to
        set the container `True` incidentally, which is now the OTHER test
        (`TestAmenityRollDown`); what this one pins is unchanged -- one
        powered room out of two does not promote the building.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_power=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.power_coverage for u in roster.units}["gt-lodge"] == "some"

    @pytest.mark.asyncio
    async def test_an_unconfirmed_room_answers_at_face_value(self) -> None:
        """kindred#2526 -- `is_confirmed` no longer gates the value.

        REVERSES the gate this test used to pin, which read an unconfirmed
        `has_power = False` as "nobody has said" and graded the row
        `unknown`. Registry values are now shown AS-IS: kindred#2500 carries
        the VALUES forward across a season roll and clears only the flag, so
        an unconfirmed row holds last season's CONFIRMED value rather than a
        guess, and suppressing it asserts nothing about the cabin while
        hiding what staff did record.

        `is_confirmed` survives as the `Reconfirm space` work-down list
        (`LodgingUnitCard`'s `needsReconfirm`) and nothing else.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_confirmed=False, has_power=False),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, is_confirmed=False, has_power=True),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.power_coverage for u in roster.units}
        assert by_code["ridge-1"] == "none"
        assert by_code["ridge-2"] == "all"

    @pytest.mark.asyncio
    async def test_an_unconfirmed_room_still_answers_for_its_building(self) -> None:
        """One unconfirmed room no longer collapses the whole container.

        The gate ran per ROOM inside the shared leaf walk, so a single
        unconfirmed leaf mapped every sibling's answer to `None` and graded
        the building `unknown`. Under face value the building reports what
        its rooms actually record.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_power=True, is_confirmed=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.power_coverage for u in roster.units}["gt-lodge"] == "all"

    @pytest.mark.asyncio
    async def test_a_deactivated_room_does_not_answer_for_the_building(self) -> None:
        """Nobody can be placed in it, so it cannot supply the building's
        power -- the same `is_active` filter `_effective_sleeps` applies when
        totalling a combined container's rooms."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_power=False, is_active=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.power_coverage for u in roster.units}["gt-lodge"] == "all"

    @pytest.mark.asyncio
    async def test_a_building_with_no_active_room_left_is_unknown_never_its_own_row(self) -> None:
        """The degenerate case, ruled the same way `_effective_sleeps` rules it.

        `_effective_sleeps` refuses to answer for a container once no active
        room is left to supply the answer -- "0 is not a delta over anything,
        it is the claim 'this house sleeps nobody'". A container's `has_power`
        is the same kind of value: nearly all of the 2026 containers
        record `has_power = 0` while their rooms are powered, so falling back
        to the row here would take the one field this whole function exists to
        distrust and turn it into "nothing here has power" -- a hatch stating
        a fact no row supports, in the plausible-looking direction.

        A LEAF is different and still answers for itself: it has no rooms to
        inherit from, so its own row is the only fact there is.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=True, is_active=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.power_coverage for u in roster.units}["gt-lodge"] == "unknown"

    @pytest.mark.asyncio
    async def test_a_container_that_never_had_rooms_is_unknown_too(self) -> None:
        """Same rule, reached without anyone retiring anything."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].power_coverage == "unknown"


class TestUnitFridgeCoverage:
    """kindred#2224 -- `LodgingUnitSummary.fridge_coverage`, the twin of
    `power_coverage` and resolved by the same walk.

    The demand it answers was invisible: `needs_accommodation` is a GATE
    question, and the substance landed in a free-text field nothing read. A few
    of the accommodation-gated 2026 households name a refrigerator, against
    about one unit in ten carrying `has_fridge` -- and nothing connected them. Most
    of 2026 is not placed yet, so that is the SHAPE of the demand, not a rate.

    A SHARED FRIDGE IS A FRIDGE (owner ruling, 2026-08-15): `has_shared_fridge`
    reads `fits`, never `partial`. It is defined in the registry as a NARROWING
    of `has_fridge`, and the general rule the ruling settled is that a child
    column may never downgrade its parent's verdict -- the same contract
    governs `has_tub` under `bathroom`. (`has_kitchenette` under `has_kitchen`
    was the third pair the ruling named; kindred#2390 has since collapsed it
    into `has_kitchen` and dropped the column.) Production carries zero
    shared-without-parent rows, so the OR is the contract written down rather
    than a repair.
    """

    @pytest.mark.asyncio
    async def test_a_leaf_answers_for_itself(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_fridge=True),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, has_fridge=False),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-1"].fridge_coverage == "all"
        assert by_code["ridge-2"].fridge_coverage == "none"

    @pytest.mark.asyncio
    async def test_a_shared_fridge_is_a_fridge(self) -> None:
        """The owner ruling, and the one assertion that separates this from a
        copy of the power resolver: a room whose only fridge is shared covers
        the need outright."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_fridge=False, has_shared_fridge=True),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].fridge_coverage == "all"

    @pytest.mark.asyncio
    async def test_the_shared_flag_is_published_beside_the_parent(self) -> None:
        """Additive, never a replacement. Whether the sharedness is SURFACED is
        a display question left to whoever builds the needs UI (kindred#2072),
        but the fit resolver cannot be the only thing that knows."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_fridge=True, has_shared_fridge=True)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].has_fridge is True
        assert roster.units[0].has_shared_fridge is True

    @pytest.mark.asyncio
    async def test_a_container_inherits_from_its_rooms_not_its_own_row(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_fridge=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_fridge=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_fridge=True, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-lodge"].fridge_coverage == "all"
        assert by_code["gt-lodge"].has_fridge is False

    @pytest.mark.asyncio
    async def test_a_split_building_is_some_not_all_or_none(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                # The building records NOTHING -- see the power twin: a
                # container that asserts covers everything beneath it since
                # the roll-down ruling, so `some` is reachable only from a
                # container that does not.
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_fridge=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_fridge=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_fridge=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.fridge_coverage for u in roster.units}["gt-lodge"] == "some"

    @pytest.mark.asyncio
    async def test_an_unconfirmed_room_answers_at_face_value(self) -> None:
        """kindred#2526, on the second of the four resolvers sharing the walk."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_confirmed=False, has_fridge=False),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, is_confirmed=False, has_fridge=True),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.fridge_coverage for u in roster.units}
        assert by_code["ridge-1"] == "none"
        assert by_code["ridge-2"] == "all"

    @pytest.mark.asyncio
    async def test_a_building_with_no_active_room_left_is_unknown_never_its_own_row(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_fridge=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_fridge=True, is_active=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.fridge_coverage for u in roster.units}["gt-lodge"] == "unknown"

    @pytest.mark.asyncio
    async def test_power_and_fridge_are_resolved_independently(self) -> None:
        """One walk, two answers. A room with power and no fridge must not
        borrow either verdict from the other."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_power=True, has_fridge=False)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].power_coverage == "all"
        assert roster.units[0].fridge_coverage == "none"


class TestUnitStepFreeCoverage:
    """kindred#2327 -- `LodgingUnitSummary.ramp_coverage`, graded from
    `is_accessible` through the ordinary `amenity_coverage` bool grain.

    ⚠️ THIS SUPERSEDES kindred#2502, WHICH DELIBERATELY MOVED THIS GRADE THE
    OTHER WAY -- off `is_accessible` and onto `has_ramp`. The owner reversed it
    on 2026-08-30: *"we just need to know what is in fact accessible"*. The
    product concept is ACCESSIBILITY, not the presence of a ramp, so the grade
    reads the column that answers it.

    THE INVARIANT THAT MAKES THE REVERSAL SAFE: `is_accessible` is a STRICT
    SUBSET of `has_ramp = 'yes'`. It can only ever NARROW a ramp assessment,
    never contradict one, so it can never promise a wheelchair user access a
    ramp assessment denies. It errs in the safe direction, which is the whole
    argument.

    ⚠️ THE MEASUREMENT IS SINGLE-SOURCED AND IT IS NOT HERE:
    `docs/reference/lodging-registry.md` § "Step-free grades from
    `is_accessible`" carries the counting query, the distribution and the
    divergent-row query. It used to be pasted into eight tracked files, which
    is eight places to miss on the next re-measure. Re-measure there.

    TWO consequences, and both are deletions rather than new machinery:

    * The five-grade `ramp_coverage()` verdict is gone. `partial` -- "no room
      is step-free but one has a qualified ramp" -- has no bool to sit in, and
      under the ruling a qualified ramp that leaves the cabin inaccessible is
      not accessible. It grades `none`.
    * `unknown` is gone as an ASSESSMENT state. It survives only as the empty
      aggregation every other coverage already reports: a container with no
      active room left has nothing to say. A blank `has_ramp` used to put most
      units there; `is_accessible` was answered for every unit on the
      confirm form, so nothing lands there for want of an assessment.

    `has_ramp` STAYS STORED and stays published -- the repo forbids a
    destructive migration over real staff assessments, and they are
    the provenance staff reconcile the three divergent rows against.
    """

    @pytest.mark.asyncio
    async def test_a_leaf_answers_for_itself(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_accessible=True),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, is_accessible=False),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["ridge-1"].ramp_coverage == "all"
        assert by_code["ridge-2"].ramp_coverage == "none"

    @pytest.mark.asyncio
    async def test_a_ramp_that_did_not_make_the_cabin_accessible_grades_none(self) -> None:
        """THE THREE DIVERGENT PRODUCTION ROWS, and the direction the reversal
        moves them. Three 2026 rows record `has_ramp = 'yes'` with
        `is_accessible = 0` -- the owner's "weird house": a ramp reaches the
        door and the cabin is not accessible inside. Grading from
        `is_accessible` is the CONSERVATIVE answer for all three, and the
        subset measurement proves no row can ever move the other way.

        The three codes are NOT named here because THE REGISTRY IS DATA, NOT
        CODE (spec 3.8) -- the rule `verify-no-hardcoded-lodging.sh` enforces,
        not merely the extensions it happens to scan. That rule is about
        ARCHITECTURE, not privacy: unit codes are not PII, and the guard's
        blindness to `.md` is a gap in the tripwire rather than a licence.
        They are given as a QUERY rather than a list because a query re-derives
        itself as staff reconcile the rows, where a pasted list rots -- and that
        query lives in ONE place, `docs/reference/lodging-registry.md`
        § "Step-free grades from `is_accessible`", rather than here as well."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_ramp="yes", is_accessible=False)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].ramp_coverage == "none"

    @pytest.mark.asyncio
    async def test_a_qualified_ramp_is_not_a_grade_of_its_own(self) -> None:
        """`partial` is gone. *"we can leave `partial` as a value, but does that
        mean it's not actually accessible to guests from all angles? Probably.
        So yeah, it means no."* -- owner, 2026-08-27. A few units move here on the
        production snapshot, every one of them toward the safe answer."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_ramp="partial", is_accessible=False)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].ramp_coverage == "none"

    @pytest.mark.asyncio
    async def test_an_unrecognised_ramp_value_is_railed_to_not_assessed(self) -> None:
        """`_ramp_assessment`'s railing, pinned DIRECTLY — kindred#2327 moved
        the grade off `has_ramp` but left the field on the wire as provenance,
        and this is what keeps that payload honest.

        PocketBase validates the select on save, so this state does not arrive
        through the registry loader. It pins the two directions that CAN produce
        it: a later migration widening the value list, and a record built before
        the column existed.

        ⚠️ WITHOUT THIS TEST THE RAILING HAS NO PIN. The version of it that
        lived here before kindred#2327 also asserted `ramp_coverage == "unknown"`
        — which the reversal made meaningless, since the grade no longer reads
        `has_ramp` at all — and it was deleted with the rest of that class.
        Removing the railing then fails only `test_lodging_endpoints.py`'s
        medical-permission test, with an opaque pydantic `ValidationError` whose
        name gives no clue what broke. The assertion below is the one that names
        the rule.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_ramp="Yes, but a lip")],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].has_ramp == ""

    @pytest.mark.asyncio
    async def test_a_blank_ramp_no_longer_hides_an_accessible_room(self) -> None:
        """The gain, and the reason this is a consolidation rather than a swap.
        A blank `has_ramp` meant NOT ASSESSED and graded `unknown` on most
        units, because there was no ramp control in the product to fill it in.
        `is_accessible` is `AMENITY_FLAGS` entry 6 on the confirm form, so it
        was genuinely answered for every unit."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_ramp="", is_accessible=True)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].ramp_coverage == "all"

    @pytest.mark.asyncio
    async def test_has_ramp_is_still_published_as_provenance(self) -> None:
        """KEPT, NOT DROPPED. The repo forbids a destructive migration over
        real staff assessments, so the column stays and keeps reaching the
        payload beside its former grade -- it is what staff reconcile the three
        divergent rows against. Nothing GRADES from it any more."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-1", "Ridge 1", sleeps=4, has_ramp="partial", is_accessible=False)],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].has_ramp == "partial"

    @pytest.mark.asyncio
    async def test_a_container_inherits_from_its_rooms_not_its_own_row(self) -> None:
        """Unchanged by the column swap, and the reason the walk was reused
        rather than replaced: a container's row describes the BUILDING, not the
        rooms staff place families into."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, is_accessible=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, is_accessible=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, is_accessible=True, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-lodge"].ramp_coverage == "all"
        assert by_code["gt-lodge"].is_accessible is False

    # ⛔ `test_a_containers_own_accessible_flag_is_discarded_by_its_rooms`
    # USED TO SIT HERE, pinning the opposite answer: a container recorded
    # ACCESSIBLE was overruled DOWNWARD to `none` by rooms that were not, so
    # a staff assessment on the building was discarded. Its own docstring
    # said that behaviour was pinned rather than endorsed and that changing
    # it had to be a deliberate, designed change rather than something
    # slipped in under a green suite. The owner ruled on 2026-08-30 and this
    # is that change -- `TestStepFreeRollsDownToo` below carries the new
    # answer, the residual risk, and why step-free is not exempted.

    @pytest.mark.asyncio
    async def test_a_split_building_is_some(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, is_accessible=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, is_accessible=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.ramp_coverage for u in roster.units}["gt-lodge"] == "some"

    @pytest.mark.asyncio
    async def test_the_only_unknown_left_is_the_empty_aggregation(self) -> None:
        """`unknown` is no longer an assessment state -- a bool cannot be
        unanswered. It survives exactly where `power_coverage` and
        `fridge_coverage` already report it: a container whose every room has
        been deactivated has nothing to say, and `none` would be a claim."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, is_active=False, is_accessible=True, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.ramp_coverage for u in roster.units}["gt-lodge"] == "unknown"

    @pytest.mark.asyncio
    async def test_an_unconfirmed_room_answers_at_face_value(self) -> None:
        """kindred#2526, and it survives the column swap: `is_confirmed` is a
        staff work-down checklist, never an input to a verdict."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-1", "Ridge 1", sleeps=4, is_confirmed=False, is_accessible=True),
                _unit("u2", "ridge-2", "Ridge 2", sleeps=4, is_confirmed=False, is_accessible=False),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.ramp_coverage for u in roster.units}
        assert by_code["ridge-1"] == "all"
        assert by_code["ridge-2"] == "none"

    @pytest.mark.asyncio
    async def test_the_four_coverages_are_resolved_independently(self) -> None:
        """One walk, four answers. None of them may borrow a verdict from
        another now that all four grade through `amenity_coverage`."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit(
                    "u1",
                    "ridge-1",
                    "Ridge 1",
                    sleeps=4,
                    has_power=True,
                    has_fridge=False,
                    has_ac=True,
                    is_accessible=False,
                ),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].power_coverage == "all"
        assert roster.units[0].fridge_coverage == "none"
        assert roster.units[0].ac_coverage == "all"
        assert roster.units[0].ramp_coverage == "none"


class TestBathroomIndexAncestorCodes:
    """`_BathroomIndex.ancestor_codes` -- the module's ONE upward walk.

    `leaf_codes_under` beside it is the ONE downward walk and this is its
    mirror, added for the amenity roll-down ruling of 2026-08-30: *"things
    can always roll DOWNWARDS, not up"*. Two walks over one tree are free to
    drift, which is why each direction gets exactly one implementation.

    `drawn_units` keeps its own inline `_parent_of` climb ON PURPOSE and is
    not refactored onto this. That walk tests `is_combined` as it goes and
    BLOCKS on a cycle rather than merely stopping, so it is a different
    traversal wearing a similar shape -- folding a combined-node rule into
    the walk the amenity resolvers share would put a board-drawing concern
    inside a grading one.

    Cycle-guarded for the same reason every walk here is: the server guards
    against WRITING a cycle (`guardUnitParentCycle`, kindred#1899), but a
    cycle already in the data must not hang a request.
    """

    def test_it_returns_every_ancestor_nearest_first(self) -> None:
        index = _BathroomIndex.build(
            [
                _summary("block", is_container=True),
                _summary("wing", is_container=True, parent_code="block"),
                _summary("room", parent_code="wing"),
            ]
        )

        assert index.ancestor_codes("room") == ("wing", "block")

    def test_a_root_has_no_ancestors(self) -> None:
        index = _BathroomIndex.build([_summary("block", is_container=True), _summary("room", parent_code="block")])

        assert index.ancestor_codes("block") == ()

    def test_a_code_the_registry_does_not_hold_has_no_ancestors(self) -> None:
        """A total function over any code, the way `leaf_codes_under` is --
        the callers hand it a `unit.code` and must not have to pre-check."""
        index = _BathroomIndex.build([_summary("room")])

        assert index.ancestor_codes("nowhere") == ()

    def test_a_blank_parent_code_is_never_looked_up(self) -> None:
        """`drawn_units`' `_parent_of` guard, on the shared walk. A blank
        `code` is a valid if unfortunate registry value and `units_by_code`
        is keyed on it, so a row with no code occupies the SAME `""` key that
        `parent_code == ""` uses to mean NO PARENT. Without the guard a root
        would inherit from whichever row happens to have a blank code.
        """
        index = _BathroomIndex.build([_summary("", is_container=True, has_power=True), _summary("room")])

        assert index.ancestor_codes("room") == ()

    def test_a_self_parent_does_not_hang(self) -> None:
        index = _BathroomIndex.build([_summary("loop", is_container=True, parent_code="loop")])

        assert index.ancestor_codes("loop") == ()

    def test_a_two_cycle_does_not_hang(self) -> None:
        index = _BathroomIndex.build(
            [
                _summary("a", is_container=True, parent_code="b"),
                _summary("b", is_container=True, parent_code="a"),
            ]
        )

        assert index.ancestor_codes("a") == ("b",)
        assert index.ancestor_codes("b") == ("a",)


class TestAmenityRollDown:
    """`effective(unit, flag) = own OR any ancestor's` -- the owner's ruling
    of 2026-08-30, on every coverage grain the shared walk resolves.

    Verbatim: *"i think there is no conflict, tbh. the only case is 'staff
    set things at the wrong level' which is a data change. both yes = yes.
    container yes = yes. leaf yes = yes. both no = no."* So this is a PURE
    OR down the tree. There is no conflict state, no sentinel, no stored
    state and no schema change -- a container's `0` still asserts nothing,
    which is why the disagreement it can produce with a leaf's `1` is not a
    contradiction to resolve.

    ⚠️ THIS REVERSES ONE HALF of kindred#1912's rule, and only one half. A
    container's FALSE is still discarded, because that is what was measured:
    nearly all of the 2026 containers record `has_power = 0` over
    powered rooms. Its TRUE now answers, because a `1` is a claim somebody
    typed and there is no reading of it that means "no" -- the original
    measurement was about a container's FALSE value being wrong and never
    spoke to the opposite direction.

    THE BLAST RADIUS WAS MEASURED AT ZERO before this shipped: over
    `pb_data/data-prod.db`, none of the cards changes any graded coverage.
    The only two (ancestor true, descendant false) pairs in the entire
    registry are `has_tub` and `has_crib` on one house, and neither column
    has a coverage grain or a board consumer.

    ⛔ NOT EVERYTHING ROLLS. `sleeps` / `beds` / `max_beds` are quantities
    and sum UP the tree; `is_confirmed` is a per-location staff checklist and
    rolling it down would mark every room confirmed with nobody having
    walked it; `bathroom` is a location-bearing enum inferred UPWARD from
    its leaves (`_resolve_bathroom`, pinned below).
    """

    @pytest.mark.asyncio
    async def test_a_container_that_asserts_covers_rooms_that_record_nothing(self) -> None:
        """*"container yes = yes"*. The whole point of the ruling: staff tick
        the amenity at the HIGHEST level that is true and it reaches every
        room, instead of ticking it on each room by hand."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=False, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_power=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-lodge"].power_coverage == "all"
        assert by_code["gt-lodge-1"].power_coverage == "all"
        assert by_code["gt-lodge-2"].power_coverage == "all"

    @pytest.mark.asyncio
    async def test_the_rooms_own_stored_flag_is_left_untouched(self) -> None:
        """RESOLVED, NEVER STORED. Only the derived grade moves; the payload
        still carries what the registry row says, because the admin panels
        write `lodging_units` straight to PocketBase from the browser
        (`lodgingCrud.ts`) and a value this walk wrote back would have no
        recompute trigger on the one path that edits amenities."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-lodge-1"].has_power is False
        assert by_code["gt-lodge-1"].power_coverage == "all"

    @pytest.mark.asyncio
    async def test_a_grandchild_inherits_from_its_grandparent(self) -> None:
        """The walk climbs to any depth, mirroring `leaf_codes_under`'s
        descent. The owner's worked example is three container levels deep
        and offers a CHOICE of where to tick -- *"we could set it at 3
        container levels, 1 container parent level, or at each leaf,
        whatever"* -- so all three spellings have to give the same answer or
        the choice is not really offered.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "hc-block", "Health Block", is_container=True, has_power=True),
                _unit("c2", "hc-wing-a", "Wing A", is_container=True, has_power=False, parent_unit="c1"),
                _unit("u1", "hc-a-1", "A1", sleeps=2, has_power=False, parent_unit="c2"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.power_coverage for u in roster.units}
        assert by_code["hc-block"] == "all"
        assert by_code["hc-wing-a"] == "all"
        assert by_code["hc-a-1"] == "all"

    @pytest.mark.asyncio
    async def test_a_sibling_subtree_is_untouched(self) -> None:
        """ANCESTRY, NOT PROXIMITY, and the owner's own example is ambiguous
        about it: a two-storey building splits into an upper and a lower
        container, and setting an amenity on ONE of them must not reach the
        rooms under the other. Only a unit ON THE PATH answers."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-block", "Block", is_container=True, has_power=False),
                _unit("c2", "gt-block-up", "Block Upper", is_container=True, has_power=True, parent_unit="c1"),
                _unit("c3", "gt-block-down", "Block Lower", is_container=True, has_power=False, parent_unit="c1"),
                _unit("u1", "gt-block-1", "Block 1", sleeps=2, has_power=False, parent_unit="c2"),
                _unit("u2", "gt-block-3", "Block 3", sleeps=2, has_power=False, parent_unit="c3"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.power_coverage for u in roster.units}
        assert by_code["gt-block-1"] == "all"
        assert by_code["gt-block-3"] == "none"
        assert by_code["gt-block-down"] == "none"
        # The root sees ONE of its two leaves covered, from below.
        assert by_code["gt-block"] == "some"

    @pytest.mark.asyncio
    async def test_a_container_that_records_nothing_still_grades_from_its_rooms(self) -> None:
        """*"leaf yes = yes"*, and NOTHING ROLLS UPWARD. The half of
        kindred#1912 this change does NOT touch: a container's `0` asserts
        nothing, so its rooms still supply the verdict and a split building
        still reads `some` rather than being promoted by one covered room.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=True, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, has_power=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.power_coverage for u in roster.units}
        assert by_code["gt-lodge"] == "some"
        assert by_code["gt-lodge-1"] == "all"
        assert by_code["gt-lodge-2"] == "none"

    @pytest.mark.asyncio
    async def test_both_no_is_still_no(self) -> None:
        """*"both no = no"*. The OR adds nothing where nothing is asserted --
        this is the arm that keeps the change from being a blanket widening.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.power_coverage for u in roster.units}
        assert by_code["gt-lodge"] == "none"
        assert by_code["gt-lodge-1"] == "none"

    @pytest.mark.asyncio
    async def test_a_container_that_asserts_with_no_active_room_left_is_all_not_unknown(self) -> None:
        """THE DEGENERATE BRANCH, AND IT MOVES. `unknown` is the EMPTY
        AGGREGATION -- nothing answered, so there is nothing to say. Once the
        container itself asserts, something HAS answered, and discarding it
        for want of a room is the exact bug the ruling fixes.

        No production container is in this state today (every one
        has at least one active leaf), so this pins the rule rather than a
        data case.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=False, is_active=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.power_coverage for u in roster.units}["gt-lodge"] == "all"

    @pytest.mark.asyncio
    async def test_a_retired_room_still_does_not_answer_for_its_building(self) -> None:
        """UNCHANGED BY THE ROLL-DOWN, and deliberately so: the `is_active`
        filter is about who can be PLACED there, and roll-down runs the other
        way. A retired room's `1` is still not the building's answer, so a
        container with nothing else left still reports `unknown` rather than
        borrowing it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_power=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_power=True, is_active=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.power_coverage for u in roster.units}["gt-lodge"] == "unknown"

    @pytest.mark.asyncio
    async def test_every_coverage_grain_rolls_down_not_just_power(self) -> None:
        """ALL SIX CALLERS OF THE SHARED WALK, pinned in one place. The rule
        lives in `_resolve_amenity_coverage` precisely so a per-amenity
        exception cannot be added without being noticed, and an amenity that
        did not roll down while its five neighbours did would be exactly the
        inconsistency the shared walk exists to prevent.

        Step-free is in this list ON PURPOSE -- see
        `TestStepFreeRollsDownToo` below, which carries the argument.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit(
                    "c1",
                    "gt-lodge",
                    "Lodge",
                    is_container=True,
                    has_power=True,
                    has_fridge=True,
                    has_ac=True,
                    has_heat=True,
                    is_weatherized=True,
                    is_accessible=True,
                ),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        room = {u.code: u for u in roster.units}["gt-lodge-1"]
        assert room.power_coverage == "all"
        assert room.fridge_coverage == "all"
        assert room.ac_coverage == "all"
        assert room.heat_coverage == "all"
        assert room.weatherized_coverage == "all"
        assert room.ramp_coverage == "all"

    @pytest.mark.asyncio
    async def test_a_shared_fridge_on_the_building_still_narrows_to_a_fridge(self) -> None:
        """The roll-down composes with `has_shared_fridge`'s OR rather than
        bypassing it: the container asserts a SHARED fridge only, which is
        still a fridge (owner ruling 2026-08-15), so every room below it
        reads covered. The one house in the 2026 registry that carries a
        container-level tub and crib over four rooms that record neither is
        exactly this shape.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_fridge=False, has_shared_fridge=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert {u.code: u.fridge_coverage for u in roster.units}["gt-lodge-1"] == "all"

    @pytest.mark.asyncio
    async def test_the_bathroom_enum_is_exempt_and_does_not_roll_down(self) -> None:
        """⛔ THE ONE RESOLVER THAT STAYS OUT, and the reason is stronger
        after this change rather than weaker. `bathroom` is a
        LOCATION-BEARING ENUM, not a presence-of-service bool: `private` on a
        container does not mean every room below it has its own private
        bathroom, and rolled down that is exactly what it would claim -- false
        for every two-bedroom-one-bath house in the registry.

        `_resolve_bathroom` infers the container's value UPWARD from its
        leaves plus `bathroom_group` exclusivity, which is the opposite
        direction and the correct one for that question.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, bathroom="private"),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, bathroom="shared", parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, bathroom="shared", parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u.bathroom for u in roster.units}
        assert by_code["gt-lodge-1"] == "shared"
        assert by_code["gt-lodge-2"] == "shared"


class TestStepFreeRollsDownToo:
    """`is_accessible` is IN the roll-down, and that is a deliberate call
    with a named residual risk -- read this before exempting it.

    THE RISK, stated rather than discovered: roll-down can only WIDEN.
    Ticking `is_accessible` on a two-storey building would grade its
    upper-floor rooms `all` -- rooms reached by stairs. Nothing in the model
    stops that, because nothing in the model can express "except the upper
    floor" (a descendant's `0` asserts nothing, so it has no force to take a
    claim back).

    WHY IT SHIPS ANYWAY:

    * The owner's motivating example IS this field: his worked case sets
      accessibility on two multi-storey buildings at three container levels
      at once. Container-level accessibility is what was asked for.
    * BLAST RADIUS ZERO, measured on the 2026 snapshot: `is_accessible = 1`
      on very few rows, and all of them are LEAVES. No container
      carries it, so nothing moves today.
    * The direction of error is a staff data entry a staff member can undo by
      untickng the container, not a stored state anyone has to migrate.

    ⚠️ THE ORIGINAL PLAN NAMED A CONFLICT REPORT as this field's safety net --
    an admin queue listing every (ancestor true, descendant false) pair. THAT
    REPORT WAS NOT BUILT: the owner ruled there is no conflict to report,
    *"the only case is 'staff set things at the wrong level' which is a data
    change"*. So the net is the ruling itself. If a later reader wants belt
    and braces for accessibility specifically, that is a new design question
    and it starts by reopening the ruling, not by quietly exempting the field.
    """

    @pytest.mark.asyncio
    async def test_a_container_marked_accessible_covers_its_rooms(self) -> None:
        """REPLACES the removed step-free test that pinned the OPPOSITE
        answer -- a container recorded accessible overruled DOWNWARD to
        `none` by rooms that were not. That test said in as many words that
        changing it had to be deliberate and designed. This is that change;
        see the note left at its old site in `TestUnitStepFreeCoverage`.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, is_accessible=True),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, is_accessible=False, parent_unit="c1"),
                _unit("u2", "gt-lodge-2", "Lodge 2", sleeps=4, is_accessible=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        # The building's OWN flag still reaches the payload untouched -- the
        # grade is derived beside it, never written back over it.
        assert by_code["gt-lodge"].is_accessible is True
        assert by_code["gt-lodge"].ramp_coverage == "all"
        assert by_code["gt-lodge-1"].ramp_coverage == "all"
        assert by_code["gt-lodge-2"].ramp_coverage == "all"

    @pytest.mark.asyncio
    async def test_has_ramp_does_not_roll_down_because_nothing_grades_from_it(self) -> None:
        """`has_ramp` is a THREE-VALUE select kept as provenance for the 14
        staff assessments (kindred#2327). It is not a presence bool, no
        verdict reads it, and the roll-down never touches it -- a container's
        `yes` leaves every room's stored value exactly as staff typed it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("c1", "gt-lodge", "Lodge", is_container=True, has_ramp="yes", is_accessible=False),
                _unit("u1", "gt-lodge-1", "Lodge 1", sleeps=4, has_ramp="", is_accessible=False, parent_unit="c1"),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["gt-lodge-1"].has_ramp == ""
        assert by_code["gt-lodge-1"].ramp_coverage == "none"


def _journey_repo(**overrides: Any) -> MagicMock:
    """A repository mock for the household journey, served from ONE world.

    `cabins_by_year` is that world: every household's staff-written cabin,
    per year, keyed by household CampMinder id. Each read the journey can ask
    is derived from it, so no test can describe a household whose own cabin
    disagrees with the year-wide picture:

    * `fetch_household_registration_cabins` -- this household's row of it,
      unless a test sets that read explicitly (the paper-registration tests
      need a cabin the world does not otherwise hold).
    * `year_has_any_cabin` -- whether the year holds a cabin for anybody.
    * `fetch_cabin_assignments_by_household_cm_id` -- the year-wide join, kept
      mocked per year so the tests that pin the journey NOT sweeping it have
      a real attribute to assert against.
    """
    cabins_by_year: dict[int, dict[int, str]] = overrides.pop("cabins_by_year", {})
    own_cabins_set = "fetch_household_registration_cabins" in overrides
    repo = _repo(**overrides)

    async def _cabins(year: int) -> dict[int, str]:
        return cabins_by_year.get(year, {})

    async def _own(household_cm_id: int) -> dict[int, str]:
        return {year: cabins[household_cm_id] for year, cabins in cabins_by_year.items() if household_cm_id in cabins}

    async def _any(year: int) -> bool:
        return any(cabin.strip() for cabin in cabins_by_year.get(year, {}).values())

    repo.fetch_cabin_assignments_by_household_cm_id = AsyncMock(side_effect=_cabins)
    repo.year_has_any_cabin = AsyncMock(side_effect=_any)
    if not own_cabins_set:
        repo.fetch_household_registration_cabins = AsyncMock(side_effect=_own)
    return repo


class _RegistrationWorld:
    """`households` and `family_camp_registrations` as PocketBase holds them,
    answering each repository read by that read's own filter.

    The fixture for pinning housing across a change of READ: the year-wide
    join and the per-household reads have to agree on every year, and the only
    honest way to show that is to serve both from the same two tables.
    """

    def __init__(self, households: list[tuple[str, int, int]], registrations: list[tuple[int, str, str]]) -> None:
        # (pb_id, cm_id, year) and (year, household pb_id, cabin_assignment).
        self.households = {pb_id: (cm_id, year) for pb_id, cm_id, year in households}
        self.registrations = registrations

    async def sweep(self, year: int) -> dict[int, str]:
        """`fetch_cabin_assignments_by_household_cm_id`: the year's
        registrations joined to the SAME year's households."""
        out: dict[int, str] = {}
        for reg_year, household, cabin in self.registrations:
            cm_id, household_year = self.households[household]
            if reg_year == year and household_year == year and cabin.strip() and cm_id:
                out[cm_id] = cabin.strip()
        return out

    async def own_cabins(self, household_cm_id: int) -> dict[int, str]:
        """`fetch_household_registration_cabins`: `household.cm_id = X`, only
        rows hung off their own year's household, raw."""
        out: dict[int, str] = {}
        for reg_year, household, cabin in self.registrations:
            cm_id, household_year = self.households[household]
            if cm_id == household_cm_id and household_year == reg_year:
                out[reg_year] = cabin
        return out

    async def any_cabin(self, year: int) -> bool:
        """`year_has_any_cabin`: `year = Y && cabin_assignment != "" &&
        household.year = year && household.cm_id > 0`, with the hit's cabin
        held to the join's strip."""
        for reg_year, household, cabin in self.registrations:
            cm_id, household_year = self.households[household]
            if reg_year == year and household_year == year and cabin.strip() and cm_id > 0:
                return True
        return False

    def repo(self, **overrides: Any) -> MagicMock:
        repo = _repo(**overrides)
        repo.fetch_cabin_assignments_by_household_cm_id = AsyncMock(side_effect=self.sweep)
        repo.fetch_household_registration_cabins = AsyncMock(side_effect=self.own_cabins)
        repo.year_has_any_cabin = AsyncMock(side_effect=self.any_cabin)
        return repo


class TestHouseholdJourneyHousingAcrossYears:
    """Risk 1 of the cache-gap audit, pinned BEFORE the year-wide sweep left
    the household journey.

    The sweep did two jobs: it named this household's cabin each year, and its
    bare non-emptiness told "unknown" (the year recorded no cabins for anyone,
    2017-2021) from "not placed" (a blank in a year others were housed in).
    One multi-year household crosses every state, so a replacement that gets
    either job wrong for any year fails here.
    """

    FC_2022 = _rec(cm_id=1000301, name="Family Camp 1", start_date="2022-06-03")
    FC_2023 = _rec(cm_id=1000302, name="Family Camp 2", start_date="2023-06-09")

    WORLD = _RegistrationWorld(
        households=[
            ("hh19", 2000001, 2019),
            ("hh22", 2000001, 2022),
            ("hh23", 2000001, 2023),
            ("hh24", 2000001, 2024),
            ("hh25", 2000001, 2025),
            ("ot19", 2000002, 2019),
            ("ot22", 2000002, 2022),
            ("ot23", 2000002, 2023),
        ],
        registrations=[
            # 2019: nobody anywhere has a cabin -- unknown.
            (2019, "hh19", ""),
            (2019, "ot19", ""),
            # 2022: placed, on the one weekend it attended.
            (2022, "hh22", "Cedar Lodge"),
            (2022, "ot22", "Pine Cabin"),
            # 2023: blank while another household was housed -- not placed.
            (2023, "hh23", ""),
            (2023, "ot23", "Birch Cabin"),
            # 2024: placed, typed with stray whitespace the join strips.
            (2024, "hh24", "  Meadow House 1 "),
            # 2025: a paper registration -- a cabin and no attendee row.
            (2025, "hh25", "Oak Cabin"),
        ],
    )

    @pytest.mark.asyncio
    async def test_every_years_cabin_and_housing_state_is_todays(self) -> None:
        repo = self.WORLD.repo(
            fetch_household_family_attendees=[
                _rec(year=2019, status_id=2, **vars(_child())),
                _rec(year=2022, status_id=2, **vars(_child(session=self.FC_2022))),
                _rec(year=2023, status_id=2, **vars(_child(session=self.FC_2023))),
                _rec(year=2024, status_id=2, **vars(_child())),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [
            (y.year, y.housing, y.cabin_name, y.cabin_name_raw, y.housing_session_cm_id) for y in journey.years
        ] == [
            (2025, "placed", "Oak Cabin", "Oak Cabin", None),
            (2024, "placed", "Meadow House 1", "Meadow House 1", None),
            (2023, "not_placed", "", "", None),
            (2022, "placed", "Cedar Lodge", "Cedar Lodge", 1000301),
            (2019, "unknown", "", "", None),
        ]

    @pytest.mark.asyncio
    async def test_the_journey_never_sweeps_a_whole_year(self) -> None:
        """The household's own cabin is already in hand from its per-household
        read, so a year-wide join of `households` and `family_camp_registrations`
        -- once per journey year, back to 2017 -- bought one string it already
        had. It was about 2.9 s of a 3.3 s first open.

        What the sweep's emptiness decided is asked directly instead, and only
        where it can matter: a year this household holds a cabin in is placed
        whatever anyone else holds.
        """
        repo = self.WORLD.repo(
            fetch_household_family_attendees=[
                _rec(year=2019, status_id=2, **vars(_child())),
                _rec(year=2022, status_id=2, **vars(_child())),
                _rec(year=2023, status_id=2, **vars(_child())),
            ],
        )

        await LodgingRosterService(repo).build_household_journey(2000001)

        repo.fetch_cabin_assignments_by_household_cm_id.assert_not_called()
        asked = sorted(call.args[0] for call in repo.year_has_any_cabin.await_args_list)
        assert asked == [2019, 2023]


class TestHouseholdJourney:
    """The household's year-over-year record (kindred#2073).

    THE DATA HAS FIVE STATES, NOT TWO, and conflating any pair of them is the
    main risk this view carries. Measured on the production snapshot
    2026-08-09:

    1. 2022-2025 -- housing history exists. Many households are placed in two
       or more of those four years; that is the population this pays off for.
    2. 2017-2021 -- family registrations and ZERO cabin assignments. A
       year with attendance and no cabin is UNKNOWN HOUSING, not "attended,
       unplaced".
    3. 2026 -- mostly not placed yet. A blank there is a genuine to-do, not a gap
       in the record, and the two must not read alike.
    4. 2020 -- family attendee rows and not one with `status_id = 2`.
       Camp cancelled the season after families had already enrolled, so
       every row reads `Cancelled`.
    5. 2021 -- no family attendee rows AT ALL. Camp cancelled in advance and
       nobody ever enrolled: verified against the CampMinder API itself,
       which returns enrollment rows for 2021 and ZERO on every one of its
       family sessions. The `family_camp_registrations` rows carry no
       cabin and no enrollment behind them.

    ⇒ STATES 4 AND 5 NO LONGER RENDER AT ALL (kindred#2516). A year appears
    only where the household was actually ENROLLED, exactly as summer does --
    `fetchCamperJourney` filters `status = "enrolled"`. Registration and
    `family_camp_adults` rows stop being year sources of their own and become
    qualifiers on an adult weekend; see `test_an_adult_weekend_...` below.
    """

    @pytest.mark.asyncio
    async def test_a_placed_year_carries_the_staff_written_cabin(self) -> None:
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2025, status_id=2, **vars(_child()))],
            cabins_by_year={2025: {2000001: "Cedar Lodge - Room 2"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [y.year for y in journey.years] == [2025]
        assert journey.years[0].housing == "placed"
        assert journey.years[0].cabin_name == "Cedar Lodge - Room 2"

    @pytest.mark.asyncio
    async def test_a_year_nobody_was_placed_in_is_unknown_housing_not_unplaced(self) -> None:
        """State 2. 2017-2021 record no cabin for ANY household, so a blank
        there is a gap in the record and must never be reported as a family
        who went unhoused.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2019, status_id=2, **vars(_child()))],
            cabins_by_year={},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].housing == "unknown"
        assert journey.years[0].cabin_name == ""

    @pytest.mark.asyncio
    async def test_a_blank_in_a_year_others_were_placed_in_is_not_placed(self) -> None:
        """State 3, and the distinction that is the whole point. The year
        records housing for somebody, so this household's blank is a real
        absence rather than an unrecorded one.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2026, status_id=2, **vars(_child()))],
            cabins_by_year={2026: {2000999: "Pine Cabin"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].housing == "not_placed"
        assert journey.years[0].cabin_name == ""

    @pytest.mark.asyncio
    async def test_a_cancelled_season_does_not_render_the_year_at_all(self) -> None:
        """State 4, REVERSED by kindred#2516. Every 2020 attendee row is
        cancelled, so `status_id = 2` removes them all -- and a household
        that did not attend must not carry the year at all. A registration
        row is a form somebody filled in, not attendance.

        This is the defect staff reported: a family waitlisted or cancelled
        for a weekend still showed that year in the journey, indistinguishable
        from a year they were actually with us.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[],
            fetch_household_registration_cabins={2020: ""},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years == []

    @pytest.mark.asyncio
    async def test_a_year_with_adults_and_no_enrolled_attendee_does_not_render(self) -> None:
        """State 5, REVERSED by kindred#2516. `family_camp_adults` rows are
        registration-form answers, so they say a household FILLED THE FORM,
        never that it turned up. 2021 is the vivid case: it has adult rows for
        hundreds of households and not one enrolled attendee anywhere in the year,
        because camp cancelled in advance.

        The read itself SURVIVES -- it is still the only source of a
        discovered year's adults, since a family-camp adult has no `persons`
        row anywhere. It just stops discovering years by itself.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[],
            fetch_household_adults_by_year={2021: [_adult(name="Olivia Johnson")]},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years == []

    @staticmethod
    def _family_row(year: int, status_id: int = 2, **kw: Any) -> SimpleNamespace:
        """One family-session attendee row at a GIVEN status.

        The read stopped filtering on `status_id` in kindred#2516, so a
        cancelled row now reaches the service and its status is what the year
        rule turns on. Defaults to enrolled, which is what every other fixture
        in this class means.
        """
        return _rec(year=year, status_id=status_id, **vars(_child(**kw)))

    @pytest.mark.asyncio
    async def test_a_cabin_with_no_attendee_row_at_all_renders__paper_registration(self) -> None:
        """THE PAPER EXCEPTION. Adults-only family camp is never entered into
        CampMinder, so a household that registered on paper has no attendee
        row in any state -- and the cabin staff typed is its only trace.
        Somebody with a cabin slept here, so the year is real.

        A few dozen household-years on the production snapshot, nearly all in 2022
        -- the post-COVID restart, when paper registration was heaviest -- and
        next to none a year since.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[],
            fetch_household_registration_cabins={2022: "Cedar Lodge"},
            cabins_by_year={2022: {2000001: "Cedar Lodge"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [y.year for y in journey.years] == [2022]
        assert journey.years[0].housing == "placed"

    @pytest.mark.asyncio
    async def test_a_whitespace_only_cabin_is_no_paper_registration(self) -> None:
        """A cabin proves somebody slept here only if it names something. The
        year-wide join strips before it keeps a cabin, and nothing trims
        `Family Camp Cabin` on the way in, so a string of spaces with no
        attendee row is a blank form, not a paper registration."""
        repo = _journey_repo(
            fetch_household_family_attendees=[],
            fetch_household_registration_cabins={2022: "   "},
            cabins_by_year={2022: {2000002: "Pine Cabin"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years == []

    @pytest.mark.asyncio
    async def test_a_cabin_beside_a_cancelled_child_does_not_render_the_stale_string(self) -> None:
        """⛔ THE HALF THAT IS EASY TO GET WRONG, and the reason the read
        returns cancelled rows at all.

        A household whose child was booked and then cancelled ALSO holds a
        cabin: staff assigned it before the cancellation and nothing clears
        the field, so the string is stale rather than evidence. 101
        household-years look exactly like the paper case to an enrolled-only
        read, and they must not render.

        The discriminator is whether a family-session row exists AT ALL -- a
        cancellation leaves one, a paper registration leaves none.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[self._family_row(2022, status_id=32)],
            fetch_household_registration_cabins={2022: "Cedar Lodge"},
            cabins_by_year={2022: {2000001: "Cedar Lodge"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years == []

    @pytest.mark.asyncio
    async def test_a_registration_with_no_cabin_and_no_child_does_not_render(self) -> None:
        """A registration row on its own is still just a form somebody filled
        in. Without a cabin there is no evidence anybody came, which is why
        2020 and 2021 drop in full: `cabin_assignment` is blank on every
        row from 2017-2021.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[],
            fetch_household_registration_cabins={2021: "", 2020: ""},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years == []

    @pytest.mark.asyncio
    async def test_a_cancelled_child_is_not_published_as_a_member(self) -> None:
        """The status filter moved out of the query and into the walk, so it
        has to still gate MEMBERSHIP. A cancelled sibling beside an enrolled
        one must not appear in the party, or the read's widening would leak
        every cancellation onto the card.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[
                self._family_row(2025, cm_id=1000001, first="Emma", last="Johnson"),
                self._family_row(2025, status_id=32, cm_id=1000002, first="Liam", last="Johnson"),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [c.display_name for c in journey.years[0].children] == ["Emma Johnson"]

    @pytest.mark.asyncio
    async def test_the_journey_row_no_longer_publishes_an_enrollment_state(self) -> None:
        """kindred#2305, INVERTED by #2516's ruling. The field existed to word
        a "No enrollment" chip; with a non-enrolled year no longer rendering
        at all, every remaining row would report the same constant. A field
        that can only hold one value is not information, and a chip that can
        never fire is dead code on a staff surface.
        """
        repo = _journey_repo(fetch_household_family_attendees=[_rec(year=2025, status_id=2, **vars(_child()))])

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert not hasattr(journey.years[0], "enrollment")

    @pytest.mark.asyncio
    async def test_the_party_is_derived_per_year_never_carried_forward(self) -> None:
        """HOUSEHOLD GRAIN, NOT CAMPER GRAIN. A household's party changes
        composition year to year -- children age out, adults change -- so
        each year's members come from that year's rows and no other's.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2024, status_id=2, **vars(_child(cm_id=1000001, first="Ava", last="Martinez"))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Ava", last="Martinez"))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000002, first="Liam", last="Martinez"))),
            ],
            fetch_household_adults_by_year={2025: [_adult(name="Sofia Martinez")]},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        by_year = {y.year: y for y in journey.years}
        assert [c.display_name for c in by_year[2024].children] == ["Ava Martinez"]
        assert by_year[2024].adults == []
        assert sorted(c.display_name for c in by_year[2025].children) == ["Ava Martinez", "Liam Martinez"]
        assert [a.display_name for a in by_year[2025].adults] == ["Sofia Martinez"]

    @pytest.mark.asyncio
    async def test_a_child_enrolled_in_two_weekends_of_one_year_is_listed_once(self) -> None:
        """A JOURNEY ROW IS A YEAR, NOT A SESSION, and this is the seam where
        that stops being a wording point.

        A family can book two of a season's weekends, which gives one child
        TWO enrolled family attendee rows in the same year -- both expanding
        to the same `persons` record, because `persons` is per-year rather
        than per-enrollment. Measured on the production snapshot 2026-08-09:
        every year from 2017 on has some children like that. One household can
        list several children in a year and more attendee rows than children.

        Collecting per attendee row therefore prints the child twice, adds
        them twice to the modal's headcount, and renders two <li>s under one
        `person_cm_id` React key. Dedupe on the CampMinder person id, which is
        the identity the wire already keys the child by.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2026, status_id=2, **vars(_child(cm_id=1000001, first="Emma", last="Johnson", age=9))),
                _rec(year=2026, status_id=2, **vars(_child(cm_id=1000001, first="Emma", last="Johnson", age=9))),
                _rec(year=2026, status_id=2, **vars(_child(cm_id=1000002, first="Liam", last="Johnson", age=7))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [c.person_cm_id for c in journey.years[0].children] == [1000001, 1000002]

    @pytest.mark.asyncio
    async def test_years_run_newest_first_and_span_every_trace(self) -> None:
        """The window is DISCOVERED, not chosen -- but it is discovered from
        ENROLLMENT alone (kindred#2516). A hard-coded floor would either
        invent empty rows or truncate a long-standing family; a registration
        trace invents a year the household never attended.

        Attendance still reaches further back than housing, which is the half
        of the original argument that survives: 2018 renders with no cabin.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2018, status_id=2, **vars(_child())),
                _rec(year=2024, status_id=2, **vars(_child())),
            ],
            fetch_household_adults_by_year={2021: [_adult()]},
            fetch_household_registration_cabins={2021: ""},
            cabins_by_year={2024: {2000001: "Pine Cabin"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [y.year for y in journey.years] == [2024, 2018]

    @pytest.mark.asyncio
    async def test_the_any_cabin_check_is_asked_only_about_traced_years(self) -> None:
        """Never at a hard-coded year: the check is asked only about years the
        household actually appears in, and the year-wide sweep not at all.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2024, status_id=2, **vars(_child())),
                _rec(year=2025, status_id=2, **vars(_child())),
            ],
        )

        await LodgingRosterService(repo).build_household_journey(2000001)

        asked = sorted(call.args[0] for call in repo.year_has_any_cabin.await_args_list)
        assert asked == [2024, 2025]
        repo.fetch_cabin_assignments_by_household_cm_id.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_household_with_no_trace_at_all_returns_no_years(self) -> None:
        """Empty is a legitimate answer -- a first-time family -- and must be
        an empty list rather than a fabricated current-year row.
        """
        journey = await LodgingRosterService(_journey_repo()).build_household_journey(2000001)

        assert journey.household_cm_id == 2000001
        assert journey.years == []

    @pytest.mark.asyncio
    async def test_a_blank_adult_slot_is_published_unfiltered(self) -> None:
        """Same contract as the roster's own party (kindred#1925/#2046): the
        server publishes every `family_camp_adults` row and only the COUNT is
        filtered, so the client can still see what was declined. The client
        applies `isAttendingAdultName` at render time.

        The enrolled child is what puts 2025 on the journey at all since
        kindred#2516 -- an adults row no longer discovers a year by itself.
        This test is about what the year PUBLISHES, so it needs a year.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2025, status_id=2, **vars(_child()))],
            fetch_household_adults_by_year={2025: [_adult(name="Olivia Johnson"), _adult(adult_number=2, name="NA")]},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [a.display_name for a in journey.years[0].adults] == ["Olivia Johnson", "NA"]

    @pytest.mark.asyncio
    async def test_children_carry_the_structured_surname_the_naming_rule_reads(self) -> None:
        """kindred#2180 put `last_name` on the wire because the family label
        is built from the children's deduplicated surnames, and splitting the
        trailing token off `display_name` is the wrong surname for the few
        children whose own last_name contains a space. The journey's heading
        takes the UNION of these across years, so it needs the same column.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2025, status_id=2, **vars(_child(first="Ava", last="Martinez Garcia"))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        child = journey.years[0].children[0]
        assert child.display_name == "Ava Martinez Garcia"
        assert child.last_name == "Martinez Garcia"

    @pytest.mark.asyncio
    async def test_an_unresolvable_household_is_an_empty_journey_not_a_query(self) -> None:
        """`_build_household_parties` gives an unresolvable household
        `household_cm_id = 0`; a journey for it must read nothing.
        """
        repo = _journey_repo()

        journey = await LodgingRosterService(repo).build_household_journey(0)

        assert journey.years == []
        repo.fetch_cabin_assignments_by_household_cm_id.assert_not_called()
        repo.year_has_any_cabin.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_historical_years_age_is_the_childs_age_that_year_not_today_kindred_2420(self) -> None:
        """The regression pin for kindred#2420.

        `persons.age` is CampMinder's LIVE attribute, mirrored verbatim
        whenever the sync last touched the row -- not "age as of that
        year's season", however plausible a stored number looks on its own.
        A fixture whose stored `age` is a PLAUSIBLE-BUT-WRONG "today's age"
        must still render the age computed at that YEAR's own family-camp
        session start -- asserting on the stored value would re-pin the bug
        this issue fixes (kindred#2420's acceptance condition 5).

        Ava Chen, born 2010-08-01: the 2019 family session started
        2019-07-05, four weeks before her ninth birthday, so she was
        completed-8-years-11-months old that week -- nowhere near the
        `age=17.04` the fixture's `persons` row carries (a later sync's
        snapshot of her CURRENT age).
        """
        session_2019 = _rec(
            id="sess_2019",
            cm_id=3000001,
            name="Family Camp 1",
            session_type="family",
            year=2019,
            start_date="2019-07-05",
            end_date="2019-07-08",
            sort_order=1,
        )
        child = _child(cm_id=1000001, first="Ava", last="Chen", age=17.04, birthdate="2010-08-01", session=session_2019)
        repo = _journey_repo(fetch_household_family_attendees=[_rec(year=2019, status_id=2, **vars(child))])

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].children[0].age == 8.11

    @pytest.mark.asyncio
    async def test_a_historical_child_with_no_birthdate_shows_no_age_kindred_2420(self) -> None:
        """Acceptance condition 3: a child with no usable birthdate must
        show NO age for a historical year, rather than falling back to the
        stale stored value (which is exactly the bug being fixed) or
        crashing on an unparseable date.
        """
        session_2019 = _rec(
            id="sess_2019",
            cm_id=3000001,
            name="Family Camp 1",
            session_type="family",
            year=2019,
            start_date="2019-07-05",
            end_date="2019-07-08",
            sort_order=1,
        )
        child = _child(cm_id=1000001, age=17.04, birthdate="", session=session_2019)
        repo = _journey_repo(fetch_household_family_attendees=[_rec(year=2019, status_id=2, **vars(child))])

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].children[0].age is None

    @pytest.mark.asyncio
    async def test_a_historical_age_uses_the_childs_own_attended_session_not_the_years_earliest_kindred_2420(
        self,
    ) -> None:
        """A camp season runs several family-camp weekends months apart --
        the production snapshot shows 6 to 10 a year, from May through
        December (kindred#2420 follow-up: 2023 alone ran 2023-05-26 through
        2023-12-28). Picking the YEAR'S EARLIEST family session camp-wide,
        rather than the specific session THIS household's child was actually
        enrolled in, reintroduces a smaller version of the exact bug this
        issue fixes -- the age would still be wrong, just by weeks or months
        instead of a full year.

        Ava Chen, born 2010-08-01, is enrolled in the LATE (September)
        session only -- nothing enrolls her in the year's early (May)
        session. At the May session she would have been a completed
        8-years-9-months; by her actual September session she is a completed
        9-years-1-month. Asserting 9.01 (not 8.09) is what proves the age
        comes from her own attendee row's session, not a camp-wide scan.
        """
        # The year's EARLIEST family session (2019-05-24) is deliberately
        # never attached to this child anywhere in this fixture -- proving
        # it is never read is the point.
        session_late = _rec(
            id="sess_late",
            cm_id=3000003,
            name="Family Camp 4",
            session_type="family",
            year=2019,
            start_date="2019-09-19",
            end_date="2019-09-22",
            sort_order=4,
        )
        child = _child(cm_id=1000001, first="Ava", last="Chen", age=17.04, birthdate="2010-08-01", session=session_late)
        repo = _journey_repo(fetch_household_family_attendees=[_rec(year=2019, status_id=2, **vars(child))])

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].children[0].age == 9.01


def _live_hh_row(year: int, session_cm_id: int, *unit_ids: str, household_cm_id: int = 2000001) -> SimpleNamespace:
    """One live household-grain `lodging_assignments` row (the Go ingest's)."""
    return _rec(
        year=year, session_cm_id=session_cm_id, household_cm_id=household_cm_id, person_cm_id=0, units=list(unit_ids)
    )


def _live_person_row(year: int, session_cm_id: int, person_cm_id: int, *unit_ids: str) -> SimpleNamespace:
    """One live person-grain `lodging_assignments` row (the Go ingest's)."""
    return _rec(
        year=year, session_cm_id=session_cm_id, household_cm_id=0, person_cm_id=person_cm_id, units=list(unit_ids)
    )


class TestHouseholdJourneyReadsLiveRowsFrom2026:
    """kindred#2775, surface (d): the family household journey reads the
    per-weekend CampMinder-layer rows for 2026 onward -- per-weekend cabins
    only when EVERY enrolled weekend that year has a live row, otherwise
    today's one-cabin-for-the-year row (#2393), never blank."""

    FC1 = 3000001
    FC4 = 3000004

    @staticmethod
    def _session(cm_id: int, name: str, start_date: str) -> SimpleNamespace:
        return _rec(
            id=f"sess_{cm_id}",
            cm_id=cm_id,
            name=name,
            session_type="family",
            year=int(start_date[:4]),
            start_date=start_date,
            end_date="",
            sort_order=0,
        )

    def _attended(self, year: int, *cm_ids: int) -> list[SimpleNamespace]:
        names = {self.FC1: ("Family Camp 1", f"{year}-05-22"), self.FC4: ("Family Camp 4", f"{year}-09-18")}
        return [
            _rec(
                year=year,
                status_id=2,
                **vars(_child(cm_id=1000001, first="Emma", session=self._session(cm_id, *names[cm_id]))),
            )
            for cm_id in cm_ids
        ]

    UNITS: ClassVar[list[SimpleNamespace]] = [
        _unit("u1", "meadow-1", "Meadow House 1"),
        _unit("u2", "lake-1", "Lake Cabin 1"),
    ]

    @pytest.mark.asyncio
    async def test_a_2025_year_renders_exactly_as_today(self) -> None:
        repo = _journey_repo(
            fetch_household_family_attendees=self._attended(2025, self.FC1, self.FC4),
            cabins_by_year={2025: {2000001: "Meadow House 1"}},
            # Cannot exist (the ingest writes only the active season), and must
            # not be read if it did.
            fetch_household_live_assignments=[_live_hh_row(2025, self.FC1, "u2"), _live_hh_row(2025, self.FC4, "u2")],
            fetch_all_units=self.UNITS,
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        row = journey.years[0]
        assert row.cabin_name == "Meadow House 1"
        assert row.weekend_cabins == []

    @pytest.mark.asyncio
    async def test_a_2026_household_with_every_weekend_live_gets_per_weekend_cabins(self) -> None:
        repo = _journey_repo(
            fetch_household_family_attendees=self._attended(2026, self.FC1, self.FC4),
            cabins_by_year={2026: {2000001: "Meadow House 1"}},
            fetch_household_live_assignments=[_live_hh_row(2026, self.FC1, "u1"), _live_hh_row(2026, self.FC4, "u2")],
            fetch_all_units=self.UNITS,
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        row = journey.years[0]
        assert row.housing == "placed"
        assert [(c.session_cm_id, c.cabin_name) for c in row.weekend_cabins] == [
            (self.FC1, "Meadow House 1"),
            (self.FC4, "Lake Cabin 1"),
        ]
        # The year's as-typed string is provenance only for the weekend whose
        # live row it names; the other weekend's string was never typed here.
        assert [c.cabin_name_raw for c in row.weekend_cabins] == ["Meadow House 1", ""]

    @pytest.mark.asyncio
    async def test_the_same_cabin_every_weekend_is_todays_single_row(self) -> None:
        today = _journey_repo(
            fetch_household_family_attendees=self._attended(2026, self.FC1, self.FC4),
            cabins_by_year={2026: {2000001: "Meadow House 1"}},
            fetch_all_units=self.UNITS,
        )
        live = _journey_repo(
            fetch_household_family_attendees=self._attended(2026, self.FC1, self.FC4),
            cabins_by_year={2026: {2000001: "Meadow House 1"}},
            fetch_household_live_assignments=[_live_hh_row(2026, self.FC1, "u1"), _live_hh_row(2026, self.FC4, "u1")],
            fetch_all_units=self.UNITS,
        )

        before = (await LodgingRosterService(today).build_household_journey(2000001)).years[0]
        after = (await LodgingRosterService(live).build_household_journey(2000001)).years[0]

        # Every year-level field is today's; the per-weekend list is one name.
        assert after.model_dump(exclude={"weekend_cabins"}) == before.model_dump(exclude={"weekend_cabins"})
        assert {c.cabin_name for c in after.weekend_cabins} == {"Meadow House 1"}

    @pytest.mark.asyncio
    async def test_one_of_two_weekends_live_keeps_todays_one_cabin_row(self) -> None:
        repo = _journey_repo(
            fetch_household_family_attendees=self._attended(2026, self.FC1, self.FC4),
            cabins_by_year={2026: {2000001: "Meadow House 1"}},
            fetch_household_live_assignments=[_live_hh_row(2026, self.FC1, "u2")],
            fetch_all_units=self.UNITS,
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        row = journey.years[0]
        assert row.weekend_cabins == []
        assert row.cabin_name == "Meadow House 1"
        assert [s.session_cm_id for s in row.sessions] == [self.FC1, self.FC4]

    @pytest.mark.asyncio
    async def test_a_single_weekend_live_row_names_the_year(self) -> None:
        """The ingest placed the household on its one weekend; that row is the
        cabin even when the year's string has since changed or cleared."""
        repo = _journey_repo(
            fetch_household_family_attendees=self._attended(2026, self.FC4),
            cabins_by_year={2026: {}},
            fetch_household_live_assignments=[_live_hh_row(2026, self.FC4, "u2")],
            fetch_all_units=self.UNITS,
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        row = journey.years[0]
        assert row.housing == "placed"
        assert row.cabin_name == "Lake Cabin 1"
        assert row.housing_session_cm_id == self.FC4
        repo.fetch_household_live_assignments.assert_awaited_once_with(2000001)


class TestHouseholdJourneySessionGrain:
    """WHICH WEEKENDS a household attended in a year (kindred#2393).

    A journey row is a YEAR, not a session, and that is not going to change --
    `family_camp_registrations` holds ONE cabin string per household-year, so
    there is no second cabin to hang off a second weekend. What was missing is
    the weekend list itself: a household that booked two of a season's
    weekends collapsed into one row that said neither which weekends those
    were nor who went to which.

    Measured on the production snapshot: about one journey household-year in a
    hundred is multi-weekend -- the denominator being every traced
    household-year, the union of the three reads `build_household_journey`
    issues, over all years with `year > 0`. In some of those the merged member
    list overstates at least one weekend's party, because a child who did not
    attend every weekend appears as though they did. That is the half these
    per-child session ids exist to fix.

    ⚠️ THE CABIN IS PINNED TO A WEEKEND ONLY WHEN THERE IS EXACTLY ONE, which
    is deliberately the same refusal `AttributeSession` makes in the Go sync
    (`pocketbase/sync/lodging_session_attribution.go:327`). The read surface
    and the ingest must never disagree about which weekend a cabin belongs to,
    and repeating one cabin string against several weekends is the fan-out
    that manufactured most of the false multi-family occupancies in the phase-C
    shareability analysis.

    Fictional data throughout.
    """

    @staticmethod
    def _session(cm_id: int, name: str, start_date: str, pb_id: str = "") -> SimpleNamespace:
        return _rec(
            id=pb_id or f"sess_{cm_id}",
            cm_id=cm_id,
            name=name,
            session_type="family",
            year=int(start_date[:4]),
            start_date=start_date,
            end_date="",
            sort_order=0,
        )

    @pytest.mark.asyncio
    async def test_a_year_publishes_every_family_weekend_the_household_attended(self) -> None:
        fc1 = self._session(3000001, "Family Camp 1: Memorial Day Weekend", "2025-05-23")
        fc4 = self._session(3000004, "Family Camp 4", "2025-09-19")
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc1))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc4))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [(s.session_cm_id, s.name) for s in journey.years[0].sessions] == [
            (3000001, "Family Camp 1: Memorial Day Weekend"),
            (3000004, "Family Camp 4"),
        ]
        assert journey.years[0].sessions[0].start_date == "2025-05-23"

    @pytest.mark.asyncio
    async def test_a_weekend_is_published_once_however_many_children_attended_it(self) -> None:
        """Two siblings on one weekend is one weekend, not two. The attendee
        table is child-grain, so the naive read duplicates every weekend by
        the size of the family."""
        fc1 = self._session(3000001, "Family Camp 1", "2025-05-23")
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc1))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000002, first="Liam", session=fc1))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [s.session_cm_id for s in journey.years[0].sessions] == [3000001]

    @pytest.mark.asyncio
    async def test_weekends_are_ordered_by_start_date_not_by_arrival(self) -> None:
        """The list is read left to right as a season, so a later weekend
        arriving first must not print first."""
        fc1 = self._session(3000001, "Family Camp 1", "2025-05-23")
        fc4 = self._session(3000004, "Family Camp 4", "2025-09-19")
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc4))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000002, first="Liam", session=fc1))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [s.session_cm_id for s in journey.years[0].sessions] == [3000001, 3000004]

    @pytest.mark.asyncio
    async def test_a_child_carries_only_the_weekends_that_child_attended(self) -> None:
        """The 7-of-64 case. Emma goes to both weekends, Liam only to the
        first -- and today's merged member list shows both children against
        both, which is the overstatement this field exists to let the client
        undo."""
        fc1 = self._session(3000001, "Family Camp 1", "2025-05-23")
        fc4 = self._session(3000004, "Family Camp 4", "2025-09-19")
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc1))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc4))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000002, first="Liam", session=fc1))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        by_child = {c.person_cm_id: c.session_cm_ids for c in journey.years[0].children}
        assert by_child == {1000001: [3000001, 3000004], 1000002: [3000001]}

    @pytest.mark.asyncio
    async def test_a_childs_weekends_are_ordered_by_start_date_too(self) -> None:
        fc1 = self._session(3000001, "Family Camp 1", "2025-05-23")
        fc4 = self._session(3000004, "Family Camp 4", "2025-09-19")
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc4))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc1))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].children[0].session_cm_ids == [3000001, 3000004]

    @pytest.mark.asyncio
    async def test_one_weekend_and_a_cabin_pins_the_cabin_to_that_weekend(self) -> None:
        fc1 = self._session(3000001, "Family Camp 1", "2025-05-23")
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2025, status_id=2, **vars(_child(session=fc1)))],
            cabins_by_year={2025: {2000001: "Cedar Lodge - Room 2"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].housing_session_cm_id == 3000001

    @pytest.mark.asyncio
    async def test_two_weekends_refuse_to_pin_the_cabin_to_either(self) -> None:
        """`AttributeSession`'s refusal, mirrored. CampMinder's single
        per-year value cannot say which weekend it describes, and a cabin
        repeated against both weekends is a manufactured second occupancy."""
        fc1 = self._session(3000001, "Family Camp 1", "2025-05-23")
        fc4 = self._session(3000004, "Family Camp 4", "2025-09-19")
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc1))),
                _rec(year=2025, status_id=2, **vars(_child(cm_id=1000001, first="Emma", session=fc4))),
            ],
            cabins_by_year={2025: {2000001: "Cedar Lodge - Room 2"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].sessions != []
        assert journey.years[0].housing_session_cm_id is None

    @pytest.mark.asyncio
    async def test_a_year_with_no_cabin_pins_nothing_even_with_one_weekend(self) -> None:
        """There is no cabin to attribute. Publishing the weekend id anyway
        would read as "housed in FC1" on a household nobody placed."""
        fc1 = self._session(3000001, "Family Camp 1", "2025-05-23")
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2025, status_id=2, **vars(_child(session=fc1)))],
            cabins_by_year={2025: {2000009: "Cedar Lodge - Room 2"}},
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].housing == "not_placed"
        assert journey.years[0].housing_session_cm_id is None

    @pytest.mark.asyncio
    async def test_an_attendee_row_with_no_expanded_session_publishes_no_weekend(self) -> None:
        """The pre-kindred#2420 shape, and the one every older fixture here
        still uses. No weekend is knowable, so none is claimed -- and the
        client renders the row exactly as it does today."""
        repo = _journey_repo(fetch_household_family_attendees=[_rec(year=2025, status_id=2, **vars(_child()))])

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].sessions == []
        assert journey.years[0].children[0].session_cm_ids == []
        assert journey.years[0].housing_session_cm_id is None

    @pytest.mark.asyncio
    async def test_a_session_with_no_campminder_id_is_not_published_as_weekend_zero(self) -> None:
        """`cm_id` is the identity the client tabs on. A zero would collapse
        every unidentified weekend onto one tab."""
        broken = self._session(0, "Family Camp 1", "2025-05-23", pb_id="sess_broken")
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2025, status_id=2, **vars(_child(session=broken)))]
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].sessions == []
        assert journey.years[0].children[0].session_cm_ids == []

    @pytest.mark.asyncio
    async def test_each_year_keeps_its_own_weekends(self) -> None:
        """HOUSEHOLD-YEAR GRAIN. A weekend attended in 2024 must not appear
        against 2025, the same way that year's members never do."""
        fc1_2024 = self._session(3000101, "Family Camp 1", "2024-05-24")
        fc4_2025 = self._session(3000004, "Family Camp 4", "2025-09-19")
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2024, status_id=2, **vars(_child(session=fc1_2024))),
                _rec(year=2025, status_id=2, **vars(_child(session=fc4_2025))),
            ],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        by_year = {y.year: [s.session_cm_id for s in y.sessions] for y in journey.years}
        assert by_year == {2025: [3000004], 2024: [3000101]}

    @pytest.mark.asyncio
    async def test_the_current_season_roster_publishes_no_session_ids_on_a_child(self) -> None:
        """The roster is ALREADY one weekend -- every child on it attends the
        weekend being drawn, so a per-child weekend list there would restate
        the page's own title once per camper. Only the journey, which spans
        years and weekends, has a question to answer."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].children[0].session_cm_ids == []


class TestWriteInCovers:
    """Which space a write-in closes, once the tree is taken into account.

    THE UNIT A ROW NAMES IS NOT THE ONLY SPACE IT CLOSES. A write-in is a fact
    about a physical space, and a building's space contains its rooms'. The
    board draws whichever level the tree currently resolves to (`drawn_units`),
    and merging or splitting moves that level under staff's feet -- so a
    write-in recorded on a merged building went silent the moment somebody
    split it, and one recorded on a room said nothing on the building's card
    after a merge. Both left the same hole: a family could be dropped into a
    space somebody is already sleeping in.

    Resolved on READ rather than cascaded on write. Writing a row per leaf
    would duplicate a single fact across rows that then drift -- clear one room
    and the others still close the space -- and would leave orphans behind a
    re-merge. This decides which units a row covers, and nothing here writes
    one.

    ⚠️ "THERE IS STILL EXACTLY ONE ROW" USED TO STAND HERE, and it no longer
    does. It was true because `idx_lodging_write_in_unique` made it true, and
    the two-write-ins-per-shareable-unit work takes that guarantee away: a
    unit's OWN rows are a list and each one gets a cover. Every fixture in
    THIS class still builds one row per unit, because that is what the class
    is about and because it is all production can hold today --
    `TestTwoWriteInRowsOnOneUnit` is where the second row is exercised.

    Fictional data throughout.
    """

    def test_a_cover_says_which_direction_it_came_from(self) -> None:
        """The client cannot derive this. `writeInEntries` compares codes, which
        separates own from not-own but not an ANCESTOR from a DESCENDANT -- and
        the two consume a card differently (`write_in_demand`). A second
        client-side tree walk is a second thing that can disagree with this one.
        """
        house = _summary("house", is_container=True)
        room = _summary("room", parent_code="house")
        other = _summary("other", parent_code="house")
        units = [house, room, other]
        caps: dict[str, int | None] = {"house": 5, "room": 3, "other": 2}

        covers = write_in_covers(units, _written(units, "room"), caps)
        assert covers["room"][0].relation == "own"
        assert covers["house"][0].relation == "descendant"
        assert covers.get("other", []) == []

        covers = write_in_covers(units, _written(units, "house"), caps)
        assert covers["house"][0].relation == "own"
        assert covers["room"][0].relation == "ancestor"
        assert covers["other"][0].relation == "ancestor"

    def test_a_cover_carries_the_row_s_party_size(self) -> None:
        house = _summary("house", is_container=True)
        room = _summary("room", parent_code="house", party_size=2)

        covers = write_in_covers([house, room], _written([house, room], "room"), {"house": 5, "room": 3})

        assert covers["room"][0].party_size == 2
        assert covers["house"][0].party_size == 2

    def test_an_unsized_row_carries_none_not_zero(self) -> None:
        """`0` would mean "a write-in for nobody". The column's `min: 1` forbids
        it and the arithmetic reads `None` as *occupies wholesale*, which is a
        different answer entirely."""
        house = _summary("house", is_container=True)
        room = _summary("room", parent_code="house")

        covers = write_in_covers([house, room], _written([house, room], "room"), {"house": 5, "room": 3})

        assert covers["room"][0].party_size is None

    def test_a_cover_carries_the_capacity_of_the_unit_it_names(self) -> None:
        """`unit_sleeps` is the DESCENDANT's beds, not the card's. `MapUnitPopover`
        has no registry to look this up in -- its `units` prop is one cluster's
        members and says so -- which is why the server publishes it."""
        house = _summary("house", is_container=True)
        room = _summary("room", parent_code="house")

        covers = write_in_covers([house, room], _written([house, room], "room"), {"house": 5, "room": 3})

        assert covers["house"][0].unit_sleeps == 3
        assert covers["room"][0].unit_sleeps == 3

    def test_a_retired_unit_s_cover_does_not_publish_its_raw_capacity(self) -> None:
        """kindred#2540 fix-round FINDING 5. `_effective_sleeps` filters
        `is_active` only inside a CONTAINER's sum over its leaves -- a leaf
        looked up directly still returns its raw, unfiltered `sleeps`. Left
        alone, a retired room's descendant cover would consume beds its own
        container's capacity never counted (the container's own capacity
        already excludes it). The cover still names the room -- it is not
        dropped -- but its published `unit_sleeps` must not carry the raw
        figure the container never counted."""
        house = _summary("house", is_container=True)
        retired_room = _summary("house-a", parent_code="house", is_active=False)

        # capacity_by_code as the orchestrator would build it: house-a's raw
        # sleeps (6) is unfiltered because it is a direct leaf lookup, exactly
        # as `_effective_sleeps` returns it today.
        covers = write_in_covers(
            [house, retired_room],
            _written([house, retired_room], "house-a"),
            {"house": 0, "house-a": 6},
        )

        assert covers["house"][0].unit_sleeps == 0
        assert covers["house"][0].unit_code == "house-a"

    def test_a_retired_units_own_cover_still_reads_its_own_raw_capacity(self) -> None:
        """kindred#2540 validation-fix (Fix 2). FINDING 5's clamp above is
        right for a DESCENDANT (or ANCESTOR) cover -- a retired room's beds
        were never counted toward its container's summed capacity, so its
        cover must not claim any either. Applied to the unit's OWN cover it
        is WRONG: that card's capacity is still its own raw `sleeps`, with no
        container summing it away, so zeroing the claim there does not
        correct anything -- it RE-OPENS the room. A retired unit's own
        unsized write-in must still consume its own beds and close it.
        """
        retired_leaf = _summary("cedar-1", is_active=False)

        covers = write_in_covers(
            [retired_leaf],
            _written([retired_leaf], "cedar-1"),
            {"cedar-1": 6},
        )

        assert covers["cedar-1"][0].relation == "own"
        assert covers["cedar-1"][0].unit_sleeps == 6

    def test_a_room_inherits_the_write_in_of_the_building_above_it(self) -> None:
        # The SPLIT case. Staff wrote into the whole house while it was merged,
        # then split it back to rooms: the row still names the house, which now
        # has no card at all.
        house = _summary(
            "house",
            is_container=True,
            occupant_name="Liam Garcia",
            reason="Back Monday",
        )
        room = _summary("house-a", parent_code="house")

        covers = write_in_covers([house, room], _written([house, room], "house"), {})

        assert covers["house-a"][0].unit_code == "house"
        assert covers["house-a"][0].occupant_name == "Liam Garcia"
        assert covers["house-a"][0].note == "Back Monday"

    def test_a_building_surfaces_the_write_in_of_a_room_beneath_it(self) -> None:
        # The MERGE case, and the mirror of the one above: the row names a room
        # that stopped being drawn when staff merged the building over it.
        house = _summary("house", is_container=True, is_combined=True)
        written_room = _summary("house-a", parent_code="house", occupant_name="Liam Garcia")
        other_room = _summary("house-b", parent_code="house")

        covers = write_in_covers(
            [house, written_room, other_room], _written([house, written_room, other_room], "house-a"), {}
        )

        assert covers["house"][0].unit_code == "house-a"
        assert covers["house"][0].occupant_name == "Liam Garcia"

    def test_a_sibling_room_is_not_covered(self) -> None:
        # The one direction that must NOT propagate. A caretaker in room A says
        # nothing about room B, and closing B too would take a lettable room
        # off the board for no reason. It reaches B's BUILDING (above) without
        # reaching B, because each unit resolves from OWN rows only -- never
        # transitively through a cover it just computed for somebody else.
        house = _summary("house", is_container=True)
        written_room = _summary("house-a", parent_code="house", occupant_name="Liam Garcia")
        other_room = _summary("house-b", parent_code="house")

        covers = write_in_covers(
            [house, written_room, other_room], _written([house, written_room, other_room], "house-a"), {}
        )

        assert "house-b" not in covers
        assert covers["house"][0].unit_code == "house-a"

    def test_a_units_own_write_in_beats_an_inherited_one(self) -> None:
        house = _summary("house", is_container=True, occupant_name="Liam Garcia")
        room = _summary("house-a", parent_code="house", occupant_name="Ava Martinez")

        covers = write_in_covers([house, room], _written([house, room], "house", "house-a"), {})

        assert covers["house-a"][0].unit_code == "house-a"
        assert covers["house-a"][0].occupant_name == "Ava Martinez"

    def test_a_sized_own_row_does_not_discard_written_into_descendants(self) -> None:
        """kindred#2540 fix-round finding (BLOCKER 3). A SIZED own row asserts
        a headcount, not a wholesale claim on the space -- unlike an UNSIZED
        (wholesale) own row, it does not subsume separately-recorded room
        occupancy. Every written-into descendant still contributes its own
        cover, house of 8 / own party_size=2 / two rooms separately written
        into -- the container's cover list must carry all three, not just the
        own row."""
        house = _summary("house", is_container=True, party_size=2)
        room_a = _summary("house-a", parent_code="house", party_size=1, occupant_name="Liam Garcia")
        room_b = _summary("house-b", parent_code="house", occupant_name="Olivia Chen")

        covers = write_in_covers(
            [house, room_a, room_b],
            _written([house, room_a, room_b], "house", "house-a", "house-b"),
            {"house": 8, "house-a": 3, "house-b": 3},
        )

        relations = {cover.unit_code: cover.relation for cover in covers["house"]}
        assert relations == {"house": "own", "house-a": "descendant", "house-b": "descendant"}
        sizes = {cover.unit_code: cover.party_size for cover in covers["house"]}
        assert sizes == {"house": 2, "house-a": 1, "house-b": None}

    def test_a_sized_own_row_does_not_escape_an_ancestors_whole_house_let(self) -> None:
        """kindred#2540 final scan, FINDING 1 -- the ANCESTOR direction of the
        rule BLOCKER 3 fixed for descendants.

        `_nearest_ancestor` was never consulted for a unit that is itself
        written into, so a room carrying its own SIZED row dropped the
        whole-house claim above it and reported the leftover beds as open.
        Room of 3 inside a house let whole, own count of 1 -> `consumed=1`,
        `free_family_spots` -> 2, and the bar offered two beds in a room inside
        a house nobody else can enter.

        Harmless before this PR because occupancy was absolute; live the moment
        a count turns precedence into arithmetic, which is the same argument
        that made the descendant direction a blocker.
        """
        house = _summary("house", is_container=True, occupant_name="Liam Garcia")
        room = _summary("house-a", parent_code="house", party_size=1, occupant_name="Ava Martinez")

        covers = write_in_covers(
            [house, room],
            _written([house, room], "house", "house-a"),
            {"house": 10, "house-a": 3},
        )

        relations = {cover.unit_code: cover.relation for cover in covers["house-a"]}
        assert relations == {"house-a": "own", "house": "ancestor"}
        # The OWN row still leads -- the card names its own occupant first.
        assert covers["house-a"][0].unit_code == "house-a"

    def test_an_unsized_own_row_does_not_gain_an_ancestor_cover(self) -> None:
        """The UNCHANGED half of FINDING 1, and the reason the fix is gated on
        `party_size is not None` rather than applied to every own row.

        An unsized own row is ALREADY a wholesale claim on the whole card, so
        `free_family_spots` is 0 with or without the ancestor beside it -- but
        the two differ on `known`: a lone unsized own cover falls through to
        the wholesale branch and returns `known=False`, while an ancestor
        present short-circuits to `known=True`. Adding it would flip the
        drag-time marks on for every one of the production rows, buying
        nothing, so the ancestor joins a SIZED own row only.
        """
        house = _summary("house", is_container=True, occupant_name="Liam Garcia")
        room = _summary("house-a", parent_code="house", occupant_name="Ava Martinez")

        covers = write_in_covers(
            [house, room],
            _written([house, room], "house", "house-a"),
            {"house": 10, "house-a": 3},
        )

        assert len(covers["house-a"]) == 1
        assert covers["house-a"][0].relation == "own"

    def test_an_unsized_own_row_still_closes_the_whole_space(self) -> None:
        """The UNCHANGED half of the fix above. An unsized own row is a
        wholesale claim -- 'somebody is in this space' -- and stays the sole
        cover; it must not start dragging descendant rows in beside it."""
        house = _summary("house", is_container=True, occupant_name="Liam Garcia")
        room = _summary("house-a", parent_code="house", occupant_name="Olivia Chen")

        covers = write_in_covers(
            [house, room],
            _written([house, room], "house", "house-a"),
            {"house": 8, "house-a": 3},
        )

        assert len(covers["house"]) == 1
        assert covers["house"][0].relation == "own"
        assert covers["house"][0].occupant_name == "Liam Garcia"

    def test_the_nearest_ancestor_wins(self) -> None:
        block = _summary("block", is_container=True, occupant_name="Ava Martinez")
        house = _summary(
            "house",
            parent_code="block",
            is_container=True,
            occupant_name="Liam Garcia",
        )
        room = _summary("house-a", parent_code="house")

        covers = write_in_covers([block, house, room], _written([block, house, room], "block", "house"), {})

        assert covers["house-a"][0].unit_code == "house"

    def test_a_release_is_not_a_write_in(self) -> None:
        # A ROLE release is a staff cabin OPENED to families for the weekend. It
        # names no occupant and closes nothing, so it must not travel:
        # inheriting it would silently open every room beneath a released
        # building. It lives in `lodging_availability` and never appears in the
        # occupancy set at all, which is what makes that structural rather than
        # a branch somebody can forget.
        house = _summary("house", is_container=True, inventory_class="staff_default", family_available_override=True)
        room = _summary("house-a", parent_code="house")

        covers = write_in_covers([house, room], _written([house, room]), {})

        assert covers == {}

    def test_a_bare_false_override_with_no_write_in_row_covers_nothing(self) -> None:
        """The classification guard, and the reason the walk stopped reading it.

        `family_available_override is False` was the old predicate. After
        kindred#2382's split it means only "this unit is closed this weekend",
        which a ROLE row can say without naming anybody -- and a cover built
        from one would have the board print an occupant that exists in no row.
        1500000162 leaves no such row behind and no writer creates another, so
        this is bad data meeting the rule, not a state the product can reach.
        """
        house = _summary("house", is_container=True, family_available_override=False)
        room = _summary("house-a", parent_code="house")

        assert write_in_covers([house, room], _written([house, room]), {}) == {}

    def test_a_unit_with_nothing_on_its_path_is_absent(self) -> None:
        assert write_in_covers([_summary("cedar-1")], _written([_summary("cedar-1")]), {}) == {}

    def test_a_parent_cycle_does_not_hang(self) -> None:
        # The server guards against writing one (#1899), but a cycle already in
        # the data must not spin the roster build.
        a = _summary("a", parent_code="b", is_container=True)
        b = _summary("b", parent_code="a", is_container=True)

        # Nobody is written in, so every cover the walks could return is the
        # product of the cycle rather than of a row -- an empty map is the only
        # right answer, and reaching it at all means both guards fired. Without
        # them this hangs rather than failing.
        assert write_in_covers([a, b], _written([a, b]), {}) == {}

    def test_a_blank_coded_unit_never_lends_its_cover_to_another(self) -> None:
        # "" is the same key `parent_code == ""` uses for "no parent", which is
        # why `by_code` drops a blank-coded unit on the LOOKUP side. The result
        # map has to drop it too, or two blank-coded rows share one key and the
        # second reads the first's occupant off a row it does not hold.
        #
        # A blank code is a valid if unfortunate registry value, so this is bad
        # data meeting a collision, not a state the schema forbids.
        written = _summary("", occupant_name="Liam Garcia")
        other = LodgingUnitSummary(unit_id="id-other", code="", name="Other")

        assert write_in_covers([written, other], _written([written, other], ""), {}) == {}

    def test_several_written_rooms_are_all_returned_in_code_order(self) -> None:
        # A building over two written-into rooms carries BOTH, in `code` order
        # so two identical payloads never disagree about the sequence a card
        # draws them in. This used to return exactly one and drop the rest --
        # kindred#2381, the merge half of the parity bug.
        house = _summary("house", is_container=True, is_combined=True)
        room_b = _summary("house-b", parent_code="house", occupant_name="Ava Martinez")
        room_a = _summary("house-a", parent_code="house", occupant_name="Liam Garcia")
        written = _written([house, room_a, room_b], "house-a", "house-b")

        for units in ([house, room_b, room_a], [house, room_a, room_b]):
            assert [cover.unit_code for cover in write_in_covers(units, written, {})["house"]] == [
                "house-a",
                "house-b",
            ]

    def test_a_merged_building_surfaces_every_written_room_beneath_it(self) -> None:
        """The reported case: four written-into rooms under one merged card.

        A merged container draws in place of its rooms, so before kindred#2381
        the four occupants collapsed to whichever room sorted first and the
        other three were invisible -- and each clear silently re-populated the
        card with the next one, which read as a failed click.
        """
        house = _summary("house", is_container=True, is_combined=True)
        rooms = [
            _summary("house-back", parent_code="house", occupant_name="Emma Johnson"),
            _summary("house-laundry", parent_code="house", occupant_name="Liam Garcia"),
            _summary("house-loft", parent_code="house", occupant_name="Olivia Martinez"),
            _summary("house-side", parent_code="house", occupant_name="Noah Chen"),
        ]

        covers = write_in_covers([house, *rooms], _written([house, *rooms], *(room.code for room in rooms)), {})

        assert [cover.occupant_name for cover in covers["house"]] == [
            "Emma Johnson",
            "Liam Garcia",
            "Olivia Martinez",
            "Noah Chen",
        ]
        # Each room still answers for itself alone -- the collect-all runs
        # DOWNWARD from the drawn card and never sideways.
        for room in rooms:
            assert [cover.unit_code for cover in covers[room.code]] == [room.code]

    def test_the_descendant_walk_stops_at_the_nearest_written_room_on_each_branch(self) -> None:
        # A written-into room inside a written-into wing is already inside that
        # wing's space -- the wing's row speaks for it, and returning both to
        # the building would print the same space twice. "Collect all" is
        # per-branch nearest, not every descendant.
        house = _summary("house", is_container=True, is_combined=True)
        wing = _summary("house-a", parent_code="house", is_container=True, occupant_name="Emma Johnson")
        bed = _summary("house-a-1", parent_code="house-a", occupant_name="Liam Garcia")
        other_wing = _summary("house-b", parent_code="house", occupant_name="Olivia Martinez")

        covers = write_in_covers(
            [house, wing, bed, other_wing],
            _written([house, wing, bed, other_wing], "house-a", "house-a-1", "house-b"),
            {},
        )

        assert [cover.unit_code for cover in covers["house"]] == ["house-a", "house-b"]


def _clouds_rest_units() -> list[SimpleNamespace]:
    """A combined container whose four rooms are the only measured space.

    The production shape kindred#2503 was found on: the container carries no
    `sleeps` of its own (a container's own figure is a DELTA over its rooms),
    its four rooms sleep 3 + 1 + 2 + 2, and it draws as ONE card because it is
    combined. Fictional occupant names throughout; the registry codes are not
    personal information.
    """
    return [
        _unit("u-house", "gt-clouds-rest", "Clouds Rest", is_container=True, default_combined=True),
        _unit("u-back", "gt-clouds-rest-back", "Clouds Rest Back", sleeps=3, parent_unit="u-house"),
        _unit("u-laundry", "gt-clouds-rest-laundry", "Clouds Rest Laundry", sleeps=1, parent_unit="u-house"),
        _unit("u-loft", "gt-clouds-rest-loft", "Clouds Rest Loft", sleeps=2, parent_unit="u-house"),
        _unit("u-side", "gt-clouds-rest-side", "Clouds Rest Side", sleeps=2, parent_unit="u-house"),
    ]


def _caps(units: list[LodgingUnitSummary]) -> dict[str, int | None]:
    """The capacity map the orchestrators build, built the same way.

    `_effective_sleeps` over ONE `_BathroomIndex`, keyed by code and skipping
    the blank one -- a copy of the two lines in `build_roster`, because a test
    that derived capacity some other way would be testing a different map from
    the one production threads into both write-in resolvers.
    """
    index = _BathroomIndex.build(units)
    return {u.code: _effective_sleeps(u, index) for u in units if u.code}


class TestTwoWriteInRowsOnOneUnit:
    """N own write-in rows on one unit, end to end through `build_roster`.

    DARK ON ARRIVAL, and deliberately. `idx_lodging_write_in_unique`
    (session_cm_id, year, unit) and `idx_lodging_write_in_draft_unique`
    (+ scenario) both still stand, so a second row on one unit-weekend is
    schema-impossible in production today and every assertion below describes
    a shape only a fixture can build. That is the point: this is the read
    path's half of "two write-ins in one shareable cabin", landing ahead of
    the index change that makes it reachable, exactly as kindred#2382 landed
    its two empty tables ahead of the move into them.

    WHY IT IS NOT MERELY MIS-RENDERED. Before this, three chained one-row
    assumptions ate the second row rather than drawing it wrong: a
    `dict[unit_id, row]` in `_build_units` kept whichever row the fetch
    returned last, `written_in_unit_ids` reduced the rows to a `frozenset` of
    unit ids, and `write_in_covers` built exactly ONE "own" cover per unit off
    the summary's flat singular fields. A second occupant therefore vanished
    from the payload, from `write_in_demand`, and from the stats bar -- not a
    display bug but a silent loss.

    Fictional occupant names throughout; the registry codes are real registry
    data, not personal information.
    """

    @pytest.mark.asyncio
    async def test_both_occupants_of_one_cabin_reach_the_payload(self) -> None:
        """Two paper families in one shareable cabin, both drawn, in fetch order.

        The plain shape the feature exists for. `shareability: shareable`
        is an assertion that two or more households MAY occupy a unit -- 30
        leaf units carry it, several sleeping 15 or more -- so two paper
        families in one of them is not a contradiction about who is in the
        cabin. Both names are the answer.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[
                _rec(unit="u1", occupant_name="Liam Garcia", note="Paper registration", party_size=3),
                _rec(unit="u1", occupant_name="Ava Martinez", note="Arriving late", party_size=4),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        unit = roster.units[0]
        assert [cover.occupant_name for cover in unit.write_ins] == ["Liam Garcia", "Ava Martinez"]
        assert [cover.note for cover in unit.write_ins] == ["Paper registration", "Arriving late"]
        assert [cover.party_size for cover in unit.write_ins] == [3, 4]
        # BOTH rows are the unit's OWN. `relation` is what tells the card an
        # occupant is recorded here rather than inherited from the tree, and
        # two own rows are two own covers -- not one own and one anything else.
        assert [cover.relation for cover in unit.write_ins] == ["own", "own"]
        assert {cover.unit_id for cover in unit.write_ins} == {"u1"}

    @pytest.mark.asyncio
    async def test_both_occupants_pay_for_their_spots(self) -> None:
        """Seven people in a fifteen-spot cabin leave eight, not eleven.

        The arithmetic is the reason the collapse mattered. `write_in_demand`
        sums every cover, so a lost row is a party that consumes nothing: the
        bar would have offered eleven spots in a cabin holding seven people
        and the card above it would have named one of the two families.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[
                _rec(unit="u1", occupant_name="Liam Garcia", note="", party_size=3),
                _rec(unit="u1", occupant_name="Ava Martinez", note="", party_size=4),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.spots_family_available == 8
        assert roster.units[0].is_family_available is True

    @pytest.mark.asyncio
    async def test_on_an_adult_weekend_an_unsized_row_is_one_guest(self) -> None:
        """kindred#2765, owner ruling 2026-09-23. The same unsized row that
        closes a family cabin is ONE guest on an adult weekend, so the cabin
        stays a space and the stats bar keeps it in its shared-cabin
        denominator -- where the card above it reads "1 of 8"."""
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Ava Martinez", note="bunk by window", party_size=0)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert roster.units[0].is_family_available is True
        assert roster.counts.spots_family_available == 14

    @pytest.mark.asyncio
    async def test_the_summary_applies_the_adult_rule_per_weekend(self) -> None:
        """`build_summary` runs the same resolver per weekend, so the lander
        and the board must agree: the family weekend closes the cabin, the
        adult weekend in the same year does not."""
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION],
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Ava Martinez", note="", party_size=0)],
        )

        summary = await LodgingRosterService(repo).build_summary(2026)

        by_type = {entry.session.session_type: entry.counts for entry in summary.weekends}
        assert by_type["family"].units_family_available == 0
        assert by_type["adult"].units_family_available == 1
        assert by_type["adult"].spots_family_available == 14

    @pytest.mark.asyncio
    async def test_an_unsized_second_row_still_closes_the_cabin(self) -> None:
        """`party_size is None` means WHOLESALE, and one of two rows saying it is enough.

        `None` is "this write-in takes the room", never "a party of nobody"
        (`_i_or_none`). A cabin holding a measured party of three AND somebody
        who claimed the whole space has no computable remainder, so it closes
        -- the same 0 `free_family_spots` returns for any unmeasurable cover.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[
                _rec(unit="u1", occupant_name="Liam Garcia", note="", party_size=3),
                _rec(unit="u1", occupant_name="Ava Martinez", note="", party_size=0),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [cover.party_size for cover in roster.units[0].write_ins] == [3, None]
        assert roster.units[0].is_family_available is False

    @pytest.mark.asyncio
    async def test_the_summarys_flat_fields_report_the_first_own_row(self) -> None:
        """OQ-5 held OPEN, at the conservative reading, and this pins which one it is.

        `LodgingUnitSummary.occupant_name` / `.reason` / `.party_size` are
        documented as "the unit's OWN write-in row", which stops being a total
        answer the moment there are two. Deprecating them in favour of the
        `write_ins` entries with `relation == "own"` is an api-types
        regeneration plus every frontend reader, so this change keeps them and
        pins them to the FIRST own row -- which is exactly what they hold today
        when there is one, so nothing on the wire moves.

        The multi-row answer is `write_ins`, and the test above is the one that
        reads it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[
                _rec(unit="u1", occupant_name="Liam Garcia", note="Paper registration", party_size=3),
                _rec(unit="u1", occupant_name="Ava Martinez", note="Arriving late", party_size=4),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        unit = roster.units[0]
        assert unit.occupant_name == "Liam Garcia"
        assert unit.reason == "Paper registration"
        assert unit.party_size == 3

    @pytest.mark.asyncio
    async def test_two_sized_own_rows_still_do_not_subsume_a_written_into_room(self) -> None:
        """The kindred#2540 rule, generalised: SIZED own rows assert a headcount.

        A house whose own rows account for 2 + 1 people has not claimed the
        whole house, so a room separately written into still contributes its
        own cover beside them -- the same reason a single sized own row does.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u-house", "house", "House", is_container=True, default_combined=True),
                _unit("u-room", "house-a", "House A", sleeps=4, parent_unit="u-house"),
            ],
            fetch_write_ins=[
                _rec(unit="u-house", occupant_name="Liam Garcia", note="", party_size=2),
                _rec(unit="u-house", occupant_name="Ava Martinez", note="", party_size=1),
                _rec(unit="u-room", occupant_name="Olivia Chen", note="", party_size=1),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        house = next(u for u in roster.units if u.code == "house")
        assert [(c.occupant_name, c.relation) for c in house.write_ins] == [
            ("Liam Garcia", "own"),
            ("Ava Martinez", "own"),
            ("Olivia Chen", "descendant"),
        ]

    @pytest.mark.asyncio
    async def test_one_unsized_own_row_beside_a_sized_one_still_claims_the_whole_space(self) -> None:
        """⚠️ OQ-4, ANSWERED AT THE SPEC'S OWN LEAN AND STILL THE OWNER'S TO RE-RULE.

        kindred#2540 ruled "OWN BEATS DESCENDANT ONLY WHILE OWN IS UNSIZED":
        an unsized own row is a WHOLESALE claim on the space and already covers
        whatever is beneath it, where a sized one is a headcount that does not.
        That rule branches on a single `party_size` and has no defined answer
        for a unit holding one sized own row and one unsized one.

        The rule generalises the only way that keeps an unsized row meaning
        what it means: ANY unsized own row is a wholesale claim, so the unit's
        own rows subsume its descendants unless EVERY one of them is sized.
        The alternative -- a sized row beside it re-admitting the descendants
        -- would let adding a measured party to a space somebody has claimed
        whole make the space look larger.

        IDENTICAL AT ONE ROW, which is what keeps this change dark: with a
        single own row "every own row is sized" is exactly `party_size is not
        None`, the expression it replaces.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u-house", "house", "House", is_container=True, default_combined=True),
                _unit("u-room", "house-a", "House A", sleeps=4, parent_unit="u-house"),
            ],
            fetch_write_ins=[
                _rec(unit="u-house", occupant_name="Liam Garcia", note="", party_size=2),
                _rec(unit="u-house", occupant_name="Ava Martinez", note="", party_size=0),
                _rec(unit="u-room", occupant_name="Olivia Chen", note="", party_size=1),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        house = next(u for u in roster.units if u.code == "house")
        assert [(c.occupant_name, c.relation) for c in house.write_ins] == [
            ("Liam Garcia", "own"),
            ("Ava Martinez", "own"),
        ]

    @pytest.mark.asyncio
    async def test_two_rows_on_a_room_both_cover_the_building_above_them(self) -> None:
        """A DESCENDANT cover per row, not per written-into unit.

        A building's card stands in for its rooms when it is combined, so both
        occupants of one room have to appear on it. Returning one cover per
        written-into descendant is the same collapse one level up.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u-house", "house", "House", is_container=True, default_combined=True),
                _unit("u-room", "house-a", "House A", sleeps=6, parent_unit="u-house"),
            ],
            fetch_write_ins=[
                _rec(unit="u-room", occupant_name="Liam Garcia", note="", party_size=2),
                _rec(unit="u-room", occupant_name="Ava Martinez", note="", party_size=1),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        house = next(u for u in roster.units if u.code == "house")
        assert [(c.occupant_name, c.relation) for c in house.write_ins] == [
            ("Liam Garcia", "descendant"),
            ("Ava Martinez", "descendant"),
        ]

    @pytest.mark.asyncio
    async def test_two_rows_on_a_building_both_cover_the_rooms_beneath_it(self) -> None:
        """An ANCESTOR cover per row, for the same reason.

        A split building's rooms each draw a card for the rows the building
        holds. Two whole-house lets recorded on the building are two occupants
        every room has to name, or a room reports a space taken by somebody the
        card does not show.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u-house", "house", "House", is_container=True),
                _unit("u-room", "house-a", "House A", sleeps=6, parent_unit="u-house"),
            ],
            fetch_write_ins=[
                _rec(unit="u-house", occupant_name="Liam Garcia", note="", party_size=0),
                _rec(unit="u-house", occupant_name="Ava Martinez", note="", party_size=0),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        room = next(u for u in roster.units if u.code == "house-a")
        assert [(c.occupant_name, c.relation) for c in room.write_ins] == [
            ("Liam Garcia", "ancestor"),
            ("Ava Martinez", "ancestor"),
        ]

    @pytest.mark.asyncio
    async def test_a_scenarios_two_draft_rows_both_reach_the_board(self) -> None:
        """The draft twin collapses identically, and is fed from its own table.

        `idx_lodging_write_in_draft_unique` carries `scenario` as a fourth
        column, so it is a SECOND index this feature has to change -- and a
        second read path that has to carry N rows before it can.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[],
            fetch_draft_write_ins=[
                _rec(unit="u1", occupant_name="Liam Garcia", note="", party_size=3),
                _rec(unit="u1", occupant_name="Ava Martinez", note="", party_size=4),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        assert [cover.occupant_name for cover in roster.units[0].write_ins] == ["Liam Garcia", "Ava Martinez"]

    @pytest.mark.asyncio
    async def test_the_lander_counts_both_occupants_too(self) -> None:
        """`build_summary` runs its own copy of the pair, so it collapses its own way.

        The two orchestrators have already drifted once on this seam
        (kindred#2502), and the failure mode is the lander and the board
        disagreeing about how many spots a weekend has free.
        """
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_units=[_unit("u1", "ridge-d", "Ridge D", sleeps=15)],
            fetch_write_ins=[
                _rec(unit="u1", occupant_name="Liam Garcia", note="", party_size=3),
                _rec(unit="u1", occupant_name="Ava Martinez", note="", party_size=4),
            ],
        )

        summary = await LodgingRosterService(repo).build_summary(2026)

        assert summary.weekends[0].counts.spots_family_available == 8


class TestFamilyAvailabilityIsResolvedOverTheTree:
    """kindred#2503: what closes a card is having no beds left, resolved from
    the COVERS rather than from the card's own write-in row.

    `_build_units` could only ask "does THIS row have a write-in?", because the
    cover walk that finds the write-ins elsewhere in the unit tree runs after
    it. Nothing then recomputed the flag, so a combined container whose
    write-ins live on its rooms drew the write-in badge and listed every
    occupant while the bar directly above it counted the whole house as an open
    space with every bed free.

    THE OTHER HALF IS A REVERSAL. kindred#2432 made a written-into cabin take a
    family like any other, and the drop refusal came out of `dragPlacement.ts`
    with it -- so a fifteen-bed cabin with two people written in is a space with
    thirteen beds, not a closed one. Availability is `free > 0` now, and a
    recorded party size neither re-opens a unit nor closes one on its own.

    Fictional data throughout.
    """

    def test_a_fully_covered_combined_house_is_not_a_family_space(self) -> None:
        """The house built below: a combined container whose four rooms each carry a
        write-in and which carries none itself.

        The card has always drawn the write-in badge and all four occupants --
        the cover walk finds them. `_build_units` asked a narrower question
        ("does THIS row have a write-in?"), so the same house was counted as an
        open space with all eight beds free on the bar directly above that card.
        """
        house = _summary("house", is_container=True, is_combined=True, sleeps=None)
        rooms = [
            _summary("back", parent_code="house", sleeps=3),
            _summary("laundry", parent_code="house", sleeps=1),
            _summary("loft", parent_code="house", sleeps=2),
            _summary("side", parent_code="house", sleeps=2),
        ]
        units = [house, *rooms]
        caps = _caps(units)
        written = _written(units, "back", "laundry", "loft", "side")
        _resolve_write_in_covers(units, written, caps)
        free_by_unit = _resolve_family_availability(units, caps, written, is_adult=False)

        assert house.is_family_available is False
        # The map the counts read, not a second derivation of the same sum.
        assert free_by_unit[house.unit_id] == 0

    def test_a_sized_own_row_still_lets_its_rooms_close_the_house(self) -> None:
        """BLOCKER 3 (kindred#2540 fix-round). Unlike the fully-covered case
        above, this house's OWN row also carries a size, and every room is
        still separately written into. A sized own row asserts a headcount,
        not a wholesale claim on the space, so it must not subsume the rooms'
        own occupancy: the house has to close on everybody recorded, capped
        at its own capacity, not on the own row's count alone."""
        house = _summary("house", is_container=True, is_combined=True, sleeps=None, party_size=2)
        rooms = [
            _summary("back", parent_code="house", sleeps=3),
            _summary("laundry", parent_code="house", sleeps=1),
            _summary("loft", parent_code="house", sleeps=2),
            _summary("side", parent_code="house", sleeps=2),
        ]
        units = [house, *rooms]
        caps = _caps(units)
        written = _written(units, "house", "back", "laundry", "loft", "side")
        _resolve_write_in_covers(units, written, caps)
        free_by_unit = _resolve_family_availability(units, caps, written, is_adult=False)

        assert house.is_family_available is False
        assert free_by_unit[house.unit_id] == 0

    def test_a_retired_room_s_write_in_does_not_close_the_active_house(self) -> None:
        """kindred#2540 fix-round FINDING 5, end to end. Active r1(3) + r2(3),
        retired r3(6) written into with no size. The house's own capacity
        (`_effective_sleeps`) already excludes r3 because it filters
        `is_active` when summing a container's leaves -- so r3's descendant
        cover must not consume any beds either, or the house closes on a room
        that was never counted as its inventory to begin with."""
        house = _summary("house", is_container=True, is_combined=True, sleeps=None)
        r1 = _summary("r1", parent_code="house", sleeps=3)
        r2 = _summary("r2", parent_code="house", sleeps=3)
        r3 = _summary("r3", parent_code="house", sleeps=6, is_active=False)
        units = [house, r1, r2, r3]
        caps = _caps(units)
        assert caps["house"] == 6  # r1 + r2 only -- r3 is excluded, same as production
        written = _written(units, "r3")
        _resolve_write_in_covers(units, written, caps)
        free_by_unit = _resolve_family_availability(units, caps, written, is_adult=False)

        assert house.is_family_available is True
        assert free_by_unit[house.unit_id] == 6

    def test_one_covered_room_leaves_the_rest_of_the_house_available(self) -> None:
        """Owner ruling 2026-08-20, verbatim: "if its entered at the room level,
        it definitely is not unavailable for the rest of the house." The naive
        fix ("any covered room closes the whole-house card") was proposed and
        rejected."""
        house = _summary("house", is_container=True, is_combined=True, sleeps=None)
        rooms = [
            _summary("back", parent_code="house", sleeps=3),
            _summary("loft", parent_code="house", sleeps=2),
        ]
        units = [house, *rooms]
        caps = _caps(units)
        written = _written(units, "back")
        _resolve_write_in_covers(units, written, caps)
        free_by_unit = _resolve_family_availability(units, caps, written, is_adult=False)

        assert house.is_family_available is True
        # Five beds, three of them taken wholesale by an unsized room row.
        assert free_by_unit[house.unit_id] == 2

    def test_a_write_in_on_a_container_closes_its_rooms_after_a_split(self) -> None:
        """The ancestor direction. A room inside a house somebody has taken
        whole is not separately lettable."""
        house = _summary("house", is_container=True, is_combined=False, sleeps=None, party_size=2)
        rooms = [
            _summary("front", parent_code="house", sleeps=4),
            _summary("back", parent_code="house", sleeps=3),
        ]
        units = [house, *rooms]
        caps = _caps(units)
        written = _written(units, "house")
        _resolve_write_in_covers(units, written, caps)
        _resolve_family_availability(units, caps, written, is_adult=False)

        assert [r.is_family_available for r in rooms] == [False, False]

    def test_a_sized_write_in_never_reopens_a_role_closed_unit(self) -> None:
        """A size answers "how many beds are left", never "is this family
        inventory". The cabin is closed by its ROLE row and holds a two-person
        write-in in five beds: three beds are free and the cabin is still shut.
        """
        unit = _summary("ridge-a", sleeps=5, family_available_override=False, party_size=2)
        units = [unit]
        caps = _caps(units)
        written = _written(units, "ridge-a")
        _resolve_write_in_covers(units, written, caps)
        free_by_unit = _resolve_family_availability(units, caps, written, is_adult=False)

        assert free_by_unit[unit.unit_id] == 3
        assert unit.is_family_available is False

    def test_a_blank_coded_unit_with_its_own_row_still_closes(self) -> None:
        """THE CORNER THE MOVE TO CODES OPENED, and it is the bug this task
        exists to remove, reintroduced one field over.

        `write_in_covers` deliberately drops a blank-coded unit from BOTH sides
        of its map -- "" is the key `parent_code == ""` uses for "no parent", so
        one blank-coded row would otherwise hand its occupant to every other
        blank-coded row. That guard is right and stays. But this resolver reads
        covers and capacity BY CODE, so a blank-coded unit arrives here with
        `write_ins == []` and no capacity, resolves to `free is None` -- "no
        occupancy, ask the role" -- and reports OPEN. `_build_units` used to
        read the row directly and close it.

        Not live: no production unit has a blank code and no write-in
        points at one. It is reachable because the admin UI can create one and
        the schema does not forbid it, which is the same reason this file
        already carries two other blank-code tests.

        Resolved to 0 rather than to a bare `False`, so availability stays
        derived from `free > 0` alone: 0 is `free_family_spots`' documented
        "covered, and the remainder is not computable", which is exactly what a
        cover the walk could not represent leaves behind.
        """
        unit = _summary("", sleeps=5, occupant_name="Liam Garcia")
        units = [unit]
        written = _written(units, "")
        caps = _caps(units)
        _resolve_write_in_covers(units, written, caps)
        free_by_unit = _resolve_family_availability(units, caps, written, is_adult=False)

        # The guard the walk cannot lift: no cover reached the card, and the
        # row is still there.
        assert unit.write_ins == []
        assert free_by_unit[unit.unit_id] == 0
        assert unit.is_family_available is False

    @pytest.mark.asyncio
    async def test_a_blank_coded_unit_is_not_counted_as_an_open_family_space(self) -> None:
        """The same corner through the real orchestrator, where it is a NUMBER.

        A blank-coded unit is drawn (`drawn_units` treats it as a root) and is
        planning inventory, so a wrong answer here is not cosmetic: it lands in
        `units_family_available` and puts its beds into
        `spots_family_available`.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u-blank", "", "Unnamed Cabin", sleeps=5)],
            fetch_write_ins=[_rec(unit="u-blank", occupant_name="Liam Garcia", note="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].is_family_available is False
        assert roster.counts.units_family_available == 0
        assert roster.counts.spots_family_available == 0

    @pytest.mark.asyncio
    async def test_the_roster_and_the_summary_agree_about_which_houses_are_free(self) -> None:
        """THE REGRESSION THIS SEAM EXISTS TO PREVENT. Five amenity resolvers
        ran on one orchestrator and not the other for three releases
        (kindred#2502) and nobody noticed, because no COUNT read them. This one
        does.

        Build one weekend both ways and assert the counts match field for
        field. The fixture is the failing production shape: a combined
        container written into on all four of its rooms, which `build_roster`
        resolves through the cover walk and `build_summary` would not have.
        """
        units = _clouds_rest_units()
        write_ins = [
            _rec(unit="u-back", occupant_name="Liam Garcia", note=""),
            _rec(unit="u-laundry", occupant_name="Olivia Chen", note=""),
            _rec(unit="u-loft", occupant_name="Riley Sam", note=""),
            _rec(unit="u-side", occupant_name="Samuel Johnson", note=""),
        ]
        service = LodgingRosterService(
            _repo(
                fetch_weekend_sessions=[FAMILY_SESSION],
                fetch_session=FAMILY_SESSION,
                fetch_units=units,
                fetch_write_ins=write_ins,
            )
        )

        roster = await service.build_roster(2026, 1000001)
        summary = await service.build_summary(2026)
        entry = next(w for w in summary.weekends if w.session.session_cm_id == 1000001)

        assert entry.counts == roster.counts
        # A positive control: without it, two orchestrators that both counted
        # the house as open would agree just as loudly.
        assert roster.counts.units_family_available == 0
        assert roster.counts.spots_family_available == 0


class TestSpotsFamilyAvailableCountsFreeSpots:
    """kindred#2503 Task 5: the bar's denominator moves from whole cabins to
    free spots. Task 4 made a written-into cabin with spots left AVAILABLE
    again (`free > 0`); this is the other half -- once it is available, it
    must offer only what it has left, not its whole capacity.

    Placed families are still NOT subtracted from `spots_family_available`,
    and the asymmetry is deliberate, not an oversight: the bar prints
    `spotsNeeded / spots`. A placed family is already counted in
    `spotsNeeded`, so subtracting its spots here too would count it on both
    sides. A write-in is on nobody's roster and appears in neither
    `spotsNeeded` nor (until now) the denominator, so its spots have to leave
    the denominator or the bar over-promises.
    """

    @staticmethod
    def _counts_for(units: list[LodgingUnitSummary], written_in: tuple[str, ...]) -> RosterCounts:
        """Runs the REAL pipeline -- covers, then availability, then counts --
        rather than calling `_build_counts` in isolation, so these tests
        exercise the wiring `_resolve_family_availability`'s return travels
        through, not just the sum on its own.
        """
        index = _BathroomIndex.build(units)
        caps = _caps(units)
        written = _written(units, *written_in)
        _resolve_write_in_covers(units, written, caps)
        free_by_unit = _resolve_family_availability(units, caps, written, is_adult=False)
        return LodgingRosterService(_repo())._build_counts(units, [], 0, index, free_by_unit)

    def test_spots_family_available_counts_free_spots_not_whole_cabins(self) -> None:
        """A fifteen-spot cabin with two people written into it offers thirteen.

        Placed families are still NOT subtracted, and the asymmetry is the point:
        the stats bar prints `spotsNeeded/spots`, a placed family is counted in that
        numerator, and subtracting its spots too would count it on both sides. A
        write-in is on nobody's roster and appears in neither, so its spots have to
        leave the denominator or the bar over-promises.
        """
        counts = self._counts_for(
            units=[_summary("ridge-a", sleeps=15, party_size=2)],
            written_in=("ridge-a",),
        )
        assert counts.spots_family_available == 13

    def test_an_uncovered_cabin_still_contributes_its_whole_capacity(self) -> None:
        counts = self._counts_for(units=[_summary("ridge-a", sleeps=15)], written_in=())
        assert counts.spots_family_available == 15


class TestWriteInsResolveFromTheirOwnTable:
    """Write-in OCCUPANCY is read from `lodging_write_ins`, not from availability.

    kindred#2382, PR 2 of 4. `lodging_availability.family_available` answered
    two unrelated questions through one boolean: `true` on a staff cabin is a
    staff<->family ROLE override for the weekend, `false` was an occupancy --
    somebody is in the room. The owner ruled the ROLE is NOT scenario-scoped
    while an occupancy IS, so the two facts are split apart and each scoped on
    its own terms.

    This class pins the READ half of the split at BEHAVIOURAL PARITY: the board
    looks and behaves exactly as it did, and the only thing that moved is which
    table the occupancy came out of. PR 4 then disentangled the boolean itself
    -- see TestTheWireStopsSpellingAnOccupancyAsFamilyAvailableFalse -- so
    `family_available_override` reports the ROLE row alone and
    `is_family_available` is where the two facts meet.

    Fictional data throughout.
    """

    @pytest.mark.asyncio
    async def test_a_write_in_row_names_its_occupant_and_pays_for_its_beds(self) -> None:
        """The whole read, on one unit, with availability holding nothing.

        The row that used to live in `lodging_availability` with
        `family_available = false` now lives here, and every field the card
        reads still arrives: the occupant is named, the count travels, and the
        note travels beside them under the API's `reason` name.

        THE CLOSURE ASSERTION REVERSED, and deliberately (kindred#2503).
        kindred#2432 made a written-into cabin take a family like any other and
        took the drop refusal out of `dragPlacement.ts`; a five-bed cabin with
        two people written in is a space with three beds, and the bar has been
        calling it zero ever since. The wholesale case -- a row with no count --
        still closes the unit, and `test_a_write_in_outranks_a_release_on_the_same_unit`
        below is the one that pins it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_availability=[],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="Back Monday", party_size=2)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        unit = roster.units[0]
        assert unit.occupant_name == "Liam Garcia"
        assert unit.reason == "Back Monday"
        # The unit holds no `lodging_availability` row, so it reports no ROLE
        # override -- the write-in says nothing about the staff<->family
        # question. `is_family_available` is where the two facts meet, and it
        # is the number staff read; PR 4 removed the shim that had this field
        # answering both. See TestTheWireStopsSpellingAnOccupancyAsFamilyAvailableFalse.
        assert unit.family_available_override is None
        # Five beds, two of them written in: three are left, so the cabin is
        # still a space a family can go in. See the docstring.
        assert unit.is_family_available is True
        assert unit.write_ins != []
        assert unit.write_ins[0].unit_id == "u1"
        assert unit.write_ins[0].occupant_name == "Liam Garcia"
        # The RAW-RECORD half of `_i_or_none`: the count travels off the
        # write-in row, through `_build_units`, onto both the summary's own
        # `party_size` and the cover it resolves to. `TestWriteInCovers`
        # pins the `write_in_covers()` half of this with a typed double that
        # already carries `party_size` -- this is the translation upstream of
        # that, which nothing else exercises.
        assert unit.party_size == 2
        assert unit.write_ins[0].party_size == 2

    @pytest.mark.asyncio
    async def test_a_role_rows_party_size_never_reaches_the_summary(self) -> None:
        """The mirror of the test above, and the one that catches
        `source_row` sneaking into `_build_units`' `party_size=` read.

        No writer ever puts a `party_size` on a `lodging_availability` row --
        the column lives on `lodging_write_ins` alone -- but the fixture puts
        one there anyway, because the only way to prove the read is pinned to
        `write_in_row` specifically, and not to `source_row` (which falls back
        to the ROLE row when there is no write-in), is to make the two rows
        disagree. A role row names nobody, so a count read off it would be a
        headcount for no one.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "le-shack", "Le Shack", sleeps=4, inventory_class="staff_default")],
            fetch_availability=[
                _rec(unit="u1", family_available=True, occupant_name="", note="Director away", party_size=7)
            ],
            fetch_write_ins=[],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].party_size is None

    @pytest.mark.asyncio
    async def test_a_stale_availability_occupancy_row_no_longer_writes_anybody_in(self) -> None:
        """The other side of the split, and the one a half-fix would miss.

        1500000162 moves every `family_available = false` row out, and no
        writer creates another -- `set_availability` sends an occupancy to the
        write-in table now. So a `false` row surviving in `lodging_availability`
        names nobody: it is a bare ROLE value with no occupant behind it, and
        reading it as a write-in would have the board report an occupant who
        exists in no row anywhere.

        It still CLOSES the unit, because that is what a `false` role says and
        flattening it would silently open a cabin. What it must not do is
        produce a cover.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_availability=[_rec(unit="u1", family_available=False, occupant_name="", note="")],
            fetch_write_ins=[],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.units[0].is_family_available is False
        assert roster.units[0].write_ins == []

    @pytest.mark.asyncio
    async def test_a_role_release_still_comes_from_availability(self) -> None:
        """The half that does NOT move, stated so a sweep cannot take it too.

        "we're moving staff to X for weekend Y" is an operational fact about
        the weekend, not a modelling choice, so `lodging_availability` keeps it
        and keeps its no-scenario shape -- 1500000135's original reasoning,
        which turns out to be exactly right for this half.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "le-shack", "Le Shack", sleeps=4, inventory_class="staff_default")],
            fetch_availability=[_rec(unit="u1", family_available=True, occupant_name="", note="Director away")],
            fetch_write_ins=[],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        unit = roster.units[0]
        assert unit.family_available_override is True
        assert unit.is_family_available is True
        assert unit.reason == "Director away"
        # A release names no occupant and closes nothing, so it must never
        # resolve to a cover -- inheriting one would silently open every room
        # beneath a released building.
        assert unit.write_ins == []

    @pytest.mark.asyncio
    async def test_a_write_in_outranks_a_release_on_the_same_unit(self) -> None:
        """Two rows, two tables, one unit -- and occupancy wins.

        No writer produces this pair (`set_availability` clears the other fact
        on every write), but two staff racing on one cabin can, and the answer
        has to be the safe one: somebody is in the room, so the room is closed.
        Reading the release instead would open a cabin with an occupant in it.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "le-shack", "Le Shack", sleeps=4, inventory_class="staff_default")],
            fetch_availability=[_rec(unit="u1", family_available=True, occupant_name="", note="Director away")],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Ava Martinez", note="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        unit = roster.units[0]
        # The ROLE row still reports what it says (PR 4 stopped this field
        # doubling as the occupancy); the occupancy wins the DERIVED answer,
        # which is the half that keeps the cabin closed.
        assert unit.family_available_override is True
        assert unit.is_family_available is False
        assert unit.occupant_name == "Ava Martinez"
        assert unit.write_ins != []

    @pytest.mark.asyncio
    async def test_the_roster_reads_the_write_in_table_for_this_weekend(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_write_ins.assert_awaited_once_with(2026, 1000001)

    @pytest.mark.asyncio
    async def test_the_lander_reads_the_write_in_table_once_per_weekend(self) -> None:
        """`build_summary` carries its OWN TaskGroup, which is the whole point.

        Wiring `build_roster` and leaving the lander is the obvious half-fix --
        the two methods hold parallel blocks that must be edited separately --
        and it would put a cabin's write-in on the board while the weekend card
        linking to it still counted the cabin as open.

        THE ARGUMENTS ARE PINNED, not only the count. `build_summary` holds the
        one `year` for the whole sweep and each weekend's OWN CampMinder id, and
        a read keyed on the PocketBase id instead would still be awaited twice
        -- kindred#2042 is exactly the mistake a bare `await_count` waves
        through. `test_the_lander_counts_a_written_into_cabin_as_reserved`
        below is the other half: this pins that the table is ASKED, that one
        pins that the answer is USED.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026)

        assert repo.fetch_write_ins.await_args_list == [call(2026, 1000001), call(2026, 1000002)]
        # The LIVE table, and only it, because this sweep names no scenario --
        # the same line `test_the_mirror_reads_the_live_table_and_never_the_draft`
        # holds for the roster. Two TaskGroups, two places to get it wrong;
        # `test_the_lander_reads_each_weekends_draft_write_ins_in_a_scenario`
        # is this assertion's mirror image.
        assert repo.fetch_draft_write_ins.await_count == 0

    @pytest.mark.asyncio
    async def test_the_lander_counts_a_written_into_cabin_as_reserved(self) -> None:
        """The rows the lander fetches have to REACH `_build_units`.

        Awaiting `fetch_write_ins` and then dropping its result on the floor is
        a half-fix a call-count assertion cannot see, and it is the exact
        failure the comment at that fetch site names: a weekend card reporting
        a written-into cabin as open beside a board that draws it closed.
        Measured -- passing `[]` in place of `write_ins_task.result()` left every
        other test in this file green.

        Pinned against `build_roster`'s own counts rather than against
        literals alone, which is how the lander's contract is already stated in
        `TestBuildSummary` -- the two endpoints link to each other and must
        never disagree about one weekend. The literals are kept beside it so a
        failure says WHICH number moved rather than only that the two differ.
        """
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "ridge-b", "Ridge B", sleeps=4),
            ],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="")],
        )
        service = LodgingRosterService(repo)

        summary = await service.build_summary(2026)
        roster = await service.build_roster(2026, 1000001)

        counts = summary.weekends[0].counts
        assert counts.units_family_available == 1
        # The written-into cabin's five beds are NOT on offer; only the other unit's.
        assert counts.spots_family_available == 4
        assert counts == roster.counts

    @pytest.mark.asyncio
    async def test_the_mirror_reads_the_live_table_and_never_the_draft(self) -> None:
        """No scenario means the LIVE board, which is a scope in its own right.

        The other side of `TestAScenariosWriteInsReplaceTheLiveOnes` below: a
        request naming no scenario must not touch the draft table at all, the
        same way it reads `fetch_assignments` rather than
        `fetch_draft_assignments`. Reading both and merging is the overlay
        kindred#1974 deleted for placements and this table never had.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_write_ins.assert_awaited_once_with(2026, 1000001)
        assert repo.fetch_draft_write_ins.await_count == 0
        assert roster.units[0].write_ins != []

    @pytest.mark.asyncio
    async def test_a_written_into_cabin_is_still_counted_as_reserved(self) -> None:
        """The stats bar must not move. `units_family_available` and
        `spots_family_available` are the numbers staff read.

        They are derived from `is_family_available`, which is derived from
        `free` -- `family_available_override` has answered the staff<->family
        role alone since kindred#2382, and a write-in reaches this count
        through `free` instead. So a write-in that stopped spelling itself
        into `free` would silently return a closed cabin to the open count and
        to `spots_family_available`. This write-in carries no `party_size`, so
        it occupies wholesale (the schema's documented `None` state) rather
        than freeing any beds.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "ridge-b", "Ridge B", sleeps=4),
            ],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 2
        assert roster.counts.units_family_available == 1
        assert roster.counts.spots_family_available == 4

    @pytest.mark.asyncio
    async def test_a_write_in_on_a_building_still_reaches_the_rooms_beneath_it(self) -> None:
        """The tree walk is unchanged; only its input moved tables."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "House", is_container=True, default_combined=True),
                _unit("u2", "house-a", "House A", sleeps=4, parent_unit="u1"),
            ],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="Back Monday")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        by_code = {u.code: u for u in roster.units}
        assert by_code["house-a"].family_available_override is None
        assert by_code["house-a"].write_ins != []
        assert by_code["house-a"].write_ins[0].unit_id == "u1"
        assert by_code["house-a"].write_ins[0].occupant_name == "Liam Garcia"
        assert by_code["house-a"].write_ins[0].note == "Back Monday"

    @pytest.mark.asyncio
    async def test_a_combined_containers_cover_publishes_the_whole_house_total_not_its_own_delta(
        self,
    ) -> None:
        """`unit_sleeps` on a cover sourced from a CONTAINER is the whole-house
        total, never the container's own row -- kindred#2041's delta rule.

        The house is written into directly (an OWN cover on `house`, an
        ANCESTOR cover on each room), and its own `sleeps` is 0 -- real,
        deliberate common space nobody measured, not "unknown" (its two rooms
        supply the rest of the answer). `capacity_by_code` has to be built
        from `_effective_sleeps`, the SAME walk `_build_counts` totals
        `spots_family_available` with: reading the container's raw `sleeps`
        instead publishes 3 + 2 = 5 beds as 0 (or unmeasured), which is what
        this pins against.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "House", is_container=True, default_combined=True, sleeps=0),
                _unit("u2", "house-a", "House A", sleeps=3, parent_unit="u1"),
                _unit("u3", "house-b", "House B", sleeps=2, parent_unit="u1"),
            ],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        by_code = {u.code: u for u in roster.units}
        assert by_code["house"].write_ins[0].unit_sleeps == 5
        assert by_code["house-a"].write_ins[0].unit_sleeps == 5
        assert by_code["house-b"].write_ins[0].unit_sleeps == 5


class TestTheWireStopsSpellingAnOccupancyAsFamilyAvailableFalse:
    """kindred#2382, PR 4 of 4 -- the COMPAT SHIM comes out.

    PR 2 split the table but deliberately kept the wire conflated: a write-in
    still reported `family_available_override = False`, because
    `is_family_available` -- and through it every count on the stats bar, and
    the board's own forest open-tint -- was derived from that one field. Every
    consumer has since been re-pointed at the occupancy source (`write_ins`, and
    `writeInEntries` on the client), so the field can go back to answering the
    ONE question it is named for.

    | on the wire | what it means now |
    |---|---|
    | `family_available_override` | the staff<->family ROLE row, and nothing else |
    | `write_ins` | who is in this space -- the occupancy, resolved |
    | `is_family_available` | the DERIVED answer, which still folds both in |

    `is_family_available` is what does not move, and that is the point of the
    class: it is the number staff read, so it stays exactly what it was while
    the two facts underneath it come apart.

    Fictional data throughout.
    """

    @pytest.mark.asyncio
    async def test_a_written_into_unit_reports_no_role_override(self) -> None:
        """A write-in says nothing about the staff<->family role, so it says nothing here.

        The unit holds no `lodging_availability` row at all, and `None` is the
        honest answer for a question nobody has answered -- not `False`, which
        used to mean "somebody is in it" and now would claim a role decision
        that was never made.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_availability=[],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="Back Monday")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        unit = roster.units[0]
        assert unit.family_available_override is None
        # THE HALF THAT MUST NOT MOVE. The derived answer still folds the
        # occupancy in, so nothing staff read changes.
        assert unit.is_family_available is False
        assert unit.write_ins != []
        assert unit.occupant_name == "Liam Garcia"

    @pytest.mark.asyncio
    async def test_a_released_cabin_that_is_also_written_into_keeps_its_role_on_the_wire(self) -> None:
        """Two rows, two tables, two answers -- and the wire now carries both.

        REACHABLE WITHOUT A RACE since PR 4. `set_availability` still drops the
        fact it is not writing, but the occupancy drop is scoped to the
        caller's own grain while the role row is shared by every scope: write
        somebody in on the live board, then release the cabin from inside a
        scenario, and the live write-in is still there beside the new role row.
        Two staff racing on one cabin get to the same place.

        The conflated field could only report one of the two and reported the
        occupancy; with the axes apart, the role row is reported as what it is
        AND the derived answer still comes out closed.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "le-shack", "Le Shack", sleeps=4, inventory_class="staff_default")],
            fetch_availability=[_rec(unit="u1", family_available=True, occupant_name="", note="Director away")],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Ava Martinez", note="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        unit = roster.units[0]
        assert unit.family_available_override is True
        # Occupancy still outranks the role in the DERIVED answer, which is the
        # safe direction: reading the release instead would open a cabin with
        # somebody sleeping in it.
        assert unit.is_family_available is False
        assert unit.write_ins != []

    @pytest.mark.asyncio
    async def test_the_counts_do_not_move_when_the_shim_comes_out(self) -> None:
        """`units_family_available` and `spots_family_available` are what staff
        read.

        They are derived from `is_family_available`, which used to be derived
        from the conflated boolean. Re-pointing the derivation without keeping
        the occupancy in it would silently return a written-into cabin to the
        open count -- the exact failure the shim was kept to prevent.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "ridge-b", "Ridge B", sleeps=4),
            ],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.counts.units_total == 2
        assert roster.counts.units_family_available == 1
        assert roster.counts.spots_family_available == 4

    @pytest.mark.asyncio
    async def test_a_stale_role_false_still_closes_the_unit_and_still_reports_itself(self) -> None:
        """A bare `false` in `lodging_availability` is a ROLE value, and stays one.

        1500000162 moved every occupancy row out and no writer creates another,
        so nothing should carry one -- but a surviving row must not be
        laundered into "no override" either. It reports what it says and closes
        the unit, and it produces no cover, because it names nobody.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_availability=[_rec(unit="u1", family_available=False, occupant_name="", note="")],
            fetch_write_ins=[],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        unit = roster.units[0]
        assert unit.family_available_override is False
        assert unit.is_family_available is False
        assert unit.write_ins == []


class TestAScenariosWriteInsReplaceTheLiveOnes:
    """kindred#2382, PR 3 of 4 -- the occupancy half gains its scenario dimension.

    REPLACE, NOT OVERLAY, and that is the whole rule. A request naming a
    scenario reads `lodging_write_ins_draft` and does not read the live table
    at all, exactly as kindred#1974 made a scenario read
    `lodging_assignments_draft` instead of `lodging_assignments`. A unit with
    no draft row holds NO write-in in that scenario, whatever the live board
    says -- the live rows are not consulted, and are not even fetched.

    Two staff members can therefore model the same paper-registered family into
    two different cabins, which is the requirement the owner stated on
    2026-08-15 and the thing a single shared table could not express.

    The seed is what stops a fresh scenario losing the live board's write-ins:
    `copy_from_mirror` and `copy_scenario_to_scenario` both copy them (owner
    ruling, 2026-08-16). That is asserted in test_lodging_write_service.py; the
    reason it is not asserted by rendering the live rows through the gaps HERE
    is that doing so is precisely the fall-through this class forbids.

    Fictional data throughout.
    """

    @pytest.mark.asyncio
    async def test_a_scenario_reads_the_draft_table_and_not_the_live_one(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="")],
        )

        await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        repo.fetch_draft_write_ins.assert_awaited_once_with(2026, 1000001, "scn_1")
        assert repo.fetch_write_ins.await_count == 0

    @pytest.mark.asyncio
    async def test_a_live_write_in_does_not_fall_through_into_a_scenario(self) -> None:
        """The live board holds a write-in; the scenario holds none. The scenario is EMPTY.

        This is the assertion a merge implementation would fail, and the one an
        overlay was always going to get wrong in the safe-looking direction:
        showing the live occupancy in a scenario that never asked for it is
        exactly the shared-table behaviour kindred#2382 exists to end.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Liam Garcia", note="Back Monday")],
            fetch_draft_write_ins=[],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        unit = roster.units[0]
        assert unit.write_ins == []
        assert unit.family_available_override is None
        assert unit.is_family_available is True
        assert unit.occupant_name == ""

    @pytest.mark.asyncio
    async def test_a_scenarios_own_write_in_closes_the_unit_and_names_its_occupant(self) -> None:
        """Every field the card reads arrives from the draft row, unchanged.

        The positive control for the two assertions above: without it, a
        service that read the draft table and then dropped the rows on the
        floor would pass both.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "ridge-a", "Ridge A", sleeps=5)],
            fetch_write_ins=[],
            fetch_draft_write_ins=[_rec(unit="u1", occupant_name="Olivia Chen", note="Paper registration")],
        )

        roster = await LodgingRosterService(repo).build_roster(
            2026, 1000001, scenario="scn_1", include_private_notes=True
        )

        unit = roster.units[0]
        # No ROLE row anywhere for this unit, so no role override -- the draft
        # write-in answers the occupancy question only (PR 4).
        assert unit.family_available_override is None
        assert unit.is_family_available is False
        assert unit.occupant_name == "Olivia Chen"
        assert unit.reason == "Paper registration"
        assert unit.write_ins != []
        assert unit.write_ins[0].unit_id == "u1"

    @pytest.mark.asyncio
    async def test_two_scenarios_can_write_the_same_family_into_different_cabins(self) -> None:
        """The requirement in one test.

        Owner, 2026-08-15: "we do unfortunately need write in to be scenario
        scoped, not only session scoped, because not all write ins would be for
        staff, some are paper registrations for families coming with no kids."
        A shared table could not express this at all -- the second write would
        collide with the first on `idx_lodging_write_in_unique`.
        """
        units = [
            _unit("u1", "ridge-a", "Ridge A", sleeps=5),
            _unit("u2", "ridge-b", "Ridge B", sleeps=4),
        ]
        service_a = LodgingRosterService(
            _repo(
                fetch_session=FAMILY_SESSION,
                fetch_units=units,
                fetch_draft_write_ins=[_rec(unit="u1", occupant_name="Olivia Chen", note="")],
            )
        )
        service_b = LodgingRosterService(
            _repo(
                fetch_session=FAMILY_SESSION,
                fetch_units=units,
                fetch_draft_write_ins=[_rec(unit="u2", occupant_name="Olivia Chen", note="")],
            )
        )

        roster_a = await service_a.build_roster(2026, 1000001, scenario="scn_a")
        roster_b = await service_b.build_roster(2026, 1000001, scenario="scn_b")

        assert {u.code: u.occupant_name for u in roster_a.units} == {"ridge-a": "Olivia Chen", "ridge-b": ""}
        assert {u.code: u.occupant_name for u in roster_b.units} == {"ridge-a": "", "ridge-b": "Olivia Chen"}

    @pytest.mark.asyncio
    async def test_a_scenarios_write_in_still_covers_the_rooms_beneath_a_building(self) -> None:
        """The cover walk takes the scenario's rows, not the live ones.

        `_resolve_write_in_covers` is fed from whichever source the request
        chose, so a scenario that writes into a building closes the rooms under
        it in THAT scenario. Wiring the fetch and leaving the cover walk on the
        live list is the half-fix this catches.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "house", "House", is_container=True, default_combined=True),
                _unit("u2", "house-a", "House A", sleeps=4, parent_unit="u1"),
            ],
            fetch_write_ins=[],
            fetch_draft_write_ins=[_rec(unit="u1", occupant_name="Olivia Chen", note="Paper registration")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, scenario="scn_1")

        by_code = {u.code: u for u in roster.units}
        assert by_code["house-a"].write_ins != []
        assert by_code["house-a"].write_ins[0].unit_id == "u1"
        assert by_code["house-a"].write_ins[0].occupant_name == "Olivia Chen"

    @pytest.mark.asyncio
    async def test_the_role_override_is_still_read_from_the_live_table_in_a_scenario(self) -> None:
        """The ROLE half does NOT gain a scenario dimension, by owner ruling.

        "staff vs family_available is not scenario scoped, no, that's more of a
        known 'were moving staff to X for weekend Y'" -- so a release is read
        from `lodging_availability` with no scenario predicate whether or not
        the request names one. Scoping this half too is the mistake
        1500000135's reasoning already argued against.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "le-shack", "Le Shack", sleeps=4, inventory_class="staff_default")],
            fetch_availability=[_rec(unit="u1", family_available=True, occupant_name="", note="Director away")],
        )

        roster = await LodgingRosterService(repo).build_roster(
            2026, 1000001, scenario="scn_1", include_private_notes=True
        )

        repo.fetch_availability.assert_awaited_once_with(2026, 1000001)
        assert roster.units[0].family_available_override is True
        assert roster.units[0].reason == "Director away"

    @pytest.mark.asyncio
    async def test_the_lander_reads_each_weekends_draft_write_ins_in_a_scenario(self) -> None:
        """`build_summary` carries its OWN TaskGroup -- two places to get this wrong.

        The mirror image of the assertion in
        `test_the_lander_reads_the_write_in_table_once_per_weekend`: wiring
        `build_roster` and leaving the lander would put a scenario's write-in
        on the board while the weekend card linking to it still counted from
        the live table.

        THE ARGUMENTS ARE PINNED, not only the count: the one `year`, each
        weekend's OWN CampMinder id, and the one scenario for the sweep.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION, ADULT_SESSION])

        await LodgingRosterService(repo).build_summary(2026, scenario="scn_1")

        assert repo.fetch_draft_write_ins.await_args_list == [
            call(2026, 1000001, "scn_1"),
            call(2026, 1000002, "scn_1"),
        ]
        assert repo.fetch_write_ins.await_count == 0

    @pytest.mark.asyncio
    async def test_the_lander_counts_a_scenarios_write_in_as_reserved(self) -> None:
        """The rows the lander fetches have to REACH `_build_units`.

        Awaiting `fetch_draft_write_ins` and then dropping its result on the
        floor is a half-fix a call-count assertion cannot see -- the same trap
        `test_the_lander_counts_a_written_into_cabin_as_reserved` names for the
        live table. Pinned against `build_roster`'s own counts, because the two
        endpoints link to each other and must never disagree about one weekend.
        """
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_session=FAMILY_SESSION,
            fetch_units=[
                _unit("u1", "ridge-a", "Ridge A", sleeps=5),
                _unit("u2", "ridge-b", "Ridge B", sleeps=4),
            ],
            fetch_write_ins=[],
            fetch_draft_write_ins=[_rec(unit="u1", occupant_name="Olivia Chen", note="")],
        )
        service = LodgingRosterService(repo)

        summary = await service.build_summary(2026, scenario="scn_1")
        roster = await service.build_roster(2026, 1000001, scenario="scn_1")

        counts = summary.weekends[0].counts
        assert counts.units_family_available == 1
        # The written-into cabin's five beds are NOT on offer; only the other unit's.
        assert counts.spots_family_available == 4
        assert counts == roster.counts


def _person(pb_id: str = "p_1", first: str = "Emma", last: str = "Johnson") -> SimpleNamespace:
    """The answering person on a raw request value."""
    return _rec(id=pb_id, first_name=first, last_name=last, preferred_name="")


def _value(source_field: str, text: str, person: SimpleNamespace | None = None) -> RequestValueRow:
    return RequestValueRow(source_field=source_field, text=text, person=person or _person())


class TestRequestProvenanceBlocks:
    """kindred#2330: which FORM said it, and which CHILD said it.

    `family_camp_registrations.request_text` joins its sources with `'; '` and
    keeps no field boundary, and some non-blank 2026 values contain that
    separator themselves -- so both dimensions are destroyed there and neither
    is recoverable downstream. The blocks below are built from the raw values
    instead, and `request_text` is left exactly as it was for the roster table
    that still reads it.

    Owner ruling 2026-08-17: one block per SOURCE FIELD, every contributing
    child inside it, labels verbatim from CampMinder.
    """

    @pytest.mark.asyncio
    async def test_each_source_field_becomes_its_own_block(self) -> None:
        """About half of the rostered 2026 households with any request text carry
        it in two or more distinct source fields. That is the defect."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_registrations={"hh_1": _rec(request_text="Near the Garcia family; Cabin with a fridge")},
            fetch_request_text_values={
                "hh_1": [
                    _value("COVID-19 Bunking Requests", "Near the Garcia family"),
                    _value("Share Bunk With", "Cabin with a fridge"),
                ]
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        share = roster.parties[0].share
        assert [block.source_field for block in share.request_blocks] == [
            "COVID-19 Bunking Requests",
            "Share Bunk With",
        ]
        assert [entry.text for block in share.request_blocks for entry in block.entries] == [
            "Near the Garcia family",
            "Cabin with a fridge",
        ]
        # The joined column is untouched -- HouseholdRosterTable still reads it.
        assert share.request_text == "Near the Garcia family; Cabin with a fridge"

    @pytest.mark.asyncio
    async def test_two_children_answering_one_field_are_sub_labelled_by_child(self) -> None:
        """Many households have two or more children answering the same field,
        and most of those (household, field) groups hold DIVERGENT text --
        `Share Bunk With` almost universally, because siblings name their own
        friends. Picking a winner would drop a real request."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_request_text_values={
                "hh_1": [
                    _value("Share Bunk With", "With Olivia Chen", _person("p_1", "Emma", "Johnson")),
                    _value("Share Bunk With", "With Riley Sam", _person("p_2", "Liam", "Johnson")),
                ]
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        blocks = roster.parties[0].share.request_blocks
        assert len(blocks) == 1
        assert [(entry.contributors, entry.text) for entry in blocks[0].entries] == [
            (["Emma Johnson"], "With Olivia Chen"),
            (["Liam Johnson"], "With Riley Sam"),
        ]

    @pytest.mark.asyncio
    async def test_identical_text_from_two_children_collapses_to_one_entry_naming_both(self) -> None:
        """More than a third of the sibling groups are exact duplicates -- one parent's
        answer written onto every child's record. Rendering it twice is noise;
        dropping a contributor is a lie about who asked."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_request_text_values={
                "hh_1": [
                    _value("Shared-request", "Please house us near a bathhouse", _person("p_2", "Liam", "Johnson")),
                    _value("Shared-request", "please house us near a bathhouse", _person("p_1", "Emma", "Johnson")),
                ]
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        entries = roster.parties[0].share.request_blocks[0].entries
        assert len(entries) == 1
        assert entries[0].contributors == ["Emma Johnson", "Liam Johnson"]
        assert entries[0].text == "Please house us near a bathhouse"

    @pytest.mark.asyncio
    async def test_the_two_bunking_note_fields_are_marked_staff_authored(self) -> None:
        """Every `BunkingNotes` value ends in an inline staff signature and
        timestamp; none of the parent-authored fields' values do. The panel
        renders these in grey so an internal note never reads as a family's
        own ask.

        `include_private_notes` is passed because every written note needs
        `bunking.manage` -- see `TestPrivateNotesAreScreenReduced`.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_request_text_values={
                "hh_1": [
                    _value("Internal Bunk Notes", "Watch the cabin split here."),
                    _value("COVID-19 Bunking Requests", "We would like a quiet cabin."),
                    _value("BunkingNotes Notes", "Called the family Tuesday."),
                ]
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        blocks = roster.parties[0].share.request_blocks
        assert [(block.source_field, block.authorship) for block in blocks] == [
            ("COVID-19 Bunking Requests", "family"),
            ("BunkingNotes Notes", "staff"),
            ("Internal Bunk Notes", "staff"),
        ]

    @pytest.mark.asyncio
    async def test_a_household_with_no_request_values_carries_no_blocks(self) -> None:
        """Almost a third of rostered 2026 households. No block, no placeholder --
        kindred#2255's ruling for this same modal."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_registrations={"hh_1": _rec(request_text="")},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        assert roster.parties[0].share.request_blocks == []

    @pytest.mark.asyncio
    async def test_another_households_values_never_leak_onto_this_party(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_request_text_values={"hh_2": [_value("Shared-request", "Not this family's ask")]},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        assert roster.parties[0].share.request_blocks == []

    @pytest.mark.asyncio
    async def test_the_excluded_sixth_field_never_reaches_the_panel(self) -> None:
        """`Do Not Share Bunk With` (very few rostered households) was NOT named by
        the 2026-08-17 ruling. The repository filter already excludes it; this
        pins that a row arriving anyway is dropped rather than rendered under
        a label nobody approved."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_request_text_values={
                "hh_1": [
                    _value("Do Not Share Bunk With", "Anyone from Oak Valley Middle"),
                    _value("RetParent-Socializewithbest", "Yes, my child socializes best with..."),
                    _value("Shared-request", "A cabin on the flat, please"),
                ]
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        blocks = roster.parties[0].share.request_blocks
        assert [block.source_field for block in blocks] == ["Shared-request"]

    @pytest.mark.asyncio
    async def test_an_answering_person_with_no_name_on_file_contributes_no_label(self) -> None:
        """A blank contributor is dropped, never rendered as an empty
        sub-label or as the string "None" over a real request."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_request_text_values={
                "hh_1": [RequestValueRow(source_field="Shared-request", text="A quiet corner", person=None)]
            },
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        entry = roster.parties[0].share.request_blocks[0].entries[0]
        assert entry.contributors == []
        assert entry.text == "A quiet corner"

    @pytest.mark.asyncio
    async def test_a_csv_only_household_still_gets_its_blocks(self) -> None:
        """Some rostered 2026 households carry request text ONLY in the bunking-CSV
        lane, so `family_camp_registrations.request_text` is blank for them.

        Deriving anything from `request_text` alone was correct while that
        column WAS the text; now that blocks carry text the column never held,
        those households would render as if they had asked nothing at all
        if this surface only read the column.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_registrations={"hh_1": _rec(request_text="")},
            fetch_request_text_values={"hh_1": [_value("Share Bunk With", "With the Garcia family")]},
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_private_notes=True)

        share = roster.parties[0].share
        assert share.request_text == ""
        assert [block.source_field for block in share.request_blocks] == ["Share Bunk With"]

    @pytest.mark.asyncio
    async def test_the_lander_summary_does_not_pay_for_the_raw_request_read(self) -> None:
        """`build_summary` counts parties and renders none of them, so the
        blocks would be work no response can read -- the same reason last
        year's cabins are absent from its TaskGroup."""
        repo = _repo(
            fetch_weekend_sessions=[FAMILY_SESSION],
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
        )
        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_request_text_values.assert_not_called()


class TestPrivateNotesAreScreenReduced:
    """What families and staff wrote needs `bunking.manage` (owner ruling,
    2026-12-24), families' own words included: it replaces kindred#2398, which
    left those open. Every field, and every reader, is covered end to end in
    tests/unit/api/routers/test_lodging_private_notes.py; this is the service's
    own half.
    """

    @staticmethod
    def _repo_with_both_lanes() -> MagicMock:
        return _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_request_text_values={
                "hh_1": [
                    _value("COVID-19 Bunking Requests", "We would like a quiet cabin."),
                    _value("BunkingNotes Notes", "Called the family Tuesday."),
                    _value("Internal Bunk Notes", "Watch the cabin split here."),
                ]
            },
        )

    @pytest.mark.asyncio
    async def test_the_default_withholds_families_words_and_staffs_alike(self) -> None:
        """A caller that forgets to pass the keyword shows less than it could,
        never more than it may."""
        roster = await LodgingRosterService(self._repo_with_both_lanes()).build_roster(2026, 1000001)

        assert roster.parties[0].share.request_blocks == []

    @pytest.mark.asyncio
    async def test_a_caller_holding_bunking_manage_gets_both_lanes(self) -> None:
        roster = await LodgingRosterService(self._repo_with_both_lanes()).build_roster(
            2026, 1000001, include_private_notes=True
        )

        blocks = roster.parties[0].share.request_blocks
        assert [(block.source_field, block.authorship) for block in blocks] == [
            ("COVID-19 Bunking Requests", "family"),
            ("BunkingNotes Notes", "staff"),
            ("Internal Bunk Notes", "staff"),
        ]


def _meaning(year: int, lookup_key: str, *unit_codes: str) -> SimpleNamespace:
    """One `lodging_name_meanings` line as PocketBase hands it over: what a
    name typed in `year` means, as the units' CODES."""
    return _rec(year=year, lookup_key=lookup_key, unit_codes=list(unit_codes), building_code="")


class TestHousingRendersInTodaysLanguage:
    """kindred#2332 / kindred#2336. ONE housing-name display convention.

    Owner ruling 2026-08-18: *"the last year housing should use the same
    language via the alias year over year concept so it appears in current
    language."* Whatever staff call a unit in the admin GUI is what appears on
    every surface. The sync's list says which unit a name typed in that season
    means (kindred#2762), and never names it.

    Measured on the production snapshot: well over a third of the distinct raw
    strings resolve to a different registry name, and so do well over a third of
    the rows.
    """

    @pytest.mark.asyncio
    async def test_the_journey_renames_a_prior_year_into_the_current_registry(self) -> None:
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2022, status_id=2, **vars(_child()))],
            cabins_by_year={2022: {2000001: "Old Meadow 1"}},
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
            fetch_name_meanings=[_meaning(2022, "old meadow 1", "meadow-1")],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].cabin_name == "Meadow House 1"

    @pytest.mark.asyncio
    async def test_the_journey_keeps_the_raw_string_as_provenance(self) -> None:
        """*What staff wrote in 2022* is a real fact and stays on the wire --
        it is just not the NAME. The journey is the surface that shows it,
        because the journey is the surface whose whole job is the record.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2022, status_id=2, **vars(_child()))],
            cabins_by_year={2022: {2000001: "Old Meadow 1"}},
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
            fetch_name_meanings=[_meaning(2022, "old meadow 1", "meadow-1")],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].cabin_name_raw == "Old Meadow 1"

    @pytest.mark.asyncio
    async def test_an_unresolvable_string_renders_and_travels_unchanged(self) -> None:
        """A few of the distinct strings name a unit FAMILY and not a unit
        (kindred#2392). What staff wrote beats a blank.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2022, status_id=2, **vars(_child()))],
            cabins_by_year={2022: {2000001: "Ridge 2"}},
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].cabin_name == "Ridge 2"
        assert journey.years[0].cabin_name_raw == "Ridge 2"

    @pytest.mark.asyncio
    async def test_a_year_with_no_cabin_carries_neither_a_name_nor_a_raw_string(self) -> None:
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2019, status_id=2, **vars(_child()))],
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.years[0].cabin_name == ""
        assert journey.years[0].cabin_name_raw == ""

    @pytest.mark.asyncio
    async def test_the_journey_looks_each_year_up_in_its_own_season(self) -> None:
        """A name can mean a cabin in 2023 and nothing in 2026 (an alias that
        ran out). Looking both years up in one season's list would name the
        wrong one.
        """
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2023, status_id=2, **vars(_child())),
                _rec(year=2026, status_id=2, **vars(_child())),
            ],
            cabins_by_year={2023: {2000001: "Old Meadow 1"}, 2026: {2000001: "Old Meadow 1"}},
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
            fetch_name_meanings=[_meaning(2023, "old meadow 1", "meadow-1")],
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        by_year = {row.year: row.cabin_name for row in journey.years}
        assert by_year == {2026: "Old Meadow 1", 2023: "Meadow House 1"}

    @pytest.mark.asyncio
    async def test_only_the_years_with_a_cabin_to_name_are_looked_up(self) -> None:
        """Each season's list is one read, and attendance reaches back further than housing does."""
        repo = _journey_repo(
            fetch_household_family_attendees=[
                _rec(year=2019, status_id=2, **vars(_child())),
                _rec(year=2023, status_id=2, **vars(_child())),
            ],
            cabins_by_year={2023: {2000001: "Old Meadow 1"}},
        )

        await LodgingRosterService(repo).build_household_journey(2000001)

        assert [call.args for call in repo.fetch_name_meanings.await_args_list] == [(2023,)]

    @pytest.mark.asyncio
    async def test_the_family_card_renames_last_years_cabin_too(self) -> None:
        """`RosterParty.last_year_cabin` was NOT alias-resolved at all before
        this -- it came straight out of
        `fetch_cabin_assignments_by_household_cm_id(year - 1)`. If only the
        journey adopts the registry name, the board contradicts itself on the
        family card.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Garcia Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Liam", last="Garcia")],
            fetch_prior_household_cm_ids={2000001},
            fetch_cabin_assignments_by_household_cm_id={2000001: "Old Meadow 1"},
            # kindred#2767: enrolled in 2025, so the cabin has attendance behind it.
            fetch_family_enrolled_household_cm_ids={2000001},
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
            fetch_name_meanings=[_meaning(2025, "old meadow 1", "meadow-1")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].last_year_cabin == "Meadow House 1"

    @pytest.mark.asyncio
    async def test_last_years_cabin_is_looked_up_in_last_year_not_this_one(self) -> None:
        """The string came out of the PRIOR season, so it is looked up in the
        prior season's list. In this season's it may mean nothing, or another
        cabin.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Garcia Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Liam", last="Garcia")],
            fetch_prior_household_cm_ids={2000001},
            fetch_cabin_assignments_by_household_cm_id={2000001: "Old Meadow 1"},
            # kindred#2767: enrolled in 2025, so the cabin has attendance behind it.
            fetch_family_enrolled_household_cm_ids={2000001},
            fetch_all_units=[_unit("u1", "meadow-1", "Meadow House 1")],
            fetch_name_meanings=[_meaning(2025, "old meadow 1", "meadow-1")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].last_year_cabin == "Meadow House 1"

    @pytest.mark.asyncio
    async def test_a_multi_room_alias_collapses_to_its_container(self) -> None:
        """THE COLLAPSE RULE. Joining member names reaches 35 characters, one
        MORE than the worst raw string, on a `whitespace-nowrap` span -- so
        naive resolution makes truncation WORSE. All seven in-use multi-member
        aliases resolve to two siblings under one container.
        """
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household(title="The Garcia Family")},
            fetch_attendees_for_session=[_child(cm_id=1000002, first="Liam", last="Garcia")],
            fetch_prior_household_cm_ids={2000001},
            fetch_cabin_assignments_by_household_cm_id={2000001: "Cedar 1and2"},
            # kindred#2767: enrolled in 2025, so the cabin has attendance behind it.
            fetch_family_enrolled_household_cm_ids={2000001},
            fetch_all_units=[
                _unit("p1", "cedar", "Cedar Lodge", is_container=True),
                _unit("u1", "cedar-1", "Cedar Lodge Room 1", parent_unit="p1"),
                _unit("u2", "cedar-2", "Cedar Lodge Room 2", parent_unit="p1"),
            ],
            fetch_name_meanings=[_meaning(2025, "cedar 1and2", "cedar-1", "cedar-2")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].last_year_cabin == "Cedar Lodge"

    @pytest.mark.asyncio
    async def test_the_lander_pays_for_neither_registry_read(self) -> None:
        """`build_summary` keeps nothing but counts and no `WeekendSummaryEntry`
        carries a party, so it already skips last year's cabins. Resolving
        names there would put back the per-weekend cost kindred#1963 bought
        out -- two more year-agnostic reads on every weekend of the year.
        """
        repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION])

        await LodgingRosterService(repo).build_summary(2026)

        repo.fetch_all_units.assert_not_called()
        repo.fetch_name_meanings.assert_not_called()


def _jotform_rows(person_cm_id: int, text: str, session_cm_id: int = 1000002) -> JotformBunkingRows:
    return JotformBunkingRows(
        forms=[
            _rec(
                id="form_ww",
                session_cm_id=session_cm_id,
                field_map={"bunking_request": "21", "housing_accommodation": "22"},
            )
        ],
        submissions=[
            _rec(
                id="sub_1",
                submission_id="6600000000000000001",
                form="form_ww",
                session_cm_id=session_cm_id,
                person_cm_id=person_cm_id,
                submitted_at="2026-08-31 09:00:00",
                match_status="auto",
                jotform_status="ACTIVE",
            )
        ],
        answers=[
            _rec(submission="sub_1", question_id="21", answer_text=text, answer_json=None),
            _rec(submission="sub_1", question_id="22", answer_text="Yes", answer_json=None),
        ],
    )


class TestAdultGuestBunkingRequest:
    """kindred#2759: each adult guest's Jotform bunking request, for a
    `bunking.manage` caller only, on adult weekends only."""

    @pytest.mark.asyncio
    async def test_manage_caller_gets_request_and_no_form_states(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004), _guest(cm_id=1000005, first="Emma", last="Johnson")],
            fetch_jotform_bunking_rows=_jotform_rows(1000004, "Emma Johnson, Liam Garcia"),
            fetch_adult_need_values=[_need_value(1000004, HOUSING_ACCOMODATION, "No")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002, include_bunking_request=True)

        by_guest = {p.person_cm_id: p.bunking_request for p in roster.parties}
        olivia, emma = by_guest[1000004], by_guest[1000005]
        assert olivia is not None
        assert olivia.state == "request"
        assert olivia.current_text == "Emma Johnson, Liam Garcia"
        assert [(s.need, s.registration, s.jotform) for s in olivia.jotform_says] == [("accommodation", "No", "Yes")]
        assert emma is not None
        assert emma.state == "no_form"
        repo.fetch_jotform_bunking_rows.assert_awaited_once_with(2026)

    @pytest.mark.asyncio
    async def test_without_the_permission_nothing_is_read_or_sent(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004)],
            fetch_jotform_bunking_rows=_jotform_rows(1000004, "Emma Johnson"),
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert all(p.bunking_request is None for p in roster.parties)
        repo.fetch_jotform_bunking_rows.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_family_weekend_never_reads_jotform(self) -> None:
        repo = _repo(fetch_session=FAMILY_SESSION)

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_bunking_request=True)

        assert all(p.bunking_request is None for p in roster.parties)
        repo.fetch_jotform_bunking_rows.assert_not_called()

    @pytest.mark.asyncio
    async def test_another_weekends_filing_does_not_leak_onto_this_board(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_attendees_for_session=[_guest(cm_id=1000004)],
            fetch_jotform_bunking_rows=_jotform_rows(1000004, "Emma Johnson", session_cm_id=1000099),
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002, include_bunking_request=True)

        request = roster.parties[0].bunking_request
        assert request is not None
        assert request.state == "no_form"


def _write_in_jotform_rows(key: str, text: str, session_cm_id: int = 1000002) -> JotformBunkingRows:
    """One filing linked to a board write-in by `key` (kindred#2759 follow-up)."""
    return JotformBunkingRows(
        forms=[_rec(id="form_ww", session_cm_id=session_cm_id, field_map={"bunking_request": "21"})],
        submissions=[
            _rec(
                id="sub_w",
                submission_id="6600000000000000020",
                form="form_ww",
                session_cm_id=session_cm_id,
                person_cm_id=0,
                submitted_at="2026-08-31 09:00:00",
                match_status="write_in",
                write_in_key=key,
                jotform_status="ACTIVE",
            )
        ],
        answers=[_rec(submission="sub_w", question_id="21", answer_text=text, answer_json=None)],
    )


def _two_peoples_rows(session_cm_id: int) -> JotformBunkingRows:
    """Two people's filings linked to one write-in: one needs a room, one an outlet."""
    rows = _write_in_jotform_rows("k1", "", session_cm_id)
    rows.forms[0].field_map.update({"housing_accommodation": "22", "cpap": "29", "first_name": "4", "last_name": "5"})
    first = rows.submissions[0]
    rows.submissions.append(_rec(**{**vars(first), "id": "sub_x", "submitted_at": "2026-09-02 09:00:00"}))

    def answer(submission: str, question_id: str, text: str) -> SimpleNamespace:
        return _rec(submission=submission, question_id=question_id, answer_text=text, answer_json=None)

    rows.answers.extend([answer("sub_w", "22", "Yes"), answer("sub_x", "29", "Yes")])
    return rows._replace(
        names=[
            answer("sub_w", "4", "Naomi"),
            answer("sub_w", "5", "Trujillo"),
            answer("sub_x", "4", "Bruno"),
            answer("sub_x", "5", "Rook"),
        ]
    )


class TestWriteInBunkingRequest:
    """A board write-in linked to a Jotform filing carries that filing's
    bunking request, for a `bunking.manage` caller on an adult weekend only."""

    @pytest.mark.asyncio
    async def test_a_linked_write_in_carries_the_request(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_units=[_unit("u1", "cedar-3", "Cedar 3", sleeps=4)],
            fetch_write_ins=[
                _rec(unit="u1", occupant_name="Pat Doe", note="", party_size=0, write_in_key="k1"),
                _rec(unit="u1", occupant_name="Kitchen crew", note="", party_size=0, write_in_key=""),
            ],
            fetch_jotform_bunking_rows=_write_in_jotform_rows("k1", "Emma Johnson"),
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002, include_bunking_request=True)

        covers = {c.occupant_name: c for c in roster.units[0].write_ins}
        linked = covers["Pat Doe"].bunking_request
        assert linked is not None
        assert (linked.state, linked.current_text) == ("request", "Emma Johnson")
        assert covers["Kitchen crew"].bunking_request is None
        # The link key itself never reaches the wire.
        assert "write_in_key" not in roster.units[0].write_ins[0].model_dump()

    @pytest.mark.asyncio
    async def test_without_the_permission_no_write_in_carries_a_request(self) -> None:
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_units=[_unit("u1", "cedar-3", "Cedar 3", sleeps=4)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Pat Doe", note="", party_size=0, write_in_key="k1")],
            fetch_jotform_bunking_rows=_write_in_jotform_rows("k1", "Emma Johnson"),
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert all(c.bunking_request is None for c in roster.units[0].write_ins)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("may_read", [True, False])
    async def test_the_housing_answer_travels_with_the_request_and_only_with_it(self, may_read: bool) -> None:
        """What a write-in's side panel shows of their need: a `bunking.manage`
        caller gets the answer and every word, anyone else gets neither."""
        words = "A ground-floor room, please"
        rows = _write_in_jotform_rows("k1", "Emma Johnson")
        rows.forms[0].field_map.update({"housing_accommodation": "22", "accommodation_details": "24"})
        rows.answers.extend(
            _rec(submission="sub_w", question_id=qid, answer_text=text, answer_json=None)
            for qid, text in (("22", "Yes"), ("24", words))
        )
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_units=[_unit("u1", "cedar-3", "Cedar 3", sleeps=4)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Pat Doe", note="", party_size=0, write_in_key="k1")],
            fetch_jotform_bunking_rows=rows,
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002, include_bunking_request=may_read)

        request = roster.units[0].write_ins[0].bunking_request
        if may_read:
            assert request is not None
            assert request.accommodation is not None
            assert (request.accommodation.answer, request.accommodation.details) == ("Yes", words)
        else:
            assert request is None
            assert words not in roster.model_dump_json()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("may_read", [True, False])
    async def test_a_write_in_for_several_people_carries_each_ones_answers_by_name(self, may_read: bool) -> None:
        """Under the permission the rest of the filing has, and no other."""
        rows = _two_peoples_rows(1000002)
        repo = _repo(
            fetch_session=ADULT_SESSION,
            fetch_units=[_unit("u1", "cedar-3", "Cedar 3", sleeps=4)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Kitchen crew", note="", party_size=2, write_in_key="k1")],
            fetch_jotform_bunking_rows=rows,
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002, include_bunking_request=may_read)

        request = roster.units[0].write_ins[0].bunking_request
        if may_read:
            assert request is not None
            assert [(p.name, p.accommodation.answer, p.cpap) for p in request.people] == [
                ("Naomi Trujillo", "Yes", ""),
                ("Bruno Rook", "", "Yes"),
            ]
        else:
            assert request is None
            assert "Trujillo" not in roster.model_dump_json()

    @pytest.mark.asyncio
    async def test_a_family_weekend_write_in_never_carries_one(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_units=[_unit("u1", "cedar-3", "Cedar 3", sleeps=4)],
            fetch_write_ins=[_rec(unit="u1", occupant_name="Pat Doe", note="", party_size=0, write_in_key="k1")],
            fetch_jotform_bunking_rows=_write_in_jotform_rows("k1", "Emma Johnson", session_cm_id=1000001),
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001, include_bunking_request=True)

        assert all(c.bunking_request is None for c in roster.units[0].write_ins)
        repo.fetch_jotform_bunking_rows.assert_not_called()


def _enrollment(person: int, last: str, age: float, *, session_type: str, year: int = 2026) -> SimpleNamespace:
    """A season enrollment row as the removed season-wide family-name read returned it -- kept only so the guard
    tests below can offer the service a sibling enrolled elsewhere and show it is never read."""
    return _rec(
        household_cm_id=2000001,
        person_cm_id=person,
        last_name=last,
        age=age,
        session_type=session_type,
        status_id=2,
        year=year,
        household_pb_id="",
    )


class TestFamilyNameIsTheWeekendsChildren:
    """kindred#3007, owner ruling 2026-12-17: a household party's family name is the household's children enrolled IN
    THIS WEEKEND SESSION -- "enrolled IN THE SESSION TOGETHER, not 'enrolled ever this year in any program'". A
    sibling enrolled only in another session that season does not join it. The server sends it; the frontend
    displays it (`partyFamilyLabel`)."""

    @pytest.mark.asyncio
    async def test_a_sibling_enrolled_only_in_another_session_does_not_name_the_family(self) -> None:
        """The case that surfaced the ruling: two children at the weekend, and a third enrolled that season only in
        a separate staff-kids ("other") session. The card names the two weekend children only."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(),  # Emma Johnson, 9
                _child(cm_id=1000004, first="Samuel", last="Johnson", age=6),
            ],
            fetch_family_name_enrollments=[
                _enrollment(1000001, "Johnson", 9, session_type="family"),
                _enrollment(1000004, "Johnson", 6, session_type="family"),
                # Liam Garcia, 13: enrolled this season, but only in a staff-kids session.
                _enrollment(1000005, "Garcia", 13, session_type="other"),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        (party,) = roster.parties
        assert party.family_name == "The Johnson Family"
        repo.fetch_family_name_enrollments.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_the_weekend_children_with_two_surnames_name_both_oldest_first(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(), _child(cm_id=1000002, first="Liam", last="Garcia", age=12)],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].family_name == "The Garcia & Johnson Family"

    @pytest.mark.asyncio
    async def test_each_party_is_named_from_its_own_weekend_children(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={
                "hh_1": _household(),
                "hh_2": _household(pb_id="hh_2", cm_id=2000002, title="The Chen Family"),
            },
            fetch_attendees_for_session=[
                _child(),
                _child(cm_id=1000003, first="Olivia", last="Chen", age=11, household_pb_id="hh_2"),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        names = {p.household_cm_id: p.family_name for p in roster.parties}
        assert names == {2000001: "The Johnson Family", 2000002: "The Chen Family"}

    @pytest.mark.asyncio
    async def test_same_age_children_order_by_campminder_id(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(cm_id=1000009, first="Emma", last="Johnson", age=10),
                _child(cm_id=1000002, first="Liam", last="Garcia", age=10),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].family_name == "The Garcia & Johnson Family"

    @pytest.mark.asyncio
    async def test_no_child_surname_is_no_family_name(self) -> None:
        """Empty, so the frontend falls back to the attending adults (`partyIdentityLabel`)."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(last="")],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].family_name == ""

    @pytest.mark.asyncio
    async def test_an_adult_weekend_names_no_family(self) -> None:
        """Person grain is out of scope: an adult guest keeps their own name."""
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[_guest()])

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)

        assert [p.family_name for p in roster.parties] == [""]


class TestAHouseholdWithNoKidsAtTheWeekendIsNamedFromItsAdults:
    """kindred#3007, owner 2026-12-17: "use the kids at the weekend, and if there's none, use the adults at the
    weekend." The rule is bunking/households/family_name.py; the party's adults are the ones the card counts."""

    @pytest.mark.asyncio
    async def test_an_adult_reg_own_household_is_named_from_its_adults(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_9": _household(pb_id="hh_9", cm_id=2000009, title="Dear Friends")},
            fetch_attendees_for_session=[],
            fetch_adult_reg_attendees=[
                _adult_reg(1000050, "Grace", "Okafor", "hh_9", 2000009),
                _adult_reg(1000051, "Tomas", "Okafor", "hh_9", 2000009),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        (party,) = roster.parties
        assert party.adult_reg is True
        assert party.family_name == "The Okafor Family"
        # The mailing title is never the name, and the row identity is untouched.
        assert party.display_name == "Grace · Tomas Okafor"

    @pytest.mark.asyncio
    async def test_adults_with_two_surnames_read_a_and_b(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_9": _household(pb_id="hh_9", cm_id=2000009, title="Dear Friends")},
            fetch_attendees_for_session=[],
            fetch_adult_reg_attendees=[
                _adult_reg(1000050, "Grace", "Okafor", "hh_9", 2000009, age=70.0),
                _adult_reg(1000051, "Tomas", "Brandt", "hh_9", 2000009, age=66.0),
            ],
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].family_name == "The Okafor & Brandt Family"

    @pytest.mark.asyncio
    async def test_children_with_no_surname_fall_through_to_the_attending_adults(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(last="")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Nguyen"), _adult(2, "NA"), _adult(3, "")]},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        # The placeholder and the blank slot are not attending adults, so they name nobody.
        assert roster.parties[0].family_name == "The Nguyen Family"

    @pytest.mark.asyncio
    async def test_a_child_with_a_surname_keeps_the_adults_out(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child()],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Olivia Nguyen")]},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].family_name == "The Johnson Family"

    @pytest.mark.asyncio
    async def test_no_kids_and_no_adults_stays_unnamed(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[_child(last="")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "")]},
        )

        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert roster.parties[0].family_name == ""

    @pytest.mark.asyncio
    async def test_the_journey_names_an_adults_only_year_from_that_years_adults(self) -> None:
        """One year with kids, one adults-only year: each year on its own, then joined newest first."""
        repo = _repo(
            fetch_household_family_attendees=[_rec(year=2024, status_id=2, **vars(_child()))],
            fetch_household_adults_by_year={
                2025: [_adult(1, "Olivia Nguyen"), _adult(2, "Noah Nguyen")],
                2024: [_adult(1, "Olivia Garcia")],
            },
            # 2025 is a paper registration year: a cabin on file and no family-session row, so the year is shown
            # with its adults and no children.
            fetch_household_registration_cabins={2025: "Maple 1"},
            year_has_any_cabin=False,
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [y.year for y in journey.years] == [2025, 2024]
        assert journey.family_name == "The Nguyen & Johnson Family"


class TestJourneyFamilyNameIsTheUnionOfEachYearsWeekendChildren:
    """kindred#3007, owner ruling 2026-12-17 ("a"): for each year the journey shows, the household's children at
    that year's weekend, joined across the years, newest first. A sibling enrolled that year only in another program
    does not join it."""

    @pytest.mark.asyncio
    async def test_the_union_of_each_shown_years_weekend_children(self) -> None:
        repo = _repo(
            fetch_household_family_attendees=[
                _rec(year=2026, status_id=2, **vars(_child())),
                _rec(year=2024, status_id=2, **vars(_child(cm_id=1000002, first="Liam", last="Garcia", age=12))),
                _rec(year=2024, status_id=2, **vars(_child(last="johnson", age=7))),
            ],
            fetch_household_family_name_enrollments=[
                _enrollment(1000001, "Johnson", 9, session_type="family", year=2026),
                # A summer-only sibling in a year the journey shows: not at that year's weekend.
                _enrollment(1000003, "Chen", 14, session_type="main", year=2026),
            ],
            year_has_any_cabin=False,
        )

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [y.year for y in journey.years] == [2026, 2024]
        assert journey.family_name == "The Johnson & Garcia Family"
        repo.fetch_household_family_name_enrollments.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_first_time_household_has_no_name(self) -> None:
        repo = _repo(year_has_any_cabin=False)

        journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert journey.family_name == ""


class TestLastYearFamilyLiveCabinsByLineage:
    """Session lineages PR7: with two weekends last season, the card shows the board session's lineage weekend."""

    class _Names:
        def display_name_for_unit_ids(self, units: list[str]) -> str:
            return ", ".join(units)

    @staticmethod
    def _enrolled(session_cm_id: int, end: str) -> Any:
        return SimpleNamespace(
            year=2026,
            expand={
                "person": SimpleNamespace(household_id=700),
                "session": SimpleNamespace(cm_id=session_cm_id, end_date=f"{end} 07:00:00.000Z"),
            },
        )

    @staticmethod
    def _live(session_cm_id: int, unit: str) -> Any:
        return SimpleNamespace(year=2026, household_cm_id=700, session_cm_id=session_cm_id, units=[unit])

    @staticmethod
    def _session(year: int, cm_id: int, day: str) -> Any:
        return SimpleNamespace(
            year=year, cm_id=cm_id, name=f"Weekend {cm_id}", session_type="family", start_date=day, end_date=day
        )

    def _run(self, lineages: Any) -> dict[int, str]:
        from api.services.lodging_roster_service import _last_year_family_live_cabins

        enrolled = [self._enrolled(9100001, "2026-06-07"), self._enrolled(9100002, "2026-06-14")]
        live = [self._live(9100001, "Ridge A"), self._live(9100002, "Lake B")]
        return _last_year_family_live_cabins(
            enrolled,
            live,
            cast(Any, self._Names()),
            year=2026,
            board_session_cm_id=9100011,
            lineages=lineages,
        )

    def test_the_renumbered_board_reads_its_lineage_weekend(self) -> None:
        from bunking.session_lineage import LineageRow, SessionLineages

        sessions = [
            self._session(2026, 9100001, "2026-06-05"),
            self._session(2026, 9100002, "2026-06-12"),
            self._session(2027, 9100011, "2027-06-04"),
        ]
        rows = [LineageRow(2026, 9100001, "FC1"), LineageRow(2026, 9100002, "FC2"), LineageRow(2027, 9100011, "FC1")]
        assert self._run(SessionLineages(rows, sessions)) == {700: "Ridge A"}

    def test_without_a_resolver_the_latest_ending_weekend_wins(self) -> None:
        assert self._run(None) == {700: "Lake B"}


class TestBuildRosterReadsTheBoardsLineage:
    """Session lineages PR7, end to end through `build_roster`: the lineage reads reach the adult pick, and a failed
    read degrades to the bare-id preference with one warning instead of failing the board.

    Last season the guest was on two adult weekends: 9100008 (ends first) is this board's lineage, and 9100002 reuses
    the board's own id for ANOTHER weekend. The bare id and the latest-ending fallback both pick 9100002, so only the
    lineage reaching the pick shows 9100008's cabin."""

    BOARD = _rec(
        id="sess_lin",
        cm_id=9100002,
        name="Weekend A",
        session_type="adult",
        year=2026,
        start_date="2026-10-10",
        end_date="2026-10-12",
        sort_order=1,
    )
    LINEAGE_WEEKEND = _rec(cm_id=9100008, end_date="2025-10-12 07:00:00.000Z")
    REUSED_ID_WEEKEND = _rec(cm_id=9100002, end_date="2025-10-19 07:00:00.000Z")

    @staticmethod
    def _scope_session(year: int, cm_id: int, day: str) -> Any:
        return _rec(year=year, cm_id=cm_id, name=f"Weekend {cm_id}", session_type="adult", start_date=day, end_date=day)

    def _repo(self, **overrides: Any) -> MagicMock:
        return _repo(
            fetch_session=self.BOARD,
            fetch_attendees_for_session=[_guest()],
            fetch_adult_weekend_attendees=[
                _adult_attendance(1000004, self.LINEAGE_WEEKEND),
                _adult_attendance(1000004, self.REUSED_ID_WEEKEND),
            ],
            fetch_adult_cabin_values=[
                # Written before the lineage weekend ended -> attributed to it.
                _adult_cabin_value(1000004, "Ridge Hut", written="2025-10-05T12:00:00Z"),
                # Written between the two -> attributed to the reused-id weekend.
                _adult_cabin_value(1000004, "Lake Cabin", written="2025-10-15T12:00:00Z"),
            ],
            fetch_session_lineage_rows=[
                _rec(year=2026, session_cm_id=9100002, lineage_key="AW:1", role="member", lineage_season=0, note=""),
                _rec(year=2025, session_cm_id=9100008, lineage_key="AW:1", role="member", lineage_season=0, note=""),
                _rec(year=2025, session_cm_id=9100002, lineage_key="AW:2", role="member", lineage_season=0, note=""),
            ],
            fetch_lineage_sessions=[
                self._scope_session(2026, 9100002, "2026-10-10"),
                self._scope_session(2025, 9100008, "2025-10-10"),
                self._scope_session(2025, 9100002, "2025-10-17"),
            ],
            **overrides,
        )

    @pytest.mark.asyncio
    async def test_the_adult_card_shows_the_lineage_weekends_cabin(self) -> None:
        repo = self._repo()

        roster = await LodgingRosterService(repo).build_roster(2026, 9100002)

        assert roster.parties[0].last_year_cabin == "Ridge Hut"
        repo.fetch_session_lineage_rows.assert_awaited_once_with()
        repo.fetch_lineage_sessions.assert_awaited_once_with()

    @pytest.mark.asyncio
    async def test_a_failed_lineage_read_keeps_the_bare_id_and_warns_once(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        repo = self._repo()
        repo.fetch_session_lineage_rows = AsyncMock(side_effect=RuntimeError("missing collection: session_lineages"))

        with caplog.at_level(logging.WARNING, logger="api.services.lodging_roster_service"):
            roster = await LodgingRosterService(repo).build_roster(2026, 9100002)

        assert roster.parties[0].last_year_cabin == "Lake Cabin"
        warnings = [r.getMessage() for r in caplog.records if "session_lineages read failed" in r.getMessage()]
        assert len(warnings) == 1

    @pytest.mark.asyncio
    async def test_a_family_board_before_live_housing_reads_no_lineage(self) -> None:
        """Only the two paths that pick one of several weekends pay for the load."""
        repo = _repo(fetch_session=FAMILY_SESSION)

        await LodgingRosterService(repo).build_roster(2026, 1000001)

        repo.fetch_session_lineage_rows.assert_not_called()
        repo.fetch_lineage_sessions.assert_not_called()


# The two sides of the turn of the year on the West Coast, one minute apart. Both are January 1 in UTC.
LAST_MINUTE_OF_2026 = datetime(2027, 1, 1, 7, 59, tzinfo=UTC)
FIRST_MINUTE_OF_2027 = datetime(2027, 1, 1, 8, 0, tzinfo=UTC)


class TestPastWeekendAges:
    """Owner ruling 2026-12-26 (kindred#2819): a weekend of a past season shows how old people were on
    its first day, worked out from the birthdate. This season and later keep CampMinder's own age (kindred#2088)."""

    # FAMILY_SESSION opens 2026-09-04, ADULT_SESSION 2026-10-10. The stored ages are what CampMinder says months later.

    @staticmethod
    async def _child_ages(now: datetime, *children: SimpleNamespace, session: Any = FAMILY_SESSION) -> list[Any]:
        repo = _repo(
            fetch_session=session, fetch_households={"hh_1": _household()}, fetch_attendees_for_session=list(children)
        )
        with patch("bunking.camp_time._utcnow", return_value=now):
            roster = await LodgingRosterService(repo).build_roster(session.year, 1000001)
        return [child.age for child in roster.parties[0].children]

    @pytest.mark.asyncio
    async def test_a_child_shows_the_age_they_were_on_the_first_day(self) -> None:
        # Born 2018-11-02: 7 years 10 months that Friday, and 8 by the winter.
        child = _child(age=8.02, birthdate="2018-11-02")
        assert await self._child_ages(FIRST_MINUTE_OF_2027, child) == [7.10]

    @pytest.mark.asyncio
    async def test_the_season_turns_past_at_midnight_on_the_west_coast(self) -> None:
        child = _child(age=8.02, birthdate="2018-11-02")
        assert await self._child_ages(LAST_MINUTE_OF_2026, child) == [8.02]
        assert await self._child_ages(FIRST_MINUTE_OF_2027, child) == [7.10]

    @pytest.mark.asyncio
    async def test_a_coming_season_keeps_campminders_age(self) -> None:
        coming = _rec(**{**vars(FAMILY_SESSION), "year": 2027, "start_date": "2027-09-03", "end_date": "2027-09-06"})
        child = _child(age=8.01, birthdate="2018-11-02")
        assert await self._child_ages(LAST_MINUTE_OF_2026, child, session=coming) == [8.01]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("now", [datetime(2026, 10, 15, 19, tzinfo=UTC), LAST_MINUTE_OF_2026, FIRST_MINUTE_OF_2027])
    async def test_see_members_shows_this_season_and_a_coming_one_as_the_card_does(self, now: datetime) -> None:
        """Owner ruling 2027-01-01: today's age everywhere until a season is past. "See members" read the weekend's first
        day for every season, so a family's coming weekend said 8.10 there and 8.01 on the card beside it."""
        coming = _rec(**{**vars(FAMILY_SESSION), "year": 2027, "start_date": "2027-09-03", "end_date": "2027-09-06"})
        child = _child(age=8.01, birthdate="2018-11-02", session=coming)
        repo = _journey_repo(fetch_household_family_attendees=[_rec(year=2027, status_id=2, **vars(child))])

        with patch("bunking.camp_time._utcnow", return_value=now):
            journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [c.age for c in journey.years[0].children] == [8.01]
        assert await self._child_ages(now, child, session=coming) == [8.01]

    @pytest.mark.asyncio
    async def test_see_members_reads_a_season_on_its_first_day_once_it_is_past(self) -> None:
        child = _child(age=8.02, birthdate="2018-11-02", session=FAMILY_SESSION)
        repo = _journey_repo(fetch_household_family_attendees=[_rec(year=2026, status_id=2, **vars(child))])

        with patch("bunking.camp_time._utcnow", return_value=FIRST_MINUTE_OF_2027):
            journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert [c.age for c in journey.years[0].children] == [7.10]

    @pytest.mark.asyncio
    async def test_see_members_still_judges_under_two_on_the_first_day(self) -> None:
        # One year old on the day it is read, two by the weekend.
        coming = _rec(**{**vars(FAMILY_SESSION), "year": 2027, "start_date": "2027-09-03", "end_date": "2027-09-06"})
        children = [
            _child(cm_id=1000001, age=1.09, birthdate="2025-04-04", session=coming),
            _child(cm_id=1000002, first="Liam", age=1.02, birthdate="2025-10-04", session=coming),
        ]
        repo = _journey_repo(
            fetch_household_family_attendees=[_rec(year=2027, status_id=2, **vars(c)) for c in children]
        )

        with patch("bunking.camp_time._utcnow", return_value=FIRST_MINUTE_OF_2027):
            journey = await LodgingRosterService(repo).build_household_journey(2000001)

        assert {c.person_cm_id: c.is_under_two for c in journey.years[0].children} == {1000001: False, 1000002: True}

    @pytest.mark.asyncio
    async def test_no_birthdate_leaves_a_past_age_blank(self) -> None:
        assert await self._child_ages(FIRST_MINUTE_OF_2027, _child(age=8.02, birthdate="")) == [None]

    @pytest.mark.asyncio
    async def test_a_birthday_during_the_weekend_is_not_counted_yet(self) -> None:
        # The first turns 8 on the Saturday, the second on the day they arrive.
        on_saturday = _child(cm_id=1000001, age=8.04, birthdate="2018-09-05")
        on_arrival_day = _child(cm_id=1000002, first="Liam", age=8.04, birthdate="2018-09-04")
        assert await self._child_ages(FIRST_MINUTE_OF_2027, on_saturday) == [7.11]
        assert await self._child_ages(FIRST_MINUTE_OF_2027, on_arrival_day) == [8.0]

    @pytest.mark.asyncio
    async def test_a_guest_on_an_adult_weekend_shows_the_age_they_were(self) -> None:
        guest = _guest(age=41.03)
        guest.expand["person"].birthdate = "1985-11-20"
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[guest])

        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)
        assert roster.parties[0].adults[0].age == 41.03

        with patch("bunking.camp_time._utcnow", return_value=FIRST_MINUTE_OF_2027):
            roster = await LodgingRosterService(repo).build_roster(2026, 1000002)
        assert roster.parties[0].adults[0].age == 40.10

    @pytest.mark.asyncio
    async def test_every_adult_reg_adult_shows_the_age_they_were(self) -> None:
        """The four places an Adult Reg adult can stand: matched to a typed slot, added to their family's card, on a
        household's own card, and on a card alone."""
        adult_reg = [
            _adult_reg(1000050, "Greta", "Nakagawa", "hh_1", 2000001),
            _adult_reg(1000051, "Pablo", "Nakagawa", "hh_1", 2000001),
            _adult_reg(1000052, "Celeste", "Balogun", "hh_9", 2000009),
            _adult_reg(1000053, "Ephraim", "Balogun", "hh_9", 2000009),
            _adult_reg(1000054, "Hector", "Mirzoyan", "hh_7", 2000007),
        ]
        for row in adult_reg:
            row.expand["person"].birthdate = "1958-12-01"
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={
                "hh_1": _household(),
                "hh_7": _household(pb_id="hh_7", cm_id=2000007),
                "hh_9": _household(pb_id="hh_9", cm_id=2000009),
            },
            fetch_attendees_for_session=[_child(birthdate="2018-11-02")],
            fetch_family_camp_adults={"hh_1": [_adult(1, "Greta Nakagawa")]},
            fetch_adult_reg_attendees=adult_reg,
        )

        with patch("bunking.camp_time._utcnow", return_value=FIRST_MINUTE_OF_2027):
            roster = await LodgingRosterService(repo).build_roster(2026, 1000001)

        ages = {adult.person_cm_id: adult.age for party in roster.parties for adult in party.adults}
        assert ages == dict.fromkeys(range(1000050, 1000055), 67.09)

    @pytest.mark.asyncio
    async def test_beds_do_not_move_when_the_season_becomes_past(self) -> None:
        """The infant's bed was always judged on the first day; only the age beside the name changes."""
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_1": _household()},
            fetch_attendees_for_session=[
                _child(age=1.09, birthdate="2025-04-04"),
                _child(cm_id=1000002, first="Liam", age=8.02, birthdate="2018-11-02"),
            ],
        )
        before = await LodgingRosterService(repo).build_roster(2026, 1000001)
        with patch("bunking.camp_time._utcnow", return_value=FIRST_MINUTE_OF_2027):
            after = await LodgingRosterService(repo).build_roster(2026, 1000001)

        assert [c.age for c in after.parties[0].children] == [7.10, 1.05]
        assert after.parties[0].party_size == before.parties[0].party_size == 1
        assert after.counts == before.counts


class TestANicknameThatHoldsTheLastName:
    """Release check finding `name-twice`: the last name was added to a nickname that already ended with it."""

    @staticmethod
    async def _guest_name(first: str, last: str, preferred: str) -> str:
        guest = _guest(first=first, last=last)
        guest.expand["person"].preferred_name = preferred
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[guest])
        roster = await LodgingRosterService(repo).build_roster(2026, 1000002)
        return roster.parties[0].display_name

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("first", "last", "preferred", "shown"),
        [
            # The nickname IS the last name: shown, or staff would not know to say it (owner, 2026-12-28).
            ("Marcus", "Adeyemi", "Adeyemi", "Adeyemi Adeyemi"),
            ("Marcus", "Adeyemi", "marcus", "Marcus Adeyemi"),  # only the first name again
            ("Theodore", "Winterbourne", '"Teddy"', "Teddy Winterbourne"),  # without its quotes
            ("Fiona", "Lindqvist", "Fiona Lindqvist", "Fiona Lindqvist"),  # the whole name again
            (
                "Theodore",
                "Winterbourne",
                "Teddy winterbourne ",
                "Teddy Winterbourne",
            ),  # a real nickname, with the last name after it
            ("Pieter", "Van Der Zwaan", "Piet van der Zwaan", "Piet Van Der Zwaan"),  # a last name of several words
            ("Theodore", "Winterbourne", "Teddy", "Teddy Winterbourne"),  # an ordinary nickname is untouched
            ("Bruno", "Rook", "Brook", "Brook Rook"),  # only whole words count
        ],
    )
    async def test_the_last_name_is_written_once(self, first: str, last: str, preferred: str, shown: str) -> None:
        assert await self._guest_name(first, last, preferred) == shown

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("first", "last", "preferred", "nickname"),
        [
            ("Marcus", "Adeyemi", "Adeyemi", "Adeyemi"),
            ("Marcus", "Adeyemi", "marcus", ""),  # nothing new to put between the names
            ("Theodore", "Winterbourne", "Teddy winterbourne ", "Teddy"),
            ("Pieter", "Van Der Zwaan", "Piet van der Zwaan", "Piet"),
            ("Theodore", "Winterbourne", "Teddy", "Teddy"),
            ("Bruno", "Rook", "Brook", "Brook"),
        ],
    )
    async def test_the_side_panels_nickname_leaves_the_last_name_out(
        self, first: str, last: str, preferred: str, nickname: str
    ) -> None:
        """The panel's heading prints first name, nickname in quotes, last name."""
        guest = _guest(first=first, last=last)
        guest.expand["person"].preferred_name = preferred
        repo = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[guest])
        identity = (await LodgingRosterService(repo).build_roster(2026, 1000002)).parties[0].guest
        assert identity is not None
        assert (identity.first_name, identity.preferred_name, identity.last_name) == (first, nickname, last)

    @pytest.mark.asyncio
    async def test_a_household_card_writes_the_shared_last_name_once(self) -> None:
        repo = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_households={"hh_9": _household(pb_id="hh_9", cm_id=2000009)},
            fetch_adult_reg_attendees=[
                _adult_reg(1000050, "Imogen", "Chakraborty", "hh_9", 2000009, preferred="Imogen Chakraborty"),
                _adult_reg(1000051, "Yusuf", "Chakraborty", "hh_9", 2000009),
            ],
        )
        roster = await LodgingRosterService(repo).build_roster(2026, 1000001)
        assert roster.parties[0].display_name == "Imogen · Yusuf Chakraborty"

    @pytest.mark.asyncio
    async def test_the_name_a_nickname_stands_in_for_is_sent_too_so_a_search_still_finds_it(self) -> None:
        child = _child(1000060, "Marcus", "Adeyemi")
        child.expand["person"].preferred_name = "Adeyemi"
        family = _repo(
            fetch_session=FAMILY_SESSION,
            fetch_attendees_for_session=[child, _child(1000061, "Yusuf", "Adeyemi")],
            fetch_households={"hh_1": _household()},
            fetch_adult_reg_attendees=[_adult_reg(1000050, "Imogen", "Adeyemi", "hh_1", 2000001, preferred="Immy")],
        )
        party = (await LodgingRosterService(family).build_roster(2026, 1000001)).parties[0]
        assert {c.display_name: c.legal_name for c in party.children} == {
            "Adeyemi Adeyemi": "Marcus Adeyemi",
            "Yusuf Adeyemi": "",
        }
        assert [(a.display_name, a.legal_name) for a in party.adults] == [("Immy Adeyemi", "Imogen Adeyemi")]

        guest = _guest(first="Bruno", last="Rook")
        guest.expand["person"].preferred_name = "Rook"
        adults = _repo(fetch_session=ADULT_SESSION, fetch_attendees_for_session=[guest])
        party = (await LodgingRosterService(adults).build_roster(2026, 1000002)).parties[0]
        assert [(a.display_name, a.legal_name) for a in party.adults] == [("Rook Rook", "Bruno Rook")]
