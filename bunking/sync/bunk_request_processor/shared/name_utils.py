"""Name parsing and normalization utilities."""

import re
import unicodedata
from itertools import pairwise
from typing import NamedTuple

import jellyfish


class ParsedName(NamedTuple):
    """Parsed name components."""

    first: str
    last: str
    is_complete: bool


# Leading enumeration tokens that parents and the AI sometimes leave on names.
# Stripped before parsing so a numbered list ("1. Emma Wilson") resolves the
# same as a bare name.
#
# Matched forms:
#   - digit/letter + terminator + whitespace: `1.`, `2)`, `10.`, `a.`, `b)`
#   - bracketed enumeration: `(1)`, `[3]`, also half-bracket forms like `1]`
#   - bullet markers: `* `, `- `
#
# Known limitation: also matches single-letter+dot initials like `J. Smith`,
# stripping them to just "Smith". A 2026-04-27 scan of production target_name
# data found zero such inputs, so this is theoretical
# only. If parents start submitting initial-style names, tighten the digit/letter
# branch to digits-only.
_ENUMERATION_PREFIX_RE = re.compile(r"^\s*(?:[\(\[]?[\dA-Za-z]+[\.\)\]]|[-*])\s+")


def parse_name(name: str) -> ParsedName:
    """Parse name into (first, last, is_complete). Handles middle names."""
    if not name:
        return ParsedName("", "", False)
    cleaned = _ENUMERATION_PREFIX_RE.sub("", name.strip())
    parts = cleaned.split()
    if len(parts) < 2:
        return ParsedName(parts[0] if parts else "", "", False)
    return ParsedName(parts[0], parts[-1], True)


def split_last_name_words(last_name: str) -> list[str]:
    """Split a last name into words on spaces and hyphens.

    Examples:
        "Zapata" -> ["zapata"]
        "Quesada Zapata" -> ["quesada", "zapata"]
        "Thistlewood-Igwe" -> ["thistlewood", "igwe"]
        "De La Cruz" -> ["de", "la", "cruz"]
    """
    return [w.lower() for w in re.split(r"[\s-]+", last_name.strip()) if w]


def _normalize_last_name(name: str) -> str:
    """Normalize last name for fuzzy comparison.

    Collapses Mc/Mac prefix spacing, removes apostrophes, lowercases.
    """
    name = re.sub(r"\b(Mc|Mac)\s+", r"\1", name, flags=re.IGNORECASE)
    name = name.replace("'", "")
    return name.lower()


def last_name_jw_raw_score(search_last: str, db_last: str) -> float:
    """Compute best JW similarity between two last names.

    Applies normalization (Mc/Mac prefix, apostrophes, case) then JW, plus
    hyphen-split parts for compound names. Returns float in [0.0, 1.0].
    """
    norm_search = _normalize_last_name(search_last)
    norm_db = _normalize_last_name(db_last)

    best = jellyfish.jaro_winkler_similarity(norm_search, norm_db)

    for part in search_last.split("-"):
        if part:
            best = max(best, jellyfish.jaro_winkler_similarity(_normalize_last_name(part), norm_db))

    for part in db_last.split("-"):
        if part:
            best = max(best, jellyfish.jaro_winkler_similarity(norm_search, _normalize_last_name(part)))

    return best


def last_name_matches(search_last: str, db_last: str, threshold: float = 0.90) -> bool:
    """Check if a searched last name matches a database last name.

    Handles compound/hyphenated last names by checking if the searched
    words form a suffix of the database words, then falls back to
    Jaro-Winkler fuzzy matching for near-misses.

    Examples:
        ("Zapata", "Quesada Zapata") -> True (suffix match)
        ("Igwe", "Thistlewood-Igwe") -> True (suffix match)
        ("Cruz", "De La Cruz") -> True (suffix match)
        ("Kiefer", "Kieffer") -> True (Jaro-Winkler fuzzy)
        ("O'Brian", "O'Brien") -> True (normalized + Jaro-Winkler)
        ("Mc Cabe", "McCabe") -> True (normalized exact)
        ("Smith", "Goldsmith") -> False (not word-based)

    Args:
        search_last: The last name being searched for
        db_last: The last name from the database
        threshold: Jaro-Winkler similarity threshold (default 0.90)

    Returns:
        True if search_last matches db_last (exact, suffix, or fuzzy)
    """
    search_words = split_last_name_words(search_last)
    db_words = split_last_name_words(db_last)

    if not search_words or not db_words:
        return False

    # Exact match (all words match)
    if search_words == db_words:
        return True

    # Suffix match: search words are the final words of db
    if len(search_words) <= len(db_words):
        suffix = db_words[-len(search_words) :]
        if search_words == suffix:
            return True

    # Normalized exact match (collapse prefixes, remove apostrophes)
    if _normalize_last_name(search_last) == _normalize_last_name(db_last):
        return True

    # Jaro-Winkler fuzzy match on normalized forms (including hyphen-split parts)
    return last_name_jw_raw_score(search_last, db_last) >= threshold


def normalize_name(name: str) -> str:
    """Normalize name for matching.

    1. Strip leading/trailing whitespace
    2. Convert to lowercase
    3. Collapse multiple whitespace into single spaces
    4. Remove common punctuation: . , ' " ( )

    Note: Hyphens are preserved (not in monolith's removal regex).

    Args:
        name: The name to normalize

    Returns:
        Normalized name string
    """
    # Collapse whitespace and lowercase (handles strip + split + join in one)
    name = " ".join(name.strip().lower().split())
    # Remove common punctuation: . , ' " ( )
    name = re.sub(r'[.,\'"()]', "", name)
    return name


# What joins the parts of one name: "Mary-Kate", "D'Angelo", "J.J.". Not a slash: "N/A" is no name.
_NAME_JOINERS = "-\u2010\u2011'\u2018\u2019\u02bc`."
_JOINERS_RE = re.compile(f"[{re.escape(_NAME_JOINERS)}]")
_PLAIN_LETTERS = str.maketrans({"\u00f8": "o", "\u0142": "l", "\u0111": "d", "\u00e6": "ae"})  # no accent to take off
_NOT_APPLICABLE_RE = re.compile(r"n\W*a\W*")
_OTHER_PUNCTUATION_RE = re.compile(rf"[^\w\s{re.escape(_NAME_JOINERS)}]")
# Side by side these are a sentence, not a name in two words: "as her" is not Asher, "a very" not Avery.
_SMALL_WORD_RE = re.compile(
    r"a|an|the|and|or|but|if|so|as|at|by|for|from|in|into|of|off|on|out|over|to|up|with|no|not"
    r"|i|me|my|we|us|our|you|your|he|him|his|she|her|it|its|they|them|their|this|that|these|those|who"
    r"|am|is|are|was|were|be|been|do|does|did|has|have|had|can|could|may|might|will|would|shall|should"
    r"|all|any|both|each|one|some|same|other|such|more|most|very|too|just|only|even|ever|also|then|than"
    r"|there|here|when|where|how|now|got|get|go|good|well"
    r"|s|t|m|d|ll|re|ve"  # what an apostrophe leaves: "there's a" is not Theresa
)


def _fold(text: str) -> str:
    """Lowercase, without accents, and with " | " for all punctuation but what joins a name."""
    bare = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return _OTHER_PUNCTUATION_RE.sub(" | ", bare.lower().translate(_PLAIN_LETTERS))


def is_name_in_text(name: str, text: str) -> bool:
    """Whether any part of the name stands in the text as a whole word, however either side punctuates it.

    "Mary-Kate" is found in "Mary Kate" and "Marykate", "Anais" in "Anaïs", "J.J." in "JJ" and "J J", and the other
    way round. A part of one letter proves nothing by itself ("a", "I"), so initials count only side by side.
    Words with only a space between them are read as one name too ("Mary Ann" for "Maryann"), unless all are small
    words. One that is not is enough, so that "So Yeon" is still found for "Soyeon".
    """
    folded_name, folded_text = _fold(name).replace("|", " ").strip(), _fold(text)
    words = _JOINERS_RE.sub(" ", folded_text).split()  # the "|" stays: a name does not run across it
    if _NOT_APPLICABLE_RE.fullmatch(folded_name):
        return folded_name in words  # "N/A" is no name, but "Na" may be one
    written = {*words, *(_JOINERS_RE.sub("", token) for token in folded_text.split())}
    for size in (2, 3):
        for i in range(len(words) - size + 1):
            pieces = words[i : i + size]
            run = "".join(pieces)
            # Initials, or a name: too long to be "as a" read as "Asa"
            if len(run) == size or (len(run) > 4 and not all(map(_SMALL_WORD_RE.fullmatch, pieces))):
                written.add(run)
    for token in (*folded_name.split(), folded_name):
        parts = _JOINERS_RE.sub(" ", token).split()
        joined = "".join(parts)
        if len(joined) > 1 and (joined in written or any(len(part) > 1 and part in written for part in parts)):
            return True
    return False


def spellings(text: str) -> tuple[str, str]:
    """The text folded to words between spaces, once with what joins a name as a space and once without it.

    So " mary kate " and " marykate " are both found in "Mary-Kate". Punctuation and a new line are a "|" between words.
    """
    folded = " | ".join(_fold(line) for line in text.splitlines())
    apart, together = (" ".join(_JOINERS_RE.sub(gap, folded).split()) for gap in (" ", ""))
    return f" {apart} ", f" {together} "


def stand_side_by_side(first: str, last: str, text: str) -> bool:
    """Whether the text says `last` only right after `first`, on one line and with nothing but a space between.

    A comma, "and", a slash or a new line makes two names of them, and so does a `last` that also stands by itself.
    """
    one, two = (_fold(name).strip(_NAME_JOINERS + " ") for name in (first, last))
    together = False
    for line in text.splitlines():
        words = [word for word in _fold(line).split(" ") if word]
        for before, word in pairwise(["", *words]):
            if word.rstrip(_NAME_JOINERS) != two:  # "Voss." ends a sentence
                continue
            if before.lstrip(_NAME_JOINERS) != one:
                return False
            together = True
    return together
