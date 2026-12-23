"""Layer 1 of the Camperships cache: the season's SYNC-WRITTEN inputs, read whole and joined in Python.

The CampMinder sync writes these tables (the classification test pins it), so they change when a sync
finishes -- `invalidate_server_caches` clears this cache through kindred#2803's job-to-table map. The ONE other
writer is the API's session-price write (#3048, API_WRITTEN_INPUT_TABLES): it touches only the three price
fields of `camp_sessions`, and it clears every cache itself (`invalidate_server_caches(None)`), so this cache
never waits on a sync for it. A Camperships write never touches them, which is why a season rebuild after a post (layer 2,
aid_season_cache.py) reads none of them.

WHOLE-YEAR READS ON PURPOSE. This reverses fetch_enrollment_states' old rule ("never the whole season:
only the people the requests name"). Measured on the 2026-10-07 prod snapshot, one season is 2,676
persons, 3,042 attendees, 2,127 households, 2,456 equity values and 2,342 FA-mirror rows
(financial_aid_applications) -- about fifteen paged reads -- while
the by-id reads it replaces made hundreds of chunked filters through relations (person.household_id,
person.cm_id, the four-way household OR), which SQLite cannot index: 85% of the PocketBase time in the
2026-10-12 smoke test. Do not "fix" this back to by-id chunks. The FA mirror's four readers (intake's rows, the
contact names, the ledger's asks and the grants register's answers) each paged it again on every request -- eight
reads per Requests page load -- and now filter this one copy in Python.

Expands are fine; FILTERS through relations are not. `expand=person` is a primary-key lookup per page;
`filter=person.cm_id = N` is a join on every candidate row. Fine is not free, though: person_custom_values'
`expand=person,field_definition` was 4.6 s on prod, half of each fill, so that read expands nothing and its
two relations are joined here, to the persons and custom_field_defs the same fill reads.

SHARED RECORDS. Every request reads the same row objects, so nothing may write to one: a caller that needs
a changed row copies it first, and the lookups themselves are read-only (MappingProxyType over tuples).
No whole related record sits here: every expand is projected to the columns its readers use (`fields=`),
because the service reads as a superuser and a whole expanded household would carry the hidden adults list.
Households are held with HOUSEHOLD_COLUMNS only, never that list (fetch_households(adults=True) still reads
it itself), so a shared row cannot carry it to a reader that was never meant to see it.

KEPT WARM. After every clear -- a sync's, through invalidate_server_caches -- and every backstop expiry (the refresher,
started in api/main.py's lifespan), every synced season refills in the background (from Oct 15 staff work two: the
new season's requests and the old one's late sessions), and so does each one's priced season (layer 2) through the
season warmer the lifespan registers. A Camperships write clears only layer 2, and its warm
finds this layer still filled.

Single uvicorn process assumed (docker/Dockerfile.api): with workers this cache is per process.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import Awaitable, Callable, Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Final, Literal

from api.constants.collections import (
    ATTENDEES,
    CAMP_SESSIONS,
    CUSTOM_FIELD_DEFS,
    FINANCIAL_AID_APPLICATIONS,
    HOUSEHOLD_COLUMNS,
    HOUSEHOLDS,
    PERSON_CUSTOM_VALUES,
    PERSONS,
)
from api.dependencies import (
    AID_INPUTS_BACKSTOP_SECONDS,
    aid_inputs_cache,
    aid_past_seasons_cache,
    aid_season_cache,
    form_intake_cache,
)
from api.dependencies import pb as default_pb
from api.services.aid_build_reads import shared_read
from api.services.lodging_cache import cached_by_year
from api.services.pb_precise_datetime import aid_collection
from api.services.pb_read import background_reads, pb_read
from api.services.warm_settle import SettleDeadline
from api.utils.pb_filters import pb_escape
from api.utils.retired import LIVE_FILTER
from bunking.logging_config import get_logger

logger = get_logger(__name__)

# The tables below that the API also writes, outside any sync: a session's price (#3048). That write clears the
# caches itself, which is why it may share a table with the sync.
API_WRITTEN_INPUT_TABLES: Final[tuple[str, ...]] = ("camp_sessions",)

AID_SYNC_INPUT_TABLES: Final[tuple[str, ...]] = (
    PERSONS,
    HOUSEHOLDS,
    ATTENDEES,
    PERSON_CUSTOM_VALUES,
    CUSTOM_FIELD_DEFS,
    CAMP_SESSIONS,
    FINANCIAL_AID_APPLICATIONS,
)
_PAGE: Final = 1000
_HOUSEHOLD_RELATIONS: Final = ("household", "primary_childhood_household", "alternate_childhood_household")
# Every expand projected to what its readers use. `*` is every column of the row itself.
# persons: the household relations' cm_id, for the membership joins (build_inputs).
_PERSON_FIELDS: Final = ",".join(("*", *(f"expand.{r}.cm_id" for r in _HOUSEHOLD_RELATIONS)))
# attendees: the person's own household_id (fetch_enrollment_states, enrollment_state), and the session columns
# fetch_enrollments' callers read (the grants and ledger services, the March file).
_SESSION_COLUMNS: Final = ("cm_id", "name", "session_type", "start_date", "end_date", "parent_id")
_ATTENDEE_FIELDS: Final = ",".join(
    ("*", "expand.person.household_id", *(f"expand.session.{c}" for c in _SESSION_COLUMNS))
)
# person_custom_values: the answer, whose it is and which field (fetch_equity_answers), as the rows' own relation
# ids: build_inputs resolves them, so the read needs no expand.
_EQUITY_VALUE_FIELDS: Final = "id,value,person,field_definition"
# The custom-values read's order, which picks its index. `sort=id` made SQLite walk the (year, id) index -- every custom
# value of the season, about 170k rows on the 2026-10-14 snapshot -- to fill each page with the allowlisted fields:
# 0.25-0.36 s a page alone, 3-7 s under parallel reads, and over 5 s failed the request (Development, 2026-10-15). This
# order is served by idx_person_cf_vals_field (year, field_definition); id keeps offset paging total. build_inputs puts
# the rows back in id order. Leave idx_person_custom_values_year_id alone: the orphan sweep reads by it (#2266).
_EQUITY_VALUE_SORT: Final = "field_definition,id"


def fa_application_fields() -> str:
    """The FA mirror's projection: exactly the union of its four readers' columns, plus `is_applicant` (intake's
    filter, now applied in Python). The mirror also holds the family's addresses, phone numbers and emails, which no
    reader needs and which this keeps on the server; of the household, only its cm_id. Built from the readers' own
    column lists (imported here: they import this module), so a column a reader adds is fetched too."""
    from api.services.financial_aid_grants_repository import GRANT_ANSWER_FIELDS  # noqa: PLC0415 - circular
    from api.services.financial_aid_intake_repository import (  # noqa: PLC0415 - circular
        FA_CONTACT_FIELDS,
        FA_READ_FIELDS,
    )
    from api.services.financial_aid_repository import FA_REQUEST_FIELDS  # noqa: PLC0415 - circular

    readers = (FA_READ_FIELDS, "is_applicant", FA_CONTACT_FIELDS, FA_REQUEST_FIELDS, GRANT_ANSWER_FIELDS)
    return ",".join(dict.fromkeys(c for columns in readers for c in columns.split(",")))


@dataclass(frozen=True)
class EquityValue:
    """One allowlisted person_custom_values answer, its field resolved to the field's CampMinder id."""

    id: str
    field_cm_id: int
    value: Any


@dataclass(frozen=True)
class AidSyncInputs:
    """One season's inputs. Every tuple is in PocketBase-id order, the order a `sort=id` read returns."""

    year: int
    person_by_cm_id: Mapping[int, Any]
    household_by_cm_id: Mapping[int, Any]
    # Keyed on the person's own household_id column only.
    persons_by_household_id: Mapping[int, tuple[Any, ...]]
    # Go's attribution rule: own household_id, or the household / primary / alternate childhood relation.
    members_by_household: Mapping[int, tuple[Any, ...]]
    # Every status, each row with expand.person and expand.session.
    attendees_by_person_cm_id: Mapping[int, tuple[Any, ...]]
    # Only the allowlisted equity fields (EQUITY_FIELD_CM_IDS), keyed by the person the value's `person` relation
    # names among this season's persons.
    equity_values_by_person_cm_id: Mapping[int, tuple[EquityValue, ...]]
    # The FA mirror: every row of the season, applicant or not, projected to fa_application_fields().
    fa_applications: tuple[Any, ...]


def _cm(record: Any, relation: str) -> int:
    expanded = (getattr(record, "expand", None) or {}).get(relation)
    return int(getattr(expanded, "cm_id", 0) or 0)


def build_inputs(
    year: int,
    persons: list[Any],
    households: list[Any],
    attendees: list[Any],
    values: list[Any],
    fa_rows: list[Any],
    field_defs: list[Any],
) -> AidSyncInputs:
    """The Python joins. Membership is Go's attribution rule (fetch_household_persons_by_household):
    own household_id, or the household / primary / alternate childhood relation -- every one that applies.
    A custom value's `person` and `field_definition` are PocketBase ids, resolved through this season's persons and
    the allowlisted field definitions; a value whose person is not among them is left out (every equity value links
    a same-season person on the 2026-10-07 snapshot)."""
    by_own: dict[int, list[Any]] = defaultdict(list)
    members: dict[int, list[Any]] = defaultdict(list)
    for p in persons:
        own = int(getattr(p, "household_id", 0) or 0)
        if own > 0:
            by_own[own].append(p)
        # Sorted so a person lands under each household in a fixed order; each list stays in id order regardless.
        for h in sorted({own, *(_cm(p, r) for r in _HOUSEHOLD_RELATIONS)} - {0}):
            members[h].append(p)
    by_person: dict[int, list[Any]] = defaultdict(list)
    for a in attendees:
        by_person[int(getattr(a, "person_id", 0) or 0)].append(a)
    person_by_pb_id = {str(p.id): int(p.cm_id) for p in persons}
    field_cm_by_pb_id = {str(d.id): int(d.cm_id) for d in field_defs}
    equity: dict[int, list[EquityValue]] = defaultdict(list)
    # In PocketBase-id order, whatever order the read used (_EQUITY_VALUE_SORT): a reader keeps a field's last answer.
    for v in sorted(values, key=lambda v: str(v.id)):
        person = person_by_pb_id.get(str(getattr(v, "person", "") or ""))
        if person is not None:
            field = field_cm_by_pb_id.get(str(getattr(v, "field_definition", "") or ""), 0)
            equity[person].append(EquityValue(str(v.id), field, getattr(v, "value", "")))
    return AidSyncInputs(
        year=year,
        person_by_cm_id=MappingProxyType({int(p.cm_id): p for p in persons}),
        household_by_cm_id=MappingProxyType({int(h.cm_id): h for h in households}),
        persons_by_household_id=_frozen(by_own),
        members_by_household=_frozen(members),
        attendees_by_person_cm_id=_frozen(by_person),
        equity_values_by_person_cm_id=_frozen(equity),
        fa_applications=tuple(fa_rows),
    )


def _frozen(groups: dict[int, list[Any]]) -> Mapping[int, tuple[Any, ...]]:
    """A read-only view of `groups`, each group a tuple: the lookups are shared by every request."""
    return MappingProxyType({k: tuple(v) for k, v in groups.items()})


class _Loader:
    """`cached_by_year` wraps a `(self, year)` method, hence the class."""

    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def _all(self, collection: str, params: dict[str, Any]) -> list[Any]:
        rows: list[Any] = await pb_read(
            aid_collection(self.pb, collection).get_full_list, batch=_PAGE, query_params={"sort": "id", **params}
        )
        return rows

    @cached_by_year(aid_inputs_cache, tables=AID_SYNC_INPUT_TABLES)
    async def load(self, year: int) -> AidSyncInputs:
        return await self.read(year)

    async def read(self, year: int) -> AidSyncInputs:
        # The intake repository reads through this module, so its allowlist is looked up here, at fill time.
        from api.services import financial_aid_intake_repository as intake  # noqa: PLC0415 - circular

        y = int(year)
        # Privacy: with no allowlisted field the person_custom_values filter below would match every field, reading
        # and caching every custom answer of every person. Refused before anything is read.
        if not intake.EQUITY_FIELD_CM_IDS:
            raise ValueError("an empty person custom-value allowlist would read every field")
        # custom_field_defs has no year: one definition per CampMinder field.
        defs = await self._all(
            CUSTOM_FIELD_DEFS,
            {"filter": " || ".join(f"cm_id = {int(c)}" for c in intake.EQUITY_FIELD_CM_IDS), "fields": "id,cm_id"},
        )
        field_ids = " || ".join(f'field_definition = "{pb_escape(d.id)}"' for d in defs) or 'field_definition = ""'
        persons, households, attendees, values, fa_rows = await asyncio.gather(
            self._all(
                PERSONS, {"filter": f"year = {y}", "expand": ",".join(_HOUSEHOLD_RELATIONS), "fields": _PERSON_FIELDS}
            ),
            self._all(HOUSEHOLDS, {"filter": f"year = {y}", "fields": HOUSEHOLD_COLUMNS}),
            # A retired registration (NG-02 = D: CampMinder stopped returning a closed season's row) is the deleted row it
            # used to be: no cohort, eligibility or enrollment reads it.
            self._all(
                ATTENDEES,
                {"filter": f"year = {y} && {LIVE_FILTER}", "expand": "person,session", "fields": _ATTENDEE_FIELDS},
            ),
            self._all(
                PERSON_CUSTOM_VALUES,
                {"filter": f"year = {y} && ({field_ids})", "fields": _EQUITY_VALUE_FIELDS, "sort": _EQUITY_VALUE_SORT},
            ),
            self._all(
                FINANCIAL_AID_APPLICATIONS,
                {"filter": f"year = {y}", "expand": "household", "fields": fa_application_fields()},
            ),
        )
        return build_inputs(y, persons, households, attendees, values, fa_rows, defs)


# Whether this context's reads leave the cache as they found it (unstored_inputs).
_UNSTORED: ContextVar[bool] = ContextVar("aid_inputs_unstored", default=False)


@contextmanager
def unstored_inputs() -> Iterator[None]:
    """Reads inside use a season the cache already holds and store none. For Reports › Development's past columns: up to
    five seasons a report, which would otherwise evict both live seasons from the three slots to keep whole years nobody
    asks for again (its own small store keeps what they came to, aid_past_seasons_cache). Open it inside a build's read
    scope (aid_build_reads), so the build's many callers still share one read."""
    token = _UNSTORED.set(True)
    try:
        yield
    finally:
        _UNSTORED.reset(token)


def inputs_are_unstored() -> bool:
    return _UNSTORED.get()


async def _unstored(pb: Any, year: int) -> AidSyncInputs:
    kept: AidSyncInputs | None = aid_inputs_cache.get("load", year)
    if kept is not None:
        return kept

    async def read() -> list[AidSyncInputs]:
        return [await _Loader(pb).read(year)]

    inputs: AidSyncInputs = (await shared_read(("aid_sync_inputs", year), read))[0]
    return inputs


async def aid_sync_inputs(pb: Any, year: int) -> AidSyncInputs:
    """The season's sync-written inputs: cached per year, and filled once however many callers ask at once."""
    if _UNSTORED.get():
        return await _unstored(pb, int(year))
    # The cache keys on the year's text: 2026 and 2026.0 are one season. Shielded because the first caller's task runs
    # the fill: a browser disconnect cancels that request, and must not cancel the fill every other waiter shares.
    return await asyncio.shield(_Loader(pb).load(int(year)))


# The in-flight background warm, if any, held as a strong reference (the event loop holds only a weak one), and
# whether another warm was asked for while it ran -- the coalescing schedule_lodging_warm uses.
_warm_task: asyncio.Task[None] | None = None
_rerun_requested = False
# The grant placement records the next warm owes (owner ruling 2026-10-16): the seasons commits named since the last
# one, and whether a season-spanning commit asked for every register season. Gathered here so a burst of writes is
# recorded once per season.
_record_years: set[int] = set()
_record_every_season = False
# When the next warm may start: at once, unless a finished sync asked it to settle (schedule_aid_warm).
_settle = SettleDeadline()

# schedule_aid_warm's ask for a record of every register season: a season-spanning write.
EVERY_REGISTER_SEASON: Final = "every"
RecordAsk = Iterable[int] | Literal["every"]


async def _synced_years() -> list[int]:
    """Every season the sync keeps current, primary first: `_synced_years` on the sync status, which the weekend warm
    reads too (lodging_cache_warm.synced_season_years). From Oct 15 that is next year's season and this one
    (pocketbase/sync/year.go), and staff work both for months, so both are kept warm."""
    # lodging_cache_warm reaches the lodging repository, which nothing here otherwise needs at import.
    from api.services.lodging_cache_warm import synced_season_years  # noqa: PLC0415 - import cost

    return await synced_season_years(default_pb)


# Builds the live, cached season (layer 2) for a year. Registered by the lifespan, because services cannot import
# the routers whose factory builds the staff-facing decisions service. None: layer 1 only (tests, before startup).
_season_warmer: Callable[[int], Awaitable[object]] | None = None


def set_season_warmer(warm: Callable[[int], Awaitable[object]] | None) -> None:
    """The lifespan registers the router's own staff read, so the warm fills the very cache entry staff read."""
    global _season_warmer
    _season_warmer = warm


# Records one season's grant placements (FinancialAidDecisionsService.record_placements on the staff service).
# Registered by the lifespan, like the season warmer. None: nothing is recorded (tests, before startup).
_placement_recorder: Callable[[int], Awaitable[object]] | None = None


def set_placement_recorder(record: Callable[[int], Awaitable[object]] | None) -> None:
    """The lifespan registers the staff decisions service's record_placements, and None at shutdown."""
    global _placement_recorder
    _placement_recorder = record


async def _record_placements(years: Iterable[int], every: bool) -> None:
    """Record the grant placements the commits since the last warm owe: their own seasons, and, after a
    season-spanning write, every register season from FIRST_PLACEMENT_SEASON to the newest synced one (a source's
    grantor mapping places grants in seasons the warm never fills). Never a season before the log. Never raises:
    a failure is a warning, and the nightly grant_placements sync step is the visible backstop."""
    from api.services.financial_aid_grant_placements import FIRST_PLACEMENT_SEASON  # noqa: PLC0415 - import cost

    record = _placement_recorder
    if record is None:
        return
    seasons = set(years)
    if every:
        try:
            newest = max(await _synced_years())
        except Exception as exc:
            logger.warning(f"Camperships grant placement record could not list the synced seasons: {exc}")
        else:
            seasons |= set(range(FIRST_PLACEMENT_SEASON, newest + 1))
    for year in sorted(s for s in seasons if s >= FIRST_PLACEMENT_SEASON):
        try:
            await record(year)
        except Exception as exc:
            logger.warning(f"Camperships grant placement record for {year} failed: {exc}")


# Builds what Reports › Development's past columns need for one report year (warm_past_seasons). Registered by the
# lifespan, like the season warmer. None: nothing is built (tests, before startup).
_past_seasons_warmer: Callable[[int], Awaitable[object]] | None = None


def set_past_seasons_warmer(warm: Callable[[int], Awaitable[object]] | None) -> None:
    global _past_seasons_warmer
    _past_seasons_warmer = warm


async def _warm_past_seasons(years: Sequence[int]) -> None:
    """Development's past columns for the primary season's report, after every live season is filled: development's Today
    page opens the same read, and each past season it finds unbuilt adds a whole season's reads to it. Reads almost
    nothing when they are all kept, which is every warm but the one after a clear that reached them. Never raises."""
    warm = _past_seasons_warmer
    if warm is None or not years:
        return
    try:
        with background_reads():  # whole seasons nobody is waiting on: leave read slots free for staff requests
            await warm(years[0])
    except Exception as exc:
        logger.warning(f"Camperships past-seasons warm for {years[0]} failed: {exc}")


async def warm_aid_year(year: int) -> None:
    """Fill layer 1 for `year`, then its priced season (layer 2) if a season warmer is registered. Never raises:
    nobody is waiting on it, and a failed fill leaves the next request to read for itself."""
    try:
        await aid_sync_inputs(default_pb, year)
    except Exception as exc:
        logger.warning(f"Camperships sync-input warm for {year} failed: {exc}")
    warm_season = _season_warmer
    if warm_season is None:
        return
    try:
        await warm_season(year)
    except Exception as exc:
        logger.warning(f"Camperships season warm for {year} failed: {exc}")


async def _warm_live_seasons() -> None:
    """Fill both layers for every synced season, primary first. Never raises."""
    try:
        years = await _synced_years()
    except Exception as exc:  # no season to warm: a log line, not a task exception
        logger.warning(f"Camperships sync-input warm failed: {exc}")
        return
    for year in years:
        await warm_aid_year(year)
    await _warm_past_seasons(years)


async def _warm_until_settled() -> None:
    global _rerun_requested, _record_every_season
    while True:
        await _settle.wait()  # a sync-triggered warm waits for the run's clears to stop (warm_settle.py)
        _rerun_requested = False
        years, every = set(_record_years), _record_every_season
        _record_years.clear()
        _record_every_season = False
        await _record_placements(years, every)
        await _warm_live_seasons()
        if not _rerun_requested:
            return


def schedule_aid_warm(record: RecordAsk = (), *, settle: float = 0.0) -> None:
    """Start a background fill of every synced season, and return at once. One warm at a time: a request that
    lands mid-warm becomes a single rerun after it (see schedule_lodging_warm).

    `record`: the seasons whose grant placements the warm records first, or EVERY_REGISTER_SEASON (on_aid_commit
    passes a staff write's). Asks gather until the warm that takes them, so none is lost to the coalescing.

    `settle`: a finished sync's warm (invalidate_server_caches) waits until no further sync has asked for one for
    this long, so one sync run's clears are warmed once, after its last (warm_settle.py). Without it the warm starts
    at once, and cuts short any settle in progress: a staff write's warm, which records placements first, never
    waits on a sync."""
    global _rerun_requested, _record_every_season, _warm_task
    if isinstance(record, str):  # EVERY_REGISTER_SEASON
        _record_every_season = True
    else:
        _record_years.update(int(y) for y in record)
    _settle.ask(settle)
    loop = asyncio.get_running_loop()
    # A task from another event loop (a finished pytest loop) can never complete here.
    if _warm_task is not None and not _warm_task.done() and _warm_task.get_loop() is loop:
        # Still settling, it has read nothing yet: the ask above only moved its start.
        if not _settle.settling:
            _rerun_requested = True
        return
    _warm_task = loop.create_task(_warm_until_settled())


def cancel_aid_warm() -> None:
    """Cancel the background warm, if one is pending on this loop (the lifespan's shutdown)."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    # A task from another event loop (a finished pytest loop) is not ours to cancel: its loop may be closed.
    if _warm_task is not None and not _warm_task.done() and _warm_task.get_loop() is loop:
        _warm_task.cancel()


async def refresh_aid_inputs_forever(
    *,
    interval: float,
    warm: Callable[[int], Awaitable[None]] = warm_aid_year,
    year: Callable[[], Awaitable[int]] | None = None,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> None:
    """Warm now, then every `interval` seconds clear and warm again (refresh_lodging_cache_forever's pattern).

    The interval is the six-hour backstop for a missed sync-completion clear (AID_INPUTS_BACKSTOP_SECONDS), not the
    freshness plan. A backstop expiry is a clear like any other, so it is followed by a warm too: clearing BEFORE
    the re-warm, rather than letting the entry expire on its own, keeps the staleness bound at the backstop while
    every synced season stays filled. A request that arrives mid-warm waits on the warm's fill (single-flight per
    year). The priced season (layer 2) and Form intake's explained season are cleared with it, since both were built from
    what this clear drops, and `warm` rebuilds the priced season. `year`, a test seam, warms that one season instead of every synced one."""
    while True:
        try:
            seasons = await _synced_years() if year is None else [await year()]
            for season in seasons:
                await warm(season)
            await _warm_past_seasons(seasons)
        except Exception as exc:  # the loop must outlive one bad pass
            logger.warning(f"Camperships sync-input refresh failed: {exc}")
        await sleep(interval)
        aid_inputs_cache.invalidate_all()
        aid_season_cache.invalidate_all()
        form_intake_cache.invalidate_all()  # Form intake's explained season, built from layer 1 too
        aid_past_seasons_cache.invalidate_all()  # and Development's past seasons


def start_aid_inputs_refresher() -> asyncio.Task[None]:
    """The startup hook: warm at once in the background, then clear and re-warm on the six-hour backstop."""
    return asyncio.get_running_loop().create_task(refresh_aid_inputs_forever(interval=AID_INPUTS_BACKSTOP_SECONDS))
