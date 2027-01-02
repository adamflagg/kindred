"""
Geo management service - business logic for geographic data gaps, canonicals, sources, and overrides.

This service provides:
- Three-tier gap classification (canonical_no_coords, non_canonical_grouped, non_canonical_ungrouped)
- Canonical search with source badges and location metadata
- Source inspection (original_value grouping for a canonical name)
- Override CRUD with optional Nominatim geocoding
"""

import asyncio
import json
import re
import threading
import time
from collections import defaultdict
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from importlib.resources import files
from typing import Any, NamedTuple

import httpx
from pocketbase.errors import ClientResponseError
from pocketbase.models.record import Record

from api.constants.collections import (
    ADMIN_AUDIT_LOG,
    ATTENDEES,
    CAMP_SESSIONS,
    GEO_OVERRIDES,
    NORMALIZED_MAPPINGS,
)
from api.constants.filters import ACTIVE_ENROLLED_FILTER
from api.constants.paging import PB_PAGE_SIZE
from api.schemas.geo import (
    CanonicalEntry,
    CanonicalSearchResponse,
    GapItem,
    GapsResponse,
    OverrideCreate,
    OverrideResponse,
    PlaceCoords,
    SavedNameItem,
    SourceItem,
    SourcesResponse,
)
from api.services.geo_saved_names import (
    SavedNameChangedError,
    SavedNameGoneError,
    is_nightly_spot,
    list_items,
    saves_for,
)
from api.services.lodging_cache_warm import synced_season_years
from api.services.metrics_repository import MetricsRepository
from api.services.pb_read import pb_read
from api.services.season_facts_repository import Editor
from api.services.season_pairing import scope_across_seasons
from api.services.session_lineage_loader import load_lineages_if_picked
from api.utils.cancelled import RUNNING_SIGN_UPS_FILTER
from api.utils.pb_filters import pb_escape
from api.utils.retired import LIVE_FILTER
from api.utils.season_sessions import RUNNING_AND_MAIN_FILTER, running_sessions
from api.utils.session_metrics import Picked
from bunking.clear_guard import ClearGuard
from bunking.geo_normalizer.known_schools import rename_listed_schools
from bunking.geo_normalizer.normalizer import is_us, normalize_city_value
from bunking.geo_normalizer.school_levels import Place, km_between, school_map
from bunking.logging_config import get_logger
from pocketbase import PocketBase

logger = get_logger(__name__)

# PocketBase's routes for a choice about a name, open to Kindred's service account only.
SAVE_NAME_ROUTE = "/api/custom/geo/save-name"
UNDO_SAVED_NAME_ROUTE = "/api/custom/geo/undo-saved-name"


# ============================================================================
# Static data loading (cached at module level)
# ============================================================================

_STATIC_CACHE: dict[str, dict[str, Any]] = {}
_STATIC_LOOKUP_CACHE: dict[str, dict[str, str]] = {}


def _load_json_file(category: str) -> dict[str, Any]:
    """Load and cache a static JSON data file for the given category."""
    if category in _STATIC_CACHE:
        return _STATIC_CACHE[category]

    file_map = {
        "school": "schools.json",
        "congregation": "congregations.json",
        "city": "us_cities.json",
    }
    filename = file_map.get(category)
    if not filename:
        raise ValueError(f"Unknown category: {category}")

    data_file = files("bunking.geo_normalizer.data").joinpath(filename)
    data: dict[str, Any] = json.loads(data_file.read_text())
    if category == "school":
        rename_listed_schools(data)
    _STATIC_CACHE[category] = data
    return data


def _load_static_lookup(category: str) -> dict[str, str]:
    """Load the static lookup dict (raw_lower -> canonical_name) for a category.

    For cities, the JSON uses multi-variant arrays (e.g. "lafayette": ["Lafayette, CA", ...]).
    This function flattens them so each "City, ST" canonical is keyed by its lowercase form.
    Results are cached at module level to avoid rebuilding the dict on each call.
    """
    if category in _STATIC_LOOKUP_CACHE:
        return _STATIC_LOOKUP_CACHE[category]

    data = _load_json_file(category)
    raw_lookup: dict[str, Any] = data.get("lookup", {})

    result: dict[str, str] = {}
    for key, value in raw_lookup.items():
        if isinstance(value, list):
            # Multi-variant: each canonical gets its own entry
            for canonical in value:
                result[canonical.lower()] = canonical
        else:
            result[key] = value

    _STATIC_LOOKUP_CACHE[category] = result
    return result


def _load_static_coords(category: str) -> dict[str, list[float]]:
    """Load the static coords dict (canonical_name -> [lat, lng]) for a category."""
    data = _load_json_file(category)
    result: dict[str, list[float]] = data.get("coords", {})
    return result


def _load_static_location(category: str) -> dict[str, dict[str, str]]:
    """Load the static location dict (canonical_name -> {city, state}) for a category."""
    data = _load_json_file(category)
    result: dict[str, dict[str, str]] = data.get("location", {})
    return result


def _get_source_badge(category: str, canonical_name: str) -> str:
    """Determine the data source badge for a canonical name.

    Returns one of: 'nces', 'pss', 'simplemaps', 'curated', or empty string.
    """
    lookup = _load_static_lookup(category)
    canonical_values = set(lookup.values())

    if canonical_name not in canonical_values:
        return ""

    # Map category to source badge
    badge_map = {"school": "nces", "city": "simplemaps", "congregation": "curated"}
    return badge_map.get(category, "")


@lru_cache(maxsize=4096)
def _town_name(city: str, state: str) -> str:
    """An address's town as "City, ST"."""
    return normalize_city_value(city, state)[0]


def _is_us_state(state: str) -> bool:
    return any(loc["state"] == state.upper() for loc in _load_static_location("city").values())


def _is_in(hit: dict[str, Any], state: str, country: str) -> bool:
    """Whether a Nominatim hit lies in this state and country (ISO codes; a state may also be spelled out).

    A blank one isn't checked. A hit that doesn't say where it is fails.
    """
    address = hit.get("address", {})
    region_code = address.get("ISO3166-2-lvl4", "").rpartition("-")[2]
    in_state = state.lower() in ("", region_code.lower(), address.get("state", "").lower())
    return in_state and country.lower() in ("", address.get("country_code"))


def _hit_coords(hit: dict[str, Any]) -> tuple[float, float]:
    return float(hit["lat"]), float(hit["lon"])


def _in_doubt(hits: list[dict[str, Any]]) -> bool:
    """Whether the first hit may not be the town that was meant: it's a whole state, or a namesake far from it is
    nearly as well known. Windsor in Ontario has one in Nova Scotia; London's in Scotland is a hamlet.

    `importance` runs from 0 to 1 and follows how much is written about a place.
    """
    first, *others = hits
    known = first.get("importance", 0) - 0.25
    return first.get("addresstype") == "state" or any(
        other.get("importance", 0) >= known and km_between(_hit_coords(first), _hit_coords(other)) > 50
        for other in others
    )


def _town(name: str, state: str) -> tuple[str, str]:
    """The town and state to look a city up by. Its name says which town it is.

    In "City, ST" the state is the one it's filed under. Another ending ("London, UK") only stands in for a state
    nobody gave.
    """
    town, _, suffix = name.partition(", ")
    return town, suffix if _is_us_state(suffix) or not state else state


async def geocode_location(
    name: str, city: str, state: str, country: str = "", *, raise_errors: bool = False, sure: bool = False
) -> tuple[float, float] | None:
    """Geocode a location using Nominatim (OpenStreetMap).

    The first hit inside the state and country wins. Any other is refused: "Cambridge" alone is in England.

    Args:
        name: The school's or congregation's name. Empty when the place is the town itself.
        city: City name
        state: State abbreviation
        country: Two-letter country code. Empty means the US when the state is one of its states.
        raise_errors: Raise when no answer came, instead of returning None as for a place that wasn't found.
        sure: Refuse the hit when the country has another town of that name that may be meant (`_in_doubt`).

    Returns:
        (lat, lng) tuple if successful, None otherwise.
    """
    if is_us(country):  # an address says it as "US", "USA" or "United States", or leaves it out
        country = "US" if country or _is_us_state(state) else ""
    if not state and country in ("", "US"):
        return None  # no answer could be checked

    if name:
        place = {"q": " ".join(part for part in (name, city, state) if part)}
    else:
        # Not as free text: "Alameda CA" finds the county's centre, 20 miles from the town.
        place = {key: value for key, value in (("city", city), ("state", state), ("country", country)) if value}
    if country:
        place["countrycodes"] = country.lower()  # only this country's places are among the five answers
    try:
        async with httpx.AsyncClient() as client:
            response = await client.get(
                "https://nominatim.openstreetmap.org/search",
                params={**place, "format": "json", "addressdetails": 1, "limit": 5},
                headers={"User-Agent": "Kindred/1.0"},
                timeout=10.0,
            )
            hits = [h for h in response.json() if _is_in(h, state, country)]
            if not hits or (sure and _in_doubt(hits)):
                return None
            return _hit_coords(hits[0])
    except Exception:
        logger.warning("Geocoding failed for %s", place, exc_info=True)
        if raise_errors:
            raise
        return None


# ============================================================================
# Towns abroad, which the nightly looks up by itself
# ============================================================================

TOWNS_A_NIGHT = 50  # OpenStreetMap asks for few requests, one a second at most
_NO_ANSWERS_IN_A_ROW = 3  # then the service is down or refuses us, and the rest waits for the next night
_ASK_AGAIN_FOR = timedelta(days=7)
_ONE_NIGHT = timedelta(hours=12)  # both synced seasons' runs are in it, and the next night's are not

# In `notes` of a town's row while the service hasn't answered about it. Its `nominatim_status` says "no_result", since
# a row without one would approve the name.
NO_ANSWER_YET = "OpenStreetMap has not answered yet"

# A family may type more than a town in the town's box. Only words go out, and none that end or begin like a street.
# A person's name typed there alone reads like a town, so nothing here can hold it back.
_TOWN_WORDS = re.compile(r"[^\W\d_]+(?:(?:\. |[ .'\u2019-])[^\W\d_]+)*\.?")
_STREET = re.compile(
    r".* (?:street|st\.?|road|rd\.?|avenue|ave\.?|lane|drive|close|crescent|way|court|gardens|terrace|place|square|mews"
    r"|boulevard|blvd\.?)"
    r"|.*(?:stra\u00dfe|strasse|straat)"
    r"|(?:rue|avenue|boulevard|chemin|place|calle|avenida|plaza|rua|via|piazza|rehov|derech) .*",
    re.IGNORECASE,
)


class TownsAbroadDone(NamedTuple):
    asked: int = 0
    found: int = 0
    no_answer: int = 0
    waiting: int = 0
    """Left for the next night."""


def _is_only_a_town(name: str) -> bool:
    return bool(_TOWN_WORDS.fullmatch(name)) and not _STREET.fullmatch(name)


def _countries_of(mappings: list[Any]) -> dict[str, set[str]]:
    """The countries that each town's campers live in."""
    countries: dict[str, set[str]] = defaultdict(set)
    for m in mappings:
        countries[m.normalized_value].add((m.address_country or "").strip().upper())
    return countries


def _without_other_countries(rows: list[Any], mappings: list[Any]) -> list[Any]:
    """`rows` without the nightly's spots of a town that isn't the one the season's campers live in, or not surely.

    A town's name doesn't say its country: London was found in England, and this season's campers are from Ontario.
    """
    countries = _countries_of(mappings)
    return [
        row
        for row in rows
        if not is_nightly_spot(row) or countries.get(row.canonical_name, {row.address_country}) == {row.address_country}
    ]


def _towns_abroad(mappings: list[Any]) -> dict[str, str]:
    """Each town whose campers all live in one country abroad, with that country's two letters."""
    return {
        name: country
        for name, (country, *others) in sorted(_countries_of(mappings).items())
        if not others and not is_us(country) and re.fullmatch("[A-Z]{2}", country) and _is_only_a_town(name)
    }


def _has_no_answer_yet(row: Any) -> bool:
    return bool(is_nightly_spot(row) and row.notes == NO_ANSWER_YET)


# ============================================================================
# Override record conversion
# ============================================================================


def _saved_coords(record: Any) -> tuple[float, float] | None:
    """The override's (lat, lng), or None when nobody gave it any.

    PocketBase returns an empty number field as 0, never null, so a row saved without
    coordinates reads 0,0: a point in the Atlantic, not a place.
    """
    lat, lng = record.lat, record.lng
    if lat is None or lng is None or (lat == 0 and lng == 0):
        return None
    return lat, lng


def _approved(overrides: list[Any]) -> dict[str, Any]:
    """The rows of the names staff approved or created, by name. `overrides` are in the order of `saves_for`.

    A name merged away or rejected since is not among them. An alias names its target only to point at it, so it
    decides nothing about that name, and neither does a spot the nightly looked up.
    """
    newest = {ov.canonical_name: ov for ov in overrides if ov.override_type != "alias" and not is_nightly_spot(ov)}
    return {name: ov for name, ov in newest.items() if ov.override_type == "canonical"}


def _override_to_response(record: Any) -> OverrideResponse:
    """Convert a PocketBase override record to an OverrideResponse."""
    lat, lng = _saved_coords(record) or (None, None)
    return OverrideResponse(
        id=record.id,
        category=record.category,
        override_type=record.override_type,
        raw_value=record.raw_value or None,
        canonical_name=record.canonical_name,
        city=record.city or None,
        state=record.state or None,
        address_country=getattr(record, "address_country", "") or None,
        lat=lat,
        lng=lng,
        merged_into=record.merged_into or None,
        notes=record.notes or None,
        year=record.year,
        nominatim_status=record.nominatim_status or None,
    )


# ============================================================================
# Module-level person ID cache
# ============================================================================

# Cache for _fetch_active_person_pb_ids / _fetch_duration_person_pb_ids results.
# Module-level (not instance-level) because api.routers.geo._get_service() creates a
# fresh GeoService per request — an instance cache would never be reused. TTL is the
# safety net; the primary invalidation is the /api/metrics/cache/invalidate endpoint,
# which fires on CampMinder sync completion (when attendee status_id actually changes).
# Key shape: (mode, year, session_types, picked). The leading mode
# string ("active" / "duration") namespaces the two fetch helpers so they cannot collide
# on identical args — the active helper applies an attendee status_id filter, the
# duration helper does not, so they return semantically different sets.
type _PersonIdKey = tuple[str, int, tuple[str, ...], Picked]
_PERSON_ID_CACHE: dict[_PersonIdKey, tuple[set[str], float]] = {}
_PERSON_ID_CACHE_TTL_SECONDS = 900  # 15 minutes — matches graph_cache
# A route reads and stores on the event loop, but a clear can come from any thread.
_PERSON_ID_LOCK = threading.Lock()
_PERSON_ID_CLEARS = ClearGuard()


def clear_person_id_cache() -> int:
    """Empty the module-level person ID cache. Returns count of entries cleared.

    Called from POST /api/metrics/cache/invalidate so CampMinder sync completion
    flushes geo data alongside metrics.
    """
    with _PERSON_ID_LOCK:
        _PERSON_ID_CLEARS.clear_all()
        count = len(_PERSON_ID_CACHE)
        _PERSON_ID_CACHE.clear()
        return count


def _cached_person_ids(key: _PersonIdKey, now: float) -> set[str] | None:
    """The person IDs held for `key`, or None when there are none younger than the TTL."""
    with _PERSON_ID_LOCK:
        _PERSON_ID_CLEARS.read(key)
        cached = _PERSON_ID_CACHE.get(key)
        if cached is None or now - cached[1] >= _PERSON_ID_CACHE_TTL_SECONDS:
            return None
        return cached[0]


def _store_person_ids(key: _PersonIdKey, ids: set[str], now: float) -> None:
    """Hold `ids`, unless the cache was cleared since the caller's `_cached_person_ids` (bunking/clear_guard.py)."""
    with _PERSON_ID_LOCK:
        if _PERSON_ID_CLEARS.may_store(key):
            _PERSON_ID_CACHE[key] = (ids, now)


# ============================================================================
# Service class
# ============================================================================


class GeoService:
    """Business logic for geo management - fully testable with mocked PocketBase."""

    def __init__(self, pb: PocketBase) -> None:
        self.pb = pb

    async def _page(self, collection: str, query_params: dict[str, str]) -> list[Any]:
        """Every row that matches, 1,000 to a request, through the limit on PocketBase reads.

        The only place `get_full_list` is named here, so a read added later can't forget either. Writes don't
        come this way, so what staff chose is saved without waiting behind reads. Finding the campers that a save
        moves is a read, and takes its turn.
        """
        rows: list[Any] = await pb_read(
            self.pb.collection(collection).get_full_list, batch=PB_PAGE_SIZE, query_params=query_params
        )
        return rows

    @staticmethod
    def _overrides_query(category: str | None, year: int, extra_filter: str = "") -> dict[str, str]:
        """Build query_params for loading the geo_overrides that count in the given year or before it, oldest save
        first. `saves_for` then puts one season's in order: a save counts from the season before its own.

        No category means all three.

        By `updated`, not `created`: resolving a name again rewrites its row (`create_override`), and that is the
        newer decision.
        """
        filt = f"year <= {year + 1}"
        if category:
            filt = f'category = "{pb_escape(category)}" && {filt}'
        if extra_filter:
            filt += f" && {extra_filter}"
        return {"filter": filt, "sort": "updated"}

    async def _resolve_scope_cm_ids(
        self,
        year: int,
        session_types: list[str] | None,
        picked: Picked,
    ) -> set[int]:
        """The year's session cm_ids a scoped geo query covers, via the one session resolver.

        Callers only reach this when at least one of types / pick / duration is set.
        A picked session keeps its AG cabins, teen types are summer-window gated, and
        Family Camp never folds in. An empty set means "nothing matches".
        """
        sessions_raw: list[Any] = await self._page(
            CAMP_SESSIONS, {"filter": f"year = {year} && {RUNNING_AND_MAIN_FILTER}"}
        )
        sessions = running_sessions(s for s in sessions_raw if getattr(s, "cm_id", None))
        # The geo pages pick from `year`'s list, so that is the season the pick was made in; its lineage reaches every
        # TLI part of the season (2026-10-14 ruling).
        lineages = await load_lineages_if_picked(MetricsRepository(self.pb), picked)
        return scope_across_seasons({year: sessions}, year, session_types or None, picked, lineages)[0]

    async def _fetch_active_person_pb_ids(
        self,
        year: int,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
    ) -> set[str]:
        """Fetch PB IDs of persons with active enrolled attendee records.

        Results are cached in a module-level dict keyed by ("active", year, session_types, picked).
        TTL is _PERSON_ID_CACHE_TTL_SECONDS; the cache is also cleared by POST /api/metrics/cache/invalidate
        after CampMinder sync.
        """
        cache_key = ("active", year, tuple(session_types or []), picked)
        now = time.monotonic()

        cached = _cached_person_ids(cache_key, now)
        if cached is not None:
            return cached

        att_filter = f"year = {year} && {ACTIVE_ENROLLED_FILTER} && {LIVE_FILTER} && {RUNNING_SIGN_UPS_FILTER}"
        if session_types or picked != Picked():
            scope_ids = await self._resolve_scope_cm_ids(year, session_types, picked)
            if not scope_ids:
                # Nothing in scope (no match, off-season teens, non-summer types): empty set
                _store_person_ids(cache_key, set(), now)
                return set()
            id_clauses = [f"session.cm_id = {int(sid)}" for sid in sorted(scope_ids)]
            att_filter += f" && ({' || '.join(id_clauses)})"

        attendees: list[Any] = await self._page(ATTENDEES, {"filter": att_filter, "fields": "person"})
        result = {a.person for a in attendees if a.person}
        _store_person_ids(cache_key, result, now)
        return result

    async def _fetch_duration_person_pb_ids(
        self,
        year: int,
        picked: Picked,
        session_types: list[str] | None = None,
    ) -> set[str]:
        """Fetch PB IDs of ALL persons attending sessions matching the given duration.

        Unlike _fetch_active_person_pb_ids, this does NOT filter by status_id.
        Used when duration is specified but active_only is False.

        Args:
            year: The year to filter by.
            picked: The session length (and a session, when one is picked too).
            session_types: Optional session types to restrict to (e.g., ["main"]).

        Results are cached in the module-level _PERSON_ID_CACHE (see _fetch_active_person_pb_ids).
        """
        cache_key = ("duration", year, tuple(session_types or []), picked)
        now = time.monotonic()

        cached = _cached_person_ids(cache_key, now)
        if cached is not None:
            return cached

        duration_ids = await self._resolve_scope_cm_ids(year, session_types, picked)

        if not duration_ids:
            _store_person_ids(cache_key, set(), now)
            return set()

        id_clauses = [f"session.cm_id = {int(sid)}" for sid in sorted(duration_ids)]
        att_filter = f"year = {year} && ({' || '.join(id_clauses)}) && {LIVE_FILTER} && {RUNNING_SIGN_UPS_FILTER}"

        attendees: list[Any] = await self._page(ATTENDEES, {"filter": att_filter, "fields": "person"})
        result = {a.person for a in attendees if a.person}
        _store_person_ids(cache_key, result, now)
        return result

    @staticmethod
    def _infer_location_from_mappings(mappings: list[Any], normalized_value: str) -> dict[str, str]:
        """Infer city/state/country from majority of mappings for a normalized value."""
        city_counts: dict[str, int] = {}
        state_counts: dict[str, int] = {}
        country_counts: dict[str, int] = {}
        for m in mappings:
            if m.normalized_value != normalized_value:
                continue
            city = getattr(m, "address_city", "") or ""
            state = getattr(m, "address_state", "") or ""
            country = getattr(m, "address_country", "") or ""
            if city:
                city_counts[city] = city_counts.get(city, 0) + 1
            if state:
                state_counts[state] = state_counts.get(state, 0) + 1
            if country:
                country_counts[country] = country_counts.get(country, 0) + 1

        result: dict[str, str] = {}
        if city_counts:
            result["city"] = max(city_counts, key=city_counts.get)  # type: ignore[arg-type]
        if state_counts:
            result["state"] = max(state_counts, key=state_counts.get)  # type: ignore[arg-type]
        if country_counts:
            result["country"] = max(country_counts, key=country_counts.get)  # type: ignore[arg-type]
        return result

    async def _counted_person_ids(
        self,
        year: int,
        active_only: bool,
        session_types: list[str] | None,
        picked: Picked,
    ) -> set[str] | None:
        """Who a Geo Data count is about. None is everyone with a sign-up this year, whatever its status."""
        if active_only:
            return await self._fetch_active_person_pb_ids(year, session_types, picked)
        if picked.lengths:
            return await self._fetch_duration_person_pb_ids(year, picked, session_types=session_types)
        return None

    @staticmethod
    def _campers_once(mappings: list[Any], person_ids: set[str] | None) -> list[Any]:
        """One row per camper and name, of the campers counted (`_counted_person_ids`).

        A mapping row is a sign-up, so a camper in two sessions has two. Every count on Geo Data goes through here,
        which is what makes its two lists agree (owner, 2026-12-26). A row that names nobody counts by itself.
        """
        seen: set[tuple[str, str]] = set()
        result: list[Any] = []
        for m in mappings:
            if person_ids is not None and m.person not in person_ids:
                continue
            key = (m.person, m.normalized_value)
            if m.person and key in seen:
                continue
            seen.add(key)
            result.append(m)
        return result

    @classmethod
    def _schools_near_their_campers(cls, signups: list[Any]) -> dict[str, Place]:
        """Of the season's schools whose name several towns have, the one its campers live nearest, by name."""
        schools = school_map()
        towns: dict[str, list[str]] = {}
        for m in cls._campers_once(signups, None):
            if schools.has_several(m.normalized_value) and is_us(m.address_country):
                towns.setdefault(m.normalized_value, []).append(_town_name(m.address_city, m.address_state))
        nearest = {name: schools.nearest_place(name, from_towns) for name, from_towns in towns.items()}
        return {name: place for name, place in nearest.items() if place}

    def _locations(self, category: str, signups: list[Any]) -> dict[str, dict[str, str]]:
        """The town beside each listed name. For a school it is the town the map draws it in."""
        location = _load_static_location(category)
        if category != "school":
            return location
        near = self._schools_near_their_campers(signups)
        return location | {name: {"city": place.town, "state": "CA"} for name, place in near.items()}

    async def get_gaps(
        self,
        category: str,
        year: int,
        active_only: bool = False,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
    ) -> GapsResponse:
        """Classify normalized values without coordinates into three tiers.

        1. canonical_no_coords: In static lookup values, or approved by staff, but missing coords
        2. non_canonical_grouped: Not in lookup but clustered (multiple source variants)
        3. non_canonical_ungrouped: Single raw value, not in lookup
        """
        # Load static data
        lookup = _load_static_lookup(category)
        coords = _load_static_coords(category)
        canonical_values = set(lookup.values())

        # Fetch all PB data in parallel
        mappings_task = self._page(
            NORMALIZED_MAPPINGS, {"filter": f'category = "{pb_escape(category)}" && year = {year}'}
        )
        overrides_task = self._page(GEO_OVERRIDES, self._overrides_query(category, year))

        mappings_raw, overrides_raw, person_ids = await asyncio.gather(
            mappings_task,
            overrides_task,
            self._counted_person_ids(year, active_only, session_types, picked),
        )
        mappings = self._campers_once(mappings_raw, person_ids)
        overrides = _without_other_countries(saves_for(year, overrides_raw), mappings_raw)

        # Names staff approved or created. One without coordinates lacks a spot, not a decision,
        # so it belongs with the listed names.
        approved_names = _approved(overrides).keys()

        # Build set of canonical names that have override coords. A name nobody approved still waits for staff
        # when only the nightly gave it a spot (`find_towns_abroad`).
        override_coord_names = {
            ov.canonical_name
            for ov in overrides
            if _saved_coords(ov) and (not is_nightly_spot(ov) or ov.canonical_name in canonical_values | approved_names)
        }

        # Group mappings by normalized_value
        groups: dict[str, dict[str, Any]] = {}
        for m in mappings:
            nv: str = m.normalized_value
            if nv not in groups:
                groups[nv] = {"count": 0, "sources": set(), "states": {}}
            groups[nv]["count"] += 1
            groups[nv]["sources"].add(m.original_value)
            state_key = getattr(m, "address_state", "") or ""
            country_key = getattr(m, "address_country", "") or ""
            label = state_key if country_key in ("", "US", "USA") else country_key
            if label:
                groups[nv]["states"][label] = groups[nv]["states"].get(label, 0) + 1

        # Classify each group
        canonical_no_coords: list[GapItem] = []
        non_canonical_grouped: list[GapItem] = []
        non_canonical_ungrouped: list[GapItem] = []

        total_gap_count = 0

        for nv, info in groups.items():
            count = info["count"]
            source_count = len(info["sources"])

            # Has coords in static data or overrides? -> not a gap
            if nv in coords or nv in override_coord_names:
                continue

            total_gap_count += count

            state_dist = info["states"]

            # A listed name, or one staff approved?
            if nv in canonical_values or nv in approved_names:
                canonical_no_coords.append(
                    GapItem(
                        name=nv, count=count, percentage=0.0, source_count=source_count, state_distribution=state_dist
                    )
                )
            elif source_count > 1:
                non_canonical_grouped.append(
                    GapItem(
                        name=nv, count=count, percentage=0.0, source_count=source_count, state_distribution=state_dist
                    )
                )
            else:
                non_canonical_ungrouped.append(
                    GapItem(
                        name=nv, count=count, percentage=0.0, source_count=source_count, state_distribution=state_dist
                    )
                )

        # Sort each list by count descending
        canonical_no_coords.sort(key=lambda x: -x.count)
        non_canonical_grouped.sort(key=lambda x: -x.count)
        non_canonical_ungrouped.sort(key=lambda x: -x.count)

        # Calculate percentages
        if total_gap_count > 0:
            for item in [*canonical_no_coords, *non_canonical_grouped, *non_canonical_ungrouped]:
                item.percentage = round(item.count / total_gap_count * 100, 1)

        total_gaps = len(canonical_no_coords) + len(non_canonical_grouped) + len(non_canonical_ungrouped)

        return GapsResponse(
            canonical_no_coords=canonical_no_coords,
            non_canonical_grouped=non_canonical_grouped,
            non_canonical_ungrouped=non_canonical_ungrouped,
            total_gaps=total_gaps,
            matched=len(groups) - len(non_canonical_grouped) - len(non_canonical_ungrouped),
        )

    async def search_canonicals(
        self,
        category: str,
        query: str,
        year: int,
        *,
        in_use_only: bool = False,
        active_only: bool = False,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
    ) -> CanonicalSearchResponse:
        """Search canonical entries by name, city, or state.

        Returns entries from both static lookup and geo_overrides.
        """
        lookup = _load_static_lookup(category)
        coords = _load_static_coords(category)

        # Fetch PB data in parallel
        mappings_task = self._page(
            NORMALIZED_MAPPINGS, {"filter": f'category = "{pb_escape(category)}" && year = {year}'}
        )
        overrides_task = self._page(GEO_OVERRIDES, self._overrides_query(category, year, 'override_type != "alias"'))

        mappings_raw, overrides_raw, person_ids = await asyncio.gather(
            mappings_task,
            overrides_task,
            self._counted_person_ids(year, active_only, session_types, picked),
        )
        signups: list[Any] = mappings_raw
        overrides = _without_other_countries(saves_for(year, overrides_raw), signups)
        mappings = self._campers_once(signups, person_ids)
        location = self._locations(category, signups)

        # Every name in use this season stays, with a 0 when none of the campers counted has it: staff can still
        # merge, approve or fix it.
        camper_counts: dict[str, int] = {m.normalized_value: 0 for m in signups}
        for m in mappings:
            camper_counts[m.normalized_value] += 1

        # Collect all canonical names from lookup values
        all_canonicals: dict[str, CanonicalEntry] = {}
        badge_map = {"school": "nces", "city": "simplemaps", "congregation": "curated"}
        source_badge = badge_map.get(category, "")
        for canonical_name in set(lookup.values()):
            loc = location.get(canonical_name, {})
            has_coords = canonical_name in coords
            all_canonicals[canonical_name] = CanonicalEntry(
                canonical_name=canonical_name,
                city=loc.get("city", ""),
                state=loc.get("state", ""),
                source=source_badge,
                has_coords=has_coords,
                camper_count=camper_counts.get(canonical_name, 0),
            )

        # Add non-canonical entries that have camper data (suggested canonicals)
        for nv, count in camper_counts.items():
            if nv not in all_canonicals:
                inferred = self._infer_location_from_mappings(signups, nv)
                has_coords = nv in coords
                all_canonicals[nv] = CanonicalEntry(
                    canonical_name=nv,
                    city=inferred.get("city", ""),
                    state=inferred.get("state", ""),
                    country=inferred.get("country", ""),
                    source="suggested",
                    has_coords=has_coords,
                    camper_count=count,
                )

        # Add override canonical entries, tracking latest override type per canonical.
        # `saves_for` puts the row that decides last, so last-seen type = the decision that counts.
        # After the loop, entries whose latest type is "rejected" or "merge" are
        # removed — a rejection means the grouping was wrong, a merge means the
        # canonical was redirected into another entry. One that sign-ups still have stays:
        # a save for next season moves nobody in a closed one until Normalize Geo is run for it.
        latest_override_type: dict[str, str] = {}
        for ov in overrides:
            if is_nightly_spot(ov):  # decides nothing about the name (`find_towns_abroad`)
                continue
            latest_override_type[ov.canonical_name] = ov.override_type
            if ov.override_type != "canonical":
                continue
            existing = all_canonicals.get(ov.canonical_name)
            has_coords = _saved_coords(ov) is not None or (existing.has_coords if existing else False)
            all_canonicals[ov.canonical_name] = CanonicalEntry(
                canonical_name=ov.canonical_name,
                city=ov.city or "",
                state=ov.state or "",
                source="verified" if ov.year < year else "manual",
                has_coords=has_coords,
                camper_count=camper_counts.get(ov.canonical_name, 0),
            )

        # Remove entries whose latest override is a rejection or merge
        for name, otype in latest_override_type.items():
            if otype in ("rejected", "merge") and name not in camper_counts:
                all_canonicals.pop(name, None)

        for ov in overrides:
            if is_nightly_spot(ov) and _saved_coords(ov) and (entry := all_canonicals.get(ov.canonical_name)):
                entry.has_coords = True

        # Filter by in_use_only (names on a sign-up this season)
        if in_use_only:
            all_canonicals = {k: v for k, v in all_canonicals.items() if k in camper_counts}

        # Filter by query (case-insensitive substring)
        query_lower = query.lower()
        if query_lower:
            results: list[CanonicalEntry] = [
                entry
                for entry in all_canonicals.values()
                if query_lower in entry.canonical_name.lower()
                or query_lower in entry.city.lower()
                or query_lower in entry.state.lower()
            ]
        else:
            results = list(all_canonicals.values())

        # Sort by camper_count descending, then name
        results.sort(key=lambda x: (-x.camper_count, x.canonical_name))

        return CanonicalSearchResponse(results=results)

    async def get_sources(
        self,
        category: str,
        canonical_name: str,
        year: int,
        active_only: bool = False,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
    ) -> SourcesResponse:
        """Get raw value variants that map to a canonical name.

        Groups by original_value with camper counts and confidence scores.
        """
        # Fetch normalized_mappings for this canonical
        mappings: list[Any] = await self._page(
            NORMALIZED_MAPPINGS,
            {
                "filter": (
                    f'category = "{pb_escape(category)}" && year = {year} && normalized_value = "{pb_escape(canonical_name)}"'
                )
            },
        )

        person_ids = await self._counted_person_ids(year, active_only, session_types, picked)

        # Every spelling stays, with a 0 when none of the campers counted typed it: staff can still fix it.
        source_groups: dict[str, dict[str, Any]] = {}
        for m in mappings:
            group = source_groups.setdefault(m.original_value, {"count": 0, "confidence": m.confidence, "states": {}})
            group["confidence"] = min(group["confidence"], m.confidence)

        for m in self._campers_once(mappings, person_ids):
            group = source_groups[m.original_value]
            group["count"] += 1
            state_key = getattr(m, "address_state", "") or ""
            country_key = getattr(m, "address_country", "") or ""
            # For US entries, show state; for international, show country code
            label = state_key if country_key in ("", "US", "USA") else country_key
            if label:
                group["states"][label] = group["states"].get(label, 0) + 1

        sources: list[SourceItem] = [
            SourceItem(
                original_value=ov,
                count=g["count"],
                confidence=g["confidence"],
                state_distribution=g["states"],
            )
            for ov, g in source_groups.items()
        ]

        # Sort by count descending
        sources.sort(key=lambda x: -x.count)

        loc = self._locations(category, mappings).get(canonical_name, {})

        return SourcesResponse(
            canonical_name=canonical_name,
            city=loc.get("city", ""),
            state=loc.get("state", ""),
            sources=sources,
        )

    async def place_coords(self, year: int) -> list[PlaceCoords]:
        """What the Geographic map draws over its own table, one spot per place: the ones that staff saved or that
        were looked up and count in `year`, staff's first, and for a school name that several towns have, the school
        nearest that season's campers."""
        found: tuple[list[Any], list[Any]] = await asyncio.gather(
            self._page(GEO_OVERRIDES, self._overrides_query(None, year)),
            self._page(
                NORMALIZED_MAPPINGS,
                {
                    "filter": f'category = "school" && year = {year}',
                    "fields": "id,person,normalized_value,address_city,address_state,address_country",
                },
            ),
        )
        rows, signups = found
        saves = saves_for(year, rows)
        if any(map(is_nightly_spot, saves)):
            towns = await self._page(
                NORMALIZED_MAPPINGS,
                {"filter": f'category = "city" && year = {year}', "fields": "id,normalized_value,address_country"},
            )
            saves = _without_other_countries(saves, towns)
        places: dict[tuple[str, str], PlaceCoords] = {
            ("school", name): PlaceCoords(category="school", name=name, lat=place.at[0], lng=place.at[1])
            for name, place in self._schools_near_their_campers(signups).items()
        }
        for ov in sorted(saves, key=is_nightly_spot, reverse=True):  # the last one stands
            if coords := _saved_coords(ov):
                places[(ov.category, ov.canonical_name)] = PlaceCoords(
                    category=ov.category, name=ov.canonical_name, lat=coords[0], lng=coords[1]
                )
        return list(places.values())

    async def list_overrides(self, category: str, year: int) -> list[OverrideResponse]:
        """List all overrides for a category and year."""
        records: list[Any] = await self._page(
            GEO_OVERRIDES, {"filter": f'category = "{pb_escape(category)}" && year = {year}'}
        )
        return [_override_to_response(r) for r in records]

    async def list_saved_names(self, category: str, year: int) -> list[SavedNameItem]:
        """What staff chose about names that counts in `year`, newest first, and what undoing each changes."""
        synced = await synced_season_years(self.pb)
        saved: tuple[list[Any], list[Any]] = await asyncio.gather(
            self._page(GEO_OVERRIDES, self._overrides_query(category, max(year, *synced))),
            self._page(ADMIN_AUDIT_LOG, {"filter": 'action = "geo_save"', "sort": "created"}),
        )
        rows, log = saved
        return list_items(
            rows,
            viewed=year,
            synced=synced,
            listed=set(_load_static_lookup(category).values()),
            located=_load_static_coords(category).keys(),
            savers={line.record_id: line.actor_name or line.actor_email for line in log},
        )

    async def undo_saved_name(self, override_id: str, becomes: str, editor: Editor) -> None:
        """Take away one saved choice. It moves no camper: the Normalize Geo sync works every name out again from what
        families wrote.
        """
        try:
            await self._send_choice(UNDO_SAVED_NAME_ROUTE, {"id": override_id, "becomes": becomes}, editor)
        except ClientResponseError as exc:
            if exc.status == 404:
                raise SavedNameGoneError from exc
            if exc.status == 409:
                raise SavedNameChangedError from exc
            raise

    async def _send_choice(self, route: str, body: dict[str, Any], editor: Editor) -> Any:
        """Call one of PocketBase's own routes (`pocketbase/geonames`), which change the row and write the Audit Log
        line that names the person in one transaction."""
        request = {
            "method": "POST",
            "body": {**body, "by": editor.email},
            "headers": {"X-Real-IP": editor.ip},  # what PocketBase logs as the address, as Caddy sends it
        }
        return await asyncio.to_thread(self.pb.send, route, request)

    async def create_override(self, data: OverrideCreate, editor: Editor) -> OverrideResponse:
        """Save a geo override, and move the campers of its seasons to the name it gives them.

        For canonical overrides with city+state, attempts Nominatim geocoding. A `raw_value` is
        the name being resolved: the one a group is listed under, or one typed spelling of it.
        Resolving it a second time in a season corrects the saved mapping.

        A spot typed for a place chooses no name, so it isn't logged.
        """
        body: dict[str, Any] = {
            "category": data.category,
            "override_type": data.override_type,
            "raw_value": data.raw_value or "",
            "canonical_name": data.canonical_name,
            "city": data.city or "",
            "state": data.state or "",
            "merged_into": data.merged_into or "",
            "notes": data.notes or "",
            "year": data.year,
        }

        # Attempt geocoding for canonical overrides with city+state
        if data.override_type == "canonical" and data.city and data.state:
            if data.category == "city":
                coords = await geocode_location("", *_town(data.canonical_name, data.state))
            else:
                coords = await geocode_location(data.canonical_name, data.city, data.state)
            if coords:
                body["lat"] = coords[0]
                body["lng"] = coords[1]

        # Use user-supplied coords if provided and not already geocoded
        if "lat" not in body and data.lat is not None and data.lng is not None:
            body["lat"] = data.lat
            body["lng"] = data.lng

        record: Any
        if data.override_type == "canonical" and not data.raw_value and "lat" in body:
            record = await asyncio.to_thread(self.pb.collection(GEO_OVERRIDES).create, body)
        else:
            record = Record(await self._send_choice(SAVE_NAME_ROUTE, body, editor))

        if data.raw_value and data.raw_value != data.canonical_name:
            listed_as = f'normalized_value = "{pb_escape(data.raw_value)}"'
            typed_as = f'original_value = "{pb_escape(data.raw_value)}"'
            await self._move_mappings(data.category, data.year, f"({listed_as} || {typed_as})", data.canonical_name)
        return _override_to_response(record)

    async def _move_mappings(self, category: str, year: int, which: str, target_name: str) -> int:
        """Point the mappings that match `which` at `target_name`; returns how many."""
        mappings = self.pb.collection(NORMALIZED_MAPPINGS)
        return await self._change_mappings(
            category, year, which, lambda row_id: mappings.update(row_id, {"normalized_value": target_name})
        )

    async def _change_mappings(self, category: str, year: int, which: str, change: Callable[[str], Any]) -> int:
        """Run `change` on each mapping that matches `which`, of `year` and of the season before while that is still
        synced: a save counts for both. Returns how many it changed.

        A closed season keeps the names it has until Normalize Geo is run for it.

        For the Geographic Data page only, so a save shows there at once. The persons columns
        that Analytics reads have one writer, the Normalize Geo sync.

        The decision is already saved by now, and the next sync applies it whatever happens here.
        So a failure is logged, not raised: raising would tell staff their save was lost.
        """
        changed = 0
        try:
            seasons = f"year = {year}"
            if year - 1 in await synced_season_years(self.pb):
                seasons = f"({seasons} || year = {year - 1})"
            mappings: list[Any] = await self._page(
                NORMALIZED_MAPPINGS, {"filter": f'category = "{pb_escape(category)}" && {seasons} && {which}'}
            )
            for m in mappings:
                await asyncio.to_thread(change, m.id)
                changed += 1
        except Exception:
            logger.warning("Geo override saved, but the page's list stays old until the next sync", exc_info=True)
        return changed

    async def update_override(self, override_id: str, data: dict[str, Any]) -> OverrideResponse:
        """Update an existing geo override record."""
        record = await asyncio.to_thread(
            self.pb.collection(GEO_OVERRIDES).update,
            override_id,
            data,
        )
        return _override_to_response(record)

    async def merge_canonical(
        self, source_name: str, target_name: str, category: str, year: int, editor: Editor
    ) -> int:
        """Merge source canonical into target.

        1. Create merge override (geo_overrides with override_type="merge")
        2. Update all normalized_mappings from source -> target
        3. Return count of updated mappings
        """
        # Create merge override
        await self._send_choice(
            SAVE_NAME_ROUTE,
            {
                "category": category,
                "override_type": "merge",
                "canonical_name": source_name,
                "merged_into": target_name,
                "year": year,
            },
            editor,
        )

        return await self._move_mappings(category, year, f'normalized_value = "{pb_escape(source_name)}"', target_name)

    async def approve_suggested(
        self,
        canonical_name: str,
        category: str,
        year: int,
        editor: Editor,
        city: str = "",
        state: str = "",
        country: str = "",
    ) -> None:
        """Save that a name is right as it is: Approve, or the name itself picked in the Resolve box.

        A town is looked up at once, since its name says where it is. A school or a synagogue only has its campers'
        town, so it waits for "Fill them all in".
        """
        choice: dict[str, Any] = {
            "category": category,
            "override_type": "canonical",
            "canonical_name": canonical_name,
            "city": city,
            "state": state,
            "address_country": country,
            "year": year,
        }
        if category == "city" and (spot := await geocode_location("", *_town(canonical_name, state), country)):
            choice["lat"], choice["lng"] = spot
            choice["raw_value"] = canonical_name  # without it the row reads as a spot alone (`is_spot`)
        await self._send_choice(SAVE_NAME_ROUTE, choice, editor)

    async def reject_suggested(
        self,
        canonical_name: str,
        category: str,
        year: int,
        editor: Editor,
    ) -> int:
        """Reject a suggested canonical by writing a durable rejection override.

        1. Creates an override_type='rejected' record in geo_overrides
           so the normalizer won't re-create this suggestion on next sync.
        2. Deletes all normalized_mappings pointing at this canonical
           for immediate effect.
        """
        # Write durable rejection record
        await self._send_choice(
            SAVE_NAME_ROUTE,
            {
                "category": category,
                "override_type": "rejected",
                "canonical_name": canonical_name,
                "year": year,
            },
            editor,
        )

        # Also delete existing mappings so suggestion disappears immediately
        return await self._change_mappings(
            category,
            year,
            f'normalized_value = "{pb_escape(canonical_name)}"',
            self.pb.collection(NORMALIZED_MAPPINGS).delete,
        )

    def _check_name_ambiguity(self, category: str, canonical_name: str) -> bool:
        """Check if a canonical name exists in multiple locations in static data."""
        location_data = _load_static_location(category)
        lookup = _load_static_lookup(category)

        target_lower = canonical_name.lower()
        matching_canonicals = [v for k, v in lookup.items() if v.lower() == target_lower or k == target_lower]
        if len(matching_canonicals) <= 1:
            return False

        locations = set()
        for canon in matching_canonicals:
            loc = location_data.get(canon, {})
            city = loc.get("city", "")
            state = loc.get("state", "")
            if city or state:
                locations.add((city.lower(), state.lower()))

        return len(locations) > 1

    async def batch_resolve_coords(self, category: str, year: int) -> dict[str, Any]:
        """Look up every place in use that has no coordinates: a listed name, or one staff approved."""
        static_coords = _load_static_coords(category)
        static_lookup = _load_static_lookup(category)
        static_location = _load_static_location(category)
        canonical_values = set(static_lookup.values())

        mappings_raw, overrides_raw = await asyncio.gather(
            self._page(NORMALIZED_MAPPINGS, {"filter": f'category = "{pb_escape(category)}" && year = {year}'}),
            self._page(GEO_OVERRIDES, self._overrides_query(category, year)),
        )
        mappings: list[Any] = mappings_raw
        overrides = _without_other_countries(saves_for(year, overrides_raw), mappings)

        approved = _approved(overrides)
        names_in_use = {m.normalized_value for m in mappings}
        missing_coords = [
            name for name in names_in_use & (canonical_values | approved.keys()) if name not in static_coords
        ]

        checked_names = {o.canonical_name for o in overrides if o.nominatim_status and not is_nightly_spot(o)}
        coord_override_names = {o.canonical_name for o in overrides if _saved_coords(o)}
        not_placed = {name for name in missing_coords if name not in coord_override_names}
        candidates = [name for name in missing_coords if name in not_placed - checked_names]

        resolved = 0
        skipped = 0
        skipped_names: list[str] = []
        no_answer: list[str] = []

        for name in candidates:
            if self._check_name_ambiguity(category, name):
                skipped += 1
                skipped_names.append(name)
                location = static_location.get(name, {})
                await asyncio.to_thread(
                    self.pb.collection(GEO_OVERRIDES).create,
                    {
                        "category": category,
                        "override_type": "canonical",
                        "canonical_name": name,
                        "city": location.get("city", ""),
                        "state": location.get("state", ""),
                        "nominatim_status": "ambiguous",
                        "year": year,
                    },
                )
                continue

            location = static_location.get(name, {})
            row = approved.get(name)
            city = location.get("city") or (row.city if row else "")
            state = location.get("state") or (row.state if row else "")
            country = (getattr(row, "address_country", "") or "") if row else ""

            asked_name = name
            if category == "city":
                asked_name = ""
                city, state = _town(name, state)
            try:
                coords = await geocode_location(asked_name, city, state, country, raise_errors=True)
            except Exception:  # logged there; no row is saved, so the next run asks again
                skipped += 1
                skipped_names.append(name)
                no_answer.append(name)
                await asyncio.sleep(1.0)
                continue

            if coords:
                lat, lng = coords
                await asyncio.to_thread(
                    self.pb.collection(GEO_OVERRIDES).create,
                    {
                        "category": category,
                        "override_type": "canonical",
                        "canonical_name": name,
                        "city": city,
                        "state": state,
                        "lat": lat,
                        "lng": lng,
                        "nominatim_status": "resolved",
                        "year": year,
                    },
                )
                resolved += 1
                not_placed.discard(name)
            else:
                skipped += 1
                skipped_names.append(name)
                await asyncio.to_thread(
                    self.pb.collection(GEO_OVERRIDES).create,
                    {
                        "category": category,
                        "override_type": "canonical",
                        "canonical_name": name,
                        "city": city,
                        "state": state,
                        "nominatim_status": "no_result",
                        "year": year,
                    },
                )

            await asyncio.sleep(1.0)

        return {
            "resolved": resolved,
            "skipped": skipped,
            "skipped_names": skipped_names,
            "not_placed": sorted(not_placed),
            "no_answer": sorted(no_answer),
            "paused": False,
        }

    async def find_towns_abroad(self, year: int) -> TownsAbroadDone:
        """Look up the spot of each town abroad in `year` that nobody decided about, once in each country it is in.

        Called by the Normalize Geo sync after it stored the season's names. The spot approves nothing: the name stays
        on Geographic Data until staff approve it. Only the town and its country go out. A doubtful answer is kept as
        "no_result", like none at all. When the service doesn't answer, the next nights ask again, for a week.
        """
        mappings_raw, overrides_raw = await asyncio.gather(
            self._page(NORMALIZED_MAPPINGS, {"filter": f'category = "city" && year = {year}'}),
            self._page(GEO_OVERRIDES, self._overrides_query("city", year)),
        )
        mappings: list[Any] = mappings_raw
        rows: list[Any] = saves_for(year, overrides_raw)
        now = datetime.now(UTC).replace(tzinfo=None)  # the SDK reads PocketBase's times as naive UTC

        looked_up = {
            row.canonical_name: row for row in _without_other_countries(rows, mappings) if is_nightly_spot(row)
        }
        decided = {
            row.canonical_name.lower() for row in rows if row.override_type != "alias" and not is_nightly_spot(row)
        }

        def is_due(name: str) -> bool:
            if name.lower() in decided:
                return False
            row = looked_up.get(name)
            return row is None or (
                _has_no_answer_yet(row) and now - row.updated > _ONE_NIGHT and now - row.created < _ASK_AGAIN_FOR
            )

        due = {name: country for name, country in _towns_abroad(mappings).items() if is_due(name)}
        room = TOWNS_A_NIGHT - sum(now - row.updated <= _ONE_NIGHT for row in rows if is_nightly_spot(row))
        asked = found = no_answer = in_a_row = 0
        for name, country in list(due.items())[: max(room, 0)]:
            if in_a_row == _NO_ANSWERS_IN_A_ROW:
                break
            asked += 1
            spot, notes = None, ""
            try:
                spot = await geocode_location("", name, "", country, raise_errors=True, sure=True)
                in_a_row = 0
            except Exception:  # logged there
                notes = NO_ANSWER_YET
                no_answer += 1
                in_a_row += 1
            found += spot is not None
            await self._keep_lookup(looked_up.get(name), name, country, year, spot, notes)
            await asyncio.sleep(1.0)
        return TownsAbroadDone(asked=asked, found=found, no_answer=no_answer, waiting=len(due) - asked)

    async def _keep_lookup(
        self, row: Any, name: str, country: str, year: int, spot: tuple[float, float] | None, notes: str
    ) -> None:
        body: dict[str, Any] = {
            "category": "city",
            "override_type": "canonical",
            "canonical_name": name,
            "address_country": country,
            "nominatim_status": "resolved" if spot else "no_result",
            "notes": notes,
        }
        if spot:
            body["lat"], body["lng"] = spot
        if row:
            await asyncio.to_thread(self.pb.collection(GEO_OVERRIDES).update, row.id, body)
        else:
            await asyncio.to_thread(self.pb.collection(GEO_OVERRIDES).create, body | {"year": year})
