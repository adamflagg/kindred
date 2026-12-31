"""Main normalizer module using RapidFuzz for fuzzy matching.

Uses token_sort_ratio which:
- Handles word reordering ("Temple Beth Israel" vs "Beth Israel Temple")
- Handles case differences
- Provides similarity scores 0-100
"""

import json
import re
from collections import Counter
from collections.abc import Callable, Collection, Sequence
from functools import lru_cache
from importlib.resources import files
from itertools import chain
from typing import Literal, NamedTuple, TypedDict

from rapidfuzz import fuzz, process

from api.constants.geo import GeoCategory
from bunking.geo_normalizer.known_schools import KNOWN_SCHOOLS
from bunking.geo_normalizer.names import (
    CONGREGATION_KINDS,
    SCHOOL_LEVEL_ABBREVIATIONS,
    congregation_words,
    is_other_level,
    is_same_congregation,
    is_same_name,
    is_same_school,
    is_same_word,
    school_key,
    split_words,
    title_case,
)


class NormalizedResult(TypedDict):
    """Result of normalizing a value."""

    canonical: str
    confidence: float


KnownNameKind = Literal["approved", "saved", "last_season", "one_spelling"]


class KnownName(NamedTuple):
    """A name a group of spellings may already go by.

    approved: staff said the group's name is right.
    saved: any other name in a choice staff saved: what a group was renamed to or merged into, or was called before.
    last_season: what a group was called a season ago.
    one_spelling: not a group's name. Staff gave this one typed spelling another name.
    """

    name: str
    kind: KnownNameKind
    country: str = ""


# Default fuzzy matching threshold (0-100)
DEFAULT_THRESHOLD = 90

# Threshold for city typo correction (slightly lower to catch typos)
CITY_FUZZY_THRESHOLD = 85

# Threshold for school fuzzy match. The score only shortlists: is_same_school
# decides, because shared words alone score "Bacich Elementary" 88 on "Beach Elementary".
SCHOOL_FUZZY_THRESHOLD = 85


def _extract_items(values: list[str] | list[dict[str, str]]) -> list[tuple[str, str]]:
    """Extract (value, state) tuples from mixed string/dict input."""
    items: list[tuple[str, str]] = []
    for v in values:
        if isinstance(v, str):
            items.append((v, ""))
        else:
            items.append((v["value"], v.get("state", "")))
    return items


# Module-level caches for city lookup (loaded once on first use)
_CITY_LOOKUP_MULTI: dict[str, list[str]] | None = None
_CITY_LOCATION: dict[str, dict[str, str]] | None = None
_STATE_TOWNS: dict[str, dict[str, str]] | None = None

# Module-level caches for school lookup + coords (loaded once on first use)
_SCHOOL_LOOKUP: dict[str, str] | None = None
_SCHOOL_COORDS: dict[str, list[float]] | None = None
_SCHOOL_KEYS: dict[str, list[str]] | None = None
_SCHOOL_WORDS: frozenset[str] | None = None

# Module-level caches for congregation lookup + coords (loaded once on first use)
_CONGREGATION_LOOKUP: dict[str, str] | None = None
_CONGREGATION_COORDS: dict[str, list[float]] | None = None
_CONGREGATION_ENTRIES: list[tuple[str, str, set[str], list[str], bool]] | None = None


def _load_city_lookup_multi() -> dict[str, list[str]]:
    """Load multi-variant city lookup. Returns lowercase_name -> ["City, ST", ...]."""
    global _CITY_LOOKUP_MULTI
    if _CITY_LOOKUP_MULTI is not None:
        return _CITY_LOOKUP_MULTI

    data_file = files("bunking.geo_normalizer.data").joinpath("us_cities.json")
    data = json.loads(data_file.read_text())
    raw_lookup = data.get("lookup", {})

    multi: dict[str, list[str]] = {}
    for key, value in raw_lookup.items():
        if isinstance(value, list):
            multi[key] = value
        else:
            multi[key] = [value]  # old schema compat

    _CITY_LOOKUP_MULTI = multi
    return multi


def _load_city_location() -> dict[str, dict[str, str]]:
    """Load city location metadata. Returns canonical_name -> {state}."""
    global _CITY_LOCATION
    if _CITY_LOCATION is not None:
        return _CITY_LOCATION

    data_file = files("bunking.geo_normalizer.data").joinpath("us_cities.json")
    data = json.loads(data_file.read_text())
    location: dict[str, dict[str, str]] = data.get("location", {})
    _CITY_LOCATION = location
    return location


def _load_state_towns() -> dict[str, dict[str, str]]:
    """The city list by state: state code -> {lowercase name: "City, ST"}."""
    global _STATE_TOWNS
    if _STATE_TOWNS is None:
        location = _load_city_location()
        towns: dict[str, dict[str, str]] = {}
        for name, variants in _load_city_lookup_multi().items():
            for canonical in variants:
                towns.setdefault(location[canonical]["state"], {})[name] = canonical
        _STATE_TOWNS = towns
    return _STATE_TOWNS


def _load_school_lookup() -> tuple[dict[str, str], dict[str, list[float]]]:
    """Load the schools lookup and coords from the data file, with the hand-kept names over it.

    Returns a tuple of (lookup dict, coords dict).
    The lookup maps lowercase school names, other names included, to their canonical spelling.
    The coords maps canonical names to [lat, lng] pairs.
    Both are cached at module level for performance.
    """
    global _SCHOOL_LOOKUP, _SCHOOL_COORDS
    if _SCHOOL_LOOKUP is not None and _SCHOOL_COORDS is not None:
        return _SCHOOL_LOOKUP, _SCHOOL_COORDS

    data_file = files("bunking.geo_normalizer.data").joinpath("schools.json")
    data = json.loads(data_file.read_text())
    lookup: dict[str, str] = data["lookup"]
    coords: dict[str, list[float]] = data.get("coords", {})
    for name, other_names in KNOWN_SCHOOLS.items():
        lookup.update({spelling.lower(): name for spelling in (name, *other_names)})
    _SCHOOL_LOOKUP = lookup
    _SCHOOL_COORDS = coords
    return lookup, coords


def _load_school_keys() -> dict[str, list[str]]:
    """The school list by school_key: key -> lowercase names, more than one when only punctuation differs."""
    global _SCHOOL_KEYS
    if _SCHOOL_KEYS is None:
        lookup, _ = _load_school_lookup()
        keys: dict[str, list[str]] = {}
        for name in lookup:
            keys.setdefault(school_key(name), []).append(name)
        _SCHOOL_KEYS = keys
    return _SCHOOL_KEYS


def _load_school_words() -> frozenset[str]:
    """Every full word used on the school list: such a word is spelled right, so it is not a typo of another."""
    global _SCHOOL_WORDS
    if _SCHOOL_WORDS is None:
        lookup, _ = _load_school_lookup()
        _SCHOOL_WORDS = frozenset(word for name in lookup for word in split_words(name)) - SCHOOL_LEVEL_ABBREVIATIONS
    return _SCHOOL_WORDS


def _load_congregation_lookup() -> tuple[dict[str, str], dict[str, list[float]]]:
    """Load the congregations lookup and coords from the data file.

    Returns a tuple of (lookup dict, coords dict).
    The lookup maps lowercase congregation names to their canonical spelling.
    The coords maps canonical names to [lat, lng] pairs.
    Both are cached at module level for performance.
    """
    global _CONGREGATION_LOOKUP, _CONGREGATION_COORDS
    if _CONGREGATION_LOOKUP is not None and _CONGREGATION_COORDS is not None:
        return _CONGREGATION_LOOKUP, _CONGREGATION_COORDS

    data_file = files("bunking.geo_normalizer.data").joinpath("congregations.json")
    data = json.loads(data_file.read_text())
    lookup: dict[str, str] = data["lookup"]
    coords: dict[str, list[float]] = data.get("coords", {})
    _CONGREGATION_LOOKUP = lookup
    _CONGREGATION_COORDS = coords
    return lookup, coords


# City abbreviation aliases (SF -> San Francisco, CA, etc.)
CITY_ALIASES: dict[str, str] = {
    "sf": "San Francisco, CA",
    "la": "Los Angeles, CA",
    "nyc": "New York, NY",
    "ny": "New York, NY",
    "dc": "Washington, DC",
    "philly": "Philadelphia, PA",
    "chi": "Chicago, IL",
    "millbrae blvd": "Millbrae, CA",
    "la canada flt": "La Cañada Flintridge, CA",
    "west menlo park": "Menlo Park, CA",
    "ventura ca": "Ventura, CA",
}

# State suffix pattern (", CA", ", CA 94102", etc.)
STATE_SUFFIX_PATTERN = re.compile(r",\s*[A-Z]{2}(\s+\d{5}(-\d{4})?)?$", re.IGNORECASE)


# What a family writes when it has nothing to name, without its marks: "N/A", "None.", "T.B.A."
# Mirrored in frontend/src/utils/typedSchool.ts; tests/fixtures/no_answer_cases.json holds the two together.
_NO_ANSWERS = frozenset(
    {
        "",
        "dontknow",
        "na",
        "no",
        "nocongregation",
        "none",
        "noneatpresent",
        "noneatthistime",
        "nonecurrently",
        "nonerightnow",
        "noneyet",
        "noschool",
        "noschoolyet",
        "notapplicable",
        "notcurrently",
        "notinschoolyet",
        "notsure",
        "notsureyet",
        "notyet",
        "null",
        "tba",
        "tbd",
        "unknown",
    }
)
_MARKS = re.compile(r"[\W_]+")
# The browser filled the box in with the parent's address.
_EMAIL_ADDRESS = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")


def is_no_answer(value: str) -> bool:
    """The whole answer names no place: "n/a", "TBA", "?" or an e-mail address."""
    return _MARKS.sub("", value.lower()) in _NO_ANSWERS or bool(_EMAIL_ADDRESS.fullmatch(value.strip()))


def preprocess_value(value: str) -> str:
    """The answer with its whitespace tidied, or "" when it names no place."""
    return "" if not value or is_no_answer(value) else " ".join(value.split())


# States as a family may write them out
_STATE_CODES = {
    "alabama": "AL",
    "alaska": "AK",
    "arizona": "AZ",
    "arkansas": "AR",
    "california": "CA",
    "calif": "CA",
    "colorado": "CO",
    "connecticut": "CT",
    "delaware": "DE",
    "district of columbia": "DC",
    "florida": "FL",
    "georgia": "GA",
    "hawaii": "HI",
    "idaho": "ID",
    "illinois": "IL",
    "indiana": "IN",
    "iowa": "IA",
    "kansas": "KS",
    "kentucky": "KY",
    "louisiana": "LA",
    "maine": "ME",
    "maryland": "MD",
    "massachusetts": "MA",
    "michigan": "MI",
    "minnesota": "MN",
    "mississippi": "MS",
    "missouri": "MO",
    "montana": "MT",
    "nebraska": "NE",
    "nevada": "NV",
    "new hampshire": "NH",
    "new jersey": "NJ",
    "new mexico": "NM",
    "new york": "NY",
    "north carolina": "NC",
    "north dakota": "ND",
    "ohio": "OH",
    "oklahoma": "OK",
    "oregon": "OR",
    "pennsylvania": "PA",
    "puerto rico": "PR",
    "rhode island": "RI",
    "south carolina": "SC",
    "south dakota": "SD",
    "tennessee": "TN",
    "texas": "TX",
    "utah": "UT",
    "vermont": "VT",
    "virginia": "VA",
    "washington": "WA",
    "west virginia": "WV",
    "wisconsin": "WI",
    "wyoming": "WY",
}


def clean_state(state: str) -> str:
    """The state an address names: a two-letter code in capitals, or as typed when it is no US state ("England").

    Blank when the box names no place ("Please select", ".").
    """
    state = preprocess_value(state)
    bare = state.replace(".", "").lower()
    if not bare or bare in ("please select", "not applicable"):
        return ""
    return _STATE_CODES.get(bare) or (bare.upper() if len(bare) == 2 else state)


@lru_cache(maxsize=4096)  # a town the list lacks is compared with every name on it
def normalize_city_value(city: str, state: str = "") -> tuple[str, float]:
    """Normalize a city value within the state the family typed.

    Returns (canonical_name, confidence) where canonical is "City, ST" format.

    A typed state is never changed. The city list has gaps (Los Angeles
    neighborhoods, most New England towns), so a town it lacks in that state
    keeps its name and state, even where the list has the name elsewhere.
    """
    city = preprocess_value(city)
    if not city:
        return "", 0.0

    lower = city.lower()
    if lower in CITY_ALIASES:
        return CITY_ALIASES[lower], 1.0

    # Extract state from suffix if present, use as fallback
    suffix_match = STATE_SUFFIX_PATTERN.search(city)
    extracted_state = ""
    if suffix_match:
        state_match = re.search(r"[A-Z]{2}", suffix_match.group(0), re.IGNORECASE)
        if state_match:
            extracted_state = state_match.group(0).upper()
        city = STATE_SUFFIX_PATTERN.sub("", city).strip()

    if not city:
        return "", 0.0

    effective_state = clean_state(state) or extracted_state

    multi_lookup = _load_city_lookup_multi()
    # Where a town may be found: the typed state only, or everywhere without one
    if effective_state:
        towns = _load_state_towns().get(effective_state, {})
    else:
        towns = {name: variants[0] for name, variants in multi_lookup.items()}
    city_lower = city.lower()

    # Exact match
    if city_lower in towns:
        return towns[city_lower], 1.0 if effective_state else 0.9

    # A town by that name exists elsewhere, so it is not a typo of one in this state
    if city_lower in multi_lookup:
        name = multi_lookup[city_lower][0].rpartition(", ")[0]
        if name.lower() != city_lower:  # The list's other name for its own city, and this one is somewhere else
            name = title_case(city)
        return f"{name}, {effective_state}", 0.7

    # Fuzzy match against every town name. The closest one has to be in the typed state:
    # "La Crescenta, CA" is closest to La Crescent, MN, so it is not La Cresta, CA either.
    match = process.extractOne(
        city_lower,
        multi_lookup.keys(),
        scorer=fuzz.ratio,
        score_cutoff=CITY_FUZZY_THRESHOLD,
    )
    if match and match[0] in towns:
        return towns[match[0]], 0.85 if effective_state else 0.8

    # No match - unknown city
    title = title_case(city)
    if effective_state:
        return f"{title}, {effective_state}", 0.5
    # No state context: very low confidence (unknown city, can't determine region)
    return title, 0.3


_SCHOOL_GRADE_PAREN_PATTERN = re.compile(
    r"\s*\((?:"
    r"\d{1,2}(?:st|nd|rd|th)(?:\s+grade)?"  # ordinals: 1st, 2nd, 3rd, 4th...12th
    r"|K(?:indergarten)?"  # K or Kindergarten
    r"|Pre-K|TK"  # Pre-K, TK
    r"|(?:\d{1,2}(?:st|nd|rd|th)|K)-(?:\d{1,2}(?:st|nd|rd|th)|\d)"  # ranges: K-5, 3rd-5th
    r")\)$"
)

_SCHOOL_GRADE_SUFFIX_PATTERN = re.compile(r"^(.+\S)\s+\d{1,2}(?:st|nd|rd|th)(?:\s+grade)?$")


def strip_school_grade_annotation(school: str) -> str:
    """Strip grade annotations from school names.

    Handles parenthesized forms like "(2nd)", "(3rd grade)", "(K)", "(Pre-K)",
    "(K-5)", "(3rd-5th)" and suffix forms like "2nd grade", "2nd".
    Preserves names where the ordinal is part of the actual name
    (e.g., "2nd Street Elementary").
    """
    # Strip parenthesized grade annotations
    school = _SCHOOL_GRADE_PAREN_PATTERN.sub("", school)
    school = school.strip()

    # Strip suffix grade annotations (only when preceded by non-ordinal content)
    m = _SCHOOL_GRADE_SUFFIX_PATTERN.match(school)
    if m:
        school = m.group(1)

    return school


def _is_same_school(a: str, b: str) -> bool:
    return is_same_school(a, b, _load_school_words())


def normalize_school_value(school: str) -> str:
    """Normalize a single school value using canonical lookup.

    Uses a static list of California schools (from NCES data) to resolve names
    to canonical spelling. A school that is not on the list keeps its own name,
    unless every word of it reads as a small typo of a listed one.

    Grade annotations like "(2nd)" are stripped before matching to prevent
    false positives (e.g., "Highland (2nd)" matching "Leland High").
    """
    school = preprocess_value(school)
    if not school:
        return ""

    # Strip grade annotations before matching
    stripped = strip_school_grade_annotation(school)
    if not stripped:
        return ""

    lookup, _ = _load_school_lookup()
    lower = stripped.lower()

    # Exact match (case-insensitive), then again without or with the trailing word
    # "School": the list says "Berkeley High" where families write "Berkeley High School".
    for spelling in (lower, lower.removesuffix(" school"), f"{lower} school"):
        if spelling in lookup:
            return lookup[spelling]

    # Fuzzy match: the score shortlists, best first, and the word check decides.
    keys = _load_school_keys()
    shortlist = process.extract(
        school_key(stripped),
        keys.keys(),
        scorer=fuzz.token_sort_ratio,
        score_cutoff=SCHOOL_FUZZY_THRESHOLD,
        limit=None,
    )
    same = [
        (score, fuzz.ratio(lower, name), name)
        for key, score, _ in shortlist
        for name in keys[key]
        if _is_same_school(stripped, name)
    ]
    if same:
        return lookup[max(same)[2]]

    # No match - return stripped value (preserves unknown schools)
    return stripped


# Where one part of a typed synagogue answer ends and the next begins:
# "Temple Sinai (Oakland)", "Temple Sinai - Oakland", "Temple Sinai and Kehilla".
# A hyphen inside a word (Emanu-El) does not split, and neither does "or" (Or Shalom).
_ANSWER_PARTS = re.compile(r"[,;/&+()\[\]\n]|\.\s|\.$|\s-+|-+\s|--+|\s(?:and|but)\s", re.IGNORECASE)

# How families shorten the towns on the congregation list.
_TOWN_SHORT_FORMS = {"San Francisco": "sf", "Los Angeles": "la", "Redwood City": "rwc", "Walnut Creek": "wc"}


def _load_congregation_places() -> tuple[dict[str, list[float]], dict[str, dict[str, str]]]:
    """Where each listed congregation is: its [lat, lng], and its city and state."""
    data = json.loads(files("bunking.geo_normalizer.data").joinpath("congregations.json").read_text())
    return data["coords"], data["location"]


def _load_congregation_entries() -> list[tuple[str, str, set[str], list[str], bool]]:
    """Every name on the congregation list, split into words once.

    Each is (name, canonical name, words of its town, words of the name
    without the town, whether the name itself includes the town).
    """
    global _CONGREGATION_ENTRIES
    if _CONGREGATION_ENTRIES is None:
        lookup, _ = _load_congregation_lookup()
        _, location = _load_congregation_places()
        entries = []
        for name, canonical in lookup.items():
            city = location.get(canonical, {}).get("city", "")
            town = {*split_words(city)} | ({_TOWN_SHORT_FORMS[city]} if city in _TOWN_SHORT_FORMS else set())
            words = congregation_words(name)
            own_words = [word for word in words if not _is_any_word(word, town)]
            entries.append((name, canonical, town, own_words, len(own_words) < len(words)))
        _CONGREGATION_ENTRIES = entries
    return _CONGREGATION_ENTRIES


class _Named(NamedTuple):
    """A listed congregation that the whole answer names."""

    says_town: bool  # the answer has its town as well
    score: float  # how close the spelling is
    parts: frozenset[int]  # the parts of the answer that are its name
    spread: bool  # its name runs over several of them


def congregations_named(answer: str, *, town_known: bool = False) -> dict[str, _Named]:
    """The listed congregations that the whole answer names, by canonical name.

    Every part of the answer has to be the name (spelling aside), the
    congregation's own town, its kind, or common words such as "member". An
    answer that says anything more is left alone, because picking a name out of
    it guesses: it may list several synagogues or tell a story. "Beth El in San
    Diego" is therefore not Berkeley's Beth El, and "Temple Sinai and Kehilla"
    is neither.

    With town_known, a listed name with a town in it is named without the town
    too: "Temple Isaiah" names Lafayette's and Los Angeles's.
    """
    parts = [congregation_words(part) for part in _ANSWER_PARTS.split(answer)]
    # "(not a member)" is about being a member; "Not Temple Sinai" is about the synagogue.
    parts = [[] if part == ["not"] else part for part in parts]
    # By canonical name: the parts that aren't only its town, those that are its name, and how well it fits.
    to_match: dict[str, set[int]] = {}
    matched: dict[str, set[int]] = {}
    ranks: dict[str, tuple[bool, float]] = {}
    spread_over_parts: set[str] = set()
    for name, canonical, town, listed_own_words, needs_town in _load_congregation_entries():
        own_words = [[word for word in part if not _is_any_word(word, town)] for part in parts]
        names_town = own_words != parts
        # "Temple Emanu-El San Jose" is not named by an answer that leaves San Jose out.
        if needs_town and not names_town and not town_known:
            continue
        own_words = [[] if CONGREGATION_KINDS.issuperset(words) else words for words in own_words]
        to_match[canonical] = {i for i, words in enumerate(own_words) if words}
        if sorted(chain.from_iterable(own_words)) == sorted(listed_own_words):
            # A listed name with a mark inside it: "Wilshire Blvd. Temple", "Kehilla (Oakland)".
            same = to_match[canonical]
            spread_over_parts.add(canonical)
        else:
            same = {i for i in to_match[canonical] if is_same_name(own_words[i], listed_own_words)}
        if same:
            matched.setdefault(canonical, set()).update(same)
            rank = (names_town, fuzz.token_sort_ratio(answer.lower(), name))
            ranks[canonical] = max(rank, ranks.get(canonical, rank))
    return {
        canonical: _Named(*rank, frozenset(matched[canonical]), canonical in spread_over_parts)
        for canonical, rank in ranks.items()
        if matched[canonical] == to_match[canonical]
    }


def _match_congregation(answer: str) -> str | None:
    """The listed congregation that the whole answer names, or None."""
    named = congregations_named(answer)
    best = max(named, key=lambda canonical: named[canonical][:2], default=None)
    if best and not named[best].spread and len(named[best].parts) > 1:
        # "Emanu-El and Emanu-El San Jose" is two places: the first name alone is San Francisco's.
        typed_parts = _ANSWER_PARTS.split(answer)
        if any(_match_congregation(typed_parts[i]) not in (None, best) for i in named[best].parts):
            return None
    return best


def _is_any_word(word: str, options: set[str]) -> bool:
    return any(is_same_word(word, option) for option in options)


def normalize_congregation_value(congregation: str) -> str:
    """Normalize a single congregation value using the curated list.

    An answer that is not one listed congregation is returned as typed.
    """
    congregation = preprocess_value(congregation)
    if not congregation:
        return ""

    lookup, _ = _load_congregation_lookup()
    exact = lookup.get(congregation.lower())
    return exact or _match_congregation(congregation) or congregation


def _plainness(value: str, real_words: Collection[str] = ()) -> tuple[int, int, int, int, str]:
    """How a spelling sorts, plainest first."""
    words = split_words(value)
    misspelled = sum(len(word) for word in words if word not in real_words) if real_words else 0
    odd_capitals = sum(word != word.capitalize() for word in value.split())
    # Of two equal ones, the one that keeps its spaces and apostrophe
    marks = len(words) + value.count("'")
    return misspelled, sum(map(len, words)), odd_capitals, -marks, value


class _GroupNames(NamedTuple):
    """The names unlisted groups already go by, first choice first, and what they change for the others."""

    saved: list[str]
    last_season: list[str]
    held: dict[str, str]  # a listed name -> the approved name its group had before the list knew it


NO_NAMES = _GroupNames([], [], {})


def _group_names(names: Sequence[KnownName], listed: Callable[[str], str | None]) -> _GroupNames:
    """`names` without the ones the list speaks for. `listed` gives the listed name a name reads as, if any."""
    here = [known for known in names if known.kind != "one_spelling" and is_us(known.country)]
    place = {known.name: listed(known.name) for known in here}
    last_season = {known.name for known in here if known.kind == "last_season"}
    held: dict[str, str] = {}
    for name in sorted(known.name for known in here if known.kind == "approved"):
        listed_name = place[name]
        # A listed name that had campers of its own last season keeps them
        if listed_name and listed_name != name and listed_name not in last_season:
            held.setdefault(listed_name, name)
    saved = {*held.values(), *(k.name for k in here if k.kind in ("approved", "saved") and not place[k.name])}
    return _GroupNames(
        saved=sorted(saved),
        last_season=sorted(name for name in last_season if name in saved or not place[name]),
        held=held,
    )


def cluster_same_names(
    values: Sequence[str],
    threshold: int,
    *,
    key: Callable[[str], str],
    is_same: Callable[[str, str], bool],
    order: Callable[[str], tuple[int | str, ...]] = _plainness,
    conflicts: Callable[[str, str], bool] = lambda a, b: False,
    names: _GroupNames = NO_NAMES,
) -> dict[str, NormalizedResult]:
    """Group the spellings of one unlisted place under one name.

    The similarity score of the keys shortlists; is_same decides against the
    name. conflicts is asked of every member too: a name without a level must
    not bring a middle and a high school together.

    A group goes by the name staff saved for it, else last season's, else its
    first spelling in `order`. That is the plainest, because it is the one most
    likely to turn up in every season.
    """
    # Names by first choice; the last ones are this season's own
    ranks: tuple[dict[str, str], ...] = ({name: key(name) for name in names.saved}, {}, {})
    exact = {name.lower(): name for name in reversed(names.saved)}
    members: dict[str, list[str]] = {}

    def best(value: str, keys: dict[str, str]) -> tuple[str, float] | None:
        shortlist = process.extract(key(value), keys, scorer=fuzz.token_sort_ratio, score_cutoff=threshold, limit=None)
        return next(
            (
                (name, score)
                for _, score, name in shortlist
                if is_same(value, name) and not any(conflicts(value, member) for member in members.get(name, ()))
            ),
            None,
        )

    # Two names of last season stay two. One that staff's new name covers is that group's old name.
    new_names = {name: own for name, own in ranks[0].items() if name not in names.last_season}
    for name in names.last_season:
        if name.lower() not in exact and not best(name, new_names):
            ranks[1][name] = key(name)
            exact[name.lower()] = name

    result: dict[str, NormalizedResult] = {}
    for value in sorted(set(values), key=order):
        match = (exact[value.lower()], 100.0) if value.lower() in exact else None
        for keys in ranks:
            match = match or best(value, keys)
        if match is None:
            ranks[2][value] = key(value)
            match = (value, 100.0)
        members.setdefault(match[0], []).append(value)
        result[value] = NormalizedResult(canonical=match[0], confidence=match[1] / 100.0)
    return result


def split_state(town: str) -> tuple[str, str]:
    """ "Denver, CO" as its town and its US state, which is blank for any other name ("Dublin", "Toronto, ON")."""
    name, _, state = town.strip().rpartition(", ")
    return (name, state) if state.upper() in _STATE_CODES.values() else (town.strip(), "")


def _state_of(town: str) -> str:
    return town.rpartition(", ")[2] if ", " in town else ""


def normalize_cities(
    values: list[str] | list[dict[str, str]],
    names: Sequence[KnownName] = (),
) -> dict[str, NormalizedResult]:
    """Normalize city values with optional state context.

    Args:
        values: List of city names (strings) or dicts with {value, state}.
        names: What groups of spellings already go by. A town only takes one from its own state.
    """
    if not values:
        return {}

    items = _extract_items(values)

    multi_lookup = _load_city_lookup_multi()
    location = _load_city_location()
    normalized_map: dict[str, tuple[str, float]] = {}  # original -> (canonical, confidence)
    canonical_values: set[str] = set()
    unknown_values: list[str] = []

    def is_place(typed: str, canonical: str) -> bool:
        """A listed town, or a town's name in a state the list lacks it in, is not a spelling to group."""
        bare = STATE_SUFFIX_PATTERN.sub("", preprocess_value(typed)).strip().lower()
        return canonical in location or bare in multi_lookup

    def listed(name: str) -> str | None:
        canonical, _ = normalize_city_value(name)
        return canonical if is_place(name, canonical) else None

    read = {original: normalize_city_value(original, state=state) for original, state in items}
    states = {_state_of(canonical) for canonical, _ in read.values()}
    known = _group_names([known for known in names if _state_of(known.name) in states], listed)
    for original, (canonical, confidence) in read.items():
        if canonical:
            canonical = known.held.get(canonical, canonical)
            normalized_map[original] = (canonical, confidence)
            if is_place(original, canonical):
                canonical_values.add(canonical)
            else:
                unknown_values.append(canonical)

    # Only cluster unknown values, the spelling most typed ones read as first
    frequency = Counter(unknown_values)
    unknown_clusters = cluster_same_names(
        unknown_values,
        DEFAULT_THRESHOLD,
        key=str,
        is_same=lambda a, b: _state_of(a) == _state_of(b),
        order=lambda name: (-frequency[name], name),
        names=known,
    )

    result: dict[str, NormalizedResult] = {}
    for original, (canonical, confidence) in normalized_map.items():
        if canonical in canonical_values:
            result[original] = NormalizedResult(canonical=canonical, confidence=confidence)
        elif canonical in unknown_clusters:
            cluster_result = unknown_clusters[canonical]
            result[original] = NormalizedResult(
                canonical=cluster_result["canonical"],
                confidence=cluster_result["confidence"],
            )
        else:
            result[original] = NormalizedResult(canonical=canonical, confidence=confidence)

    return result


def normalize_schools(
    values: list[str] | list[dict[str, str]],
    names: Sequence[KnownName] = (),
) -> dict[str, NormalizedResult]:
    """Normalize a list of school values with optional state context.

    Uses token_sort_ratio for fuzzy matching which handles:
    - Word reordering ("Elementary School Riverside" vs "Riverside Elementary School")
    - Abbreviations ("Elem" vs "Elementary") - via fuzzy match
    - Case differences

    To prevent re-merging canonically distinct schools (e.g. "Park Day School"
    and "Mark Day School" which have token_sort_ratio ~85.7), values that matched
    distinct canonical entries in the lookup are kept separate from clustering.
    Only unknown values (no canonical match) are clustered.

    Args:
        values: List of school names (strings) or dicts with {value, state}.
        names: What groups of spellings already go by.

    Returns:
        Dict mapping original values to {canonical, confidence}
    """
    if not values:
        return {}

    items = _extract_items(values)

    lookup, _ = _load_school_lookup()

    def listed(name: str) -> str | None:
        normalized = normalize_school_value(name)
        return normalized if normalized.lower() in lookup or _is_canonical_match(normalized, lookup) else None

    known = _group_names(names, listed)

    # Step 1: Normalize each value and track which came from canonical lookup
    normalized_map: dict[str, str] = {}  # original -> normalized
    canonical_values: dict[str, str] = {}  # normalized -> canonical (from lookup)
    unknown_values: list[str] = []  # values not in canonical lookup

    for original, _state in items:
        normalized = normalize_school_value(original)
        if not normalized:
            continue
        normalized = known.held.get(normalized, normalized)
        normalized_map[original] = normalized

        # Check if this normalized value came from a canonical lookup match
        # (normalize_school_value returns the canonical name for matched schools)
        if normalized.lower() in lookup or _is_canonical_match(normalized, lookup):
            canonical_values[normalized] = normalized
        else:
            unknown_values.append(normalized)

    # Step 2: Only cluster unknown values (not in canonical lookup)
    unknown_clusters = cluster_same_names(
        unknown_values,
        SCHOOL_FUZZY_THRESHOLD,
        key=school_key,
        is_same=_is_same_school,
        conflicts=is_other_level,
        order=lambda name: _plainness(name, _load_school_words()),
        names=known,
    )

    # Step 3: Build final result
    result: dict[str, NormalizedResult] = {}
    for original, normalized in normalized_map.items():
        if normalized in canonical_values:
            # Canonical match - use directly, skip clustering
            result[original] = NormalizedResult(
                canonical=normalized,
                confidence=1.0,
            )
        elif normalized in unknown_clusters:
            # Unknown value - use clustering result
            cluster_result = unknown_clusters[normalized]
            result[original] = NormalizedResult(
                canonical=cluster_result["canonical"],
                confidence=cluster_result["confidence"],
            )

    return result


def _is_canonical_match(value: str, lookup: dict[str, str]) -> bool:
    """Check if a value is a canonical name (i.e. appears as a lookup value)."""
    return value in lookup.values()


def normalize_congregations(
    values: list[str] | list[dict[str, str]],
    names: Sequence[KnownName] = (),
) -> dict[str, NormalizedResult]:
    """Normalize a list of congregation values with optional state context.

    An answer that names a congregation on the curated list is stored under the
    listed name and is never clustered, so two listed names cannot be folded
    together. Only the other answers are clustered, among themselves, and only
    when their names match word for word ("Beth El in Aptos" with "Temple Beth
    El, Aptos, CA", never with "Beth El in San Diego").

    Args:
        values: List of congregation names (strings) or dicts with {value, state}.
        names: What groups of spellings already go by.

    Returns:
        Dict mapping original values to {canonical, confidence}
    """
    if not values:
        return {}

    lookup, _ = _load_congregation_lookup()
    listed = set(lookup.values())

    def listed_name(name: str) -> str | None:
        normalized = normalize_congregation_value(name)
        return normalized if normalized in listed else None

    known = _group_names(names, listed_name)
    normalized_map: dict[str, str] = {}
    for original, _state in _extract_items(values):
        normalized = normalize_congregation_value(original)
        if normalized:
            normalized_map[original] = known.held.get(normalized, normalized)

    unknown_clusters = cluster_same_names(
        [normalized for normalized in normalized_map.values() if normalized not in listed],
        DEFAULT_THRESHOLD,
        key=lambda name: " ".join(congregation_words(name)),
        is_same=is_same_congregation,
        names=known,
    )

    return {
        original: unknown_clusters.get(normalized) or NormalizedResult(canonical=normalized, confidence=1.0)
        for original, normalized in normalized_map.items()
    }


# What two spellings of one town abroad may differ in, capitals aside: "Tel Aviv", "tel-aviv".
_SPACES_AND_HYPHENS = re.compile(r"[\s\-\u2010-\u2015]+")
_FIRST_CHOICE: tuple[KnownNameKind, ...] = ("approved", "saved", "last_season")


def _normalize_towns_abroad(items: Sequence[dict[str, str]], names: Sequence[KnownName]) -> dict[str, NormalizedResult]:
    """Join the spellings of a town abroad. No list knows these towns, so nothing looser than the above is safe.

    The name is staff's, else last season's, else the plainest spelling. Only an approval is saved with its country, so
    a name of staff's without one counts in every country.
    """

    def town(name: str, country: str) -> tuple[str, str]:
        return country.strip().upper(), _SPACES_AND_HYPHENS.sub("", name).casefold()

    countries = {item["country"] for item in items}
    spellings: dict[tuple[str, str], list[tuple[int, str]]] = {}
    for known in names:
        if known.kind in _FIRST_CHOICE:
            rank = _FIRST_CHOICE.index(known.kind)
            anywhere = not known.country and known.kind != "last_season"
            for country in countries if anywhere else {known.country}:
                spellings.setdefault(town(known.name, country), []).append((rank, known.name))
    for item in items:
        typed = (len(_FIRST_CHOICE), " ".join(item["value"].split()))
        spellings.setdefault(town(item["value"], item["country"]), []).append(typed)

    return {
        item["value"]: NormalizedResult(
            canonical=min(
                spellings[town(item["value"], item["country"])], key=lambda known: (known[0], _plainness(known[1]))
            )[1],
            confidence=1.0,
        )
        for item in items
    }


def is_us(country: str) -> bool:
    """A blank country is taken for the US."""
    return country.strip().upper() in ("", "US", "USA", "UNITED STATES")


def normalize_values(
    category: str | GeoCategory,
    values: Sequence[str | dict[str, str]],
    names: Sequence[KnownName] = (),
) -> dict[str, NormalizedResult]:
    """Normalize values based on category.

    Args:
        category: One of "city", "school", "congregation"
        values: List of values to normalize. Each can be:
            - A plain string (backwards compatible, treated as US)
            - A dict with keys: value, state, country
        names: What groups of spellings already go by: staff's names for them, and last season's

    Returns:
        Dict mapping original values to {canonical, confidence}
    """
    # Normalize input format
    normalized_input: list[dict[str, str]] = []
    for v in values:
        if isinstance(v, str):
            normalized_input.append({"value": v, "state": "", "country": ""})
        else:
            normalized_input.append(v)

    # Split into US and non-US
    us_items: list[dict[str, str]] = []
    intl_items: list[dict[str, str]] = []
    for item in normalized_input:
        (us_items if is_us(item.get("country", "")) else intl_items).append(item)

    # Validate category early
    if category not in ("city", "school", "congregation"):
        raise ValueError(f"Unknown category: {category}")

    # An answer from abroad stays as typed (no US fuzzy matching)
    result = {
        item["value"]: NormalizedResult(canonical=item["value"], confidence=1.0)
        for item in intl_items
        if not is_no_answer(item["value"])
    }

    # US items go through category-specific matching (pass full dicts for state context)
    normalize = {"city": normalize_cities, "school": normalize_schools, "congregation": normalize_congregations}[
        category
    ]
    apart = {known.name.lower() for known in names if known.kind == "one_spelling"}
    if category == "city":
        towns = [item for item in intl_items if item["value"] in result and item["value"].lower() not in apart]
        result.update(_normalize_towns_abroad(towns, names))
    result.update(normalize([item for item in us_items if item["value"].lower() not in apart], names))
    for item in us_items:
        if item["value"].lower() in apart:
            result.update(normalize([item]))

    return result
