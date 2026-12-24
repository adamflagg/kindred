"""Word-level rules for "are these two answers the same school, or synagogue?"

A similarity score over the whole string cannot answer that. "Berkeley High
School" and "Berkeley Hall School" score above 90 because most of the letters
are the words every school shares. These helpers drop the shared words and
compare what is left, one word at a time.
"""

import re
import unicodedata
from collections.abc import Collection

from rapidfuzz import fuzz

# How alike two words must be to count as one word misspelled ("heavens"/"havens" is 92).
WORD_THRESHOLD = 85

# Below this length one letter makes a different word ("el"/"al", "bet"/"beth").
MIN_FUZZY_WORD_LENGTH = 4

_APOSTROPHES = re.compile(r"['’‘`´]")
_NOT_WORD = re.compile(r"[^a-z0-9]+")
# "a p giannini", left by "A.P. Giannini" once the dots are gone.
_SPLIT_INITIALS = re.compile(r"\b[a-z](?: [a-z]\b)+")


def split_words(text: str) -> list[str]:
    """Lowercase words with accents and punctuation removed; "A. P." becomes "ap"."""
    text = unicodedata.normalize("NFKD", _APOSTROPHES.sub("", text.lower()))
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = _NOT_WORD.sub(" ", text).strip()
    return _SPLIT_INITIALS.sub(lambda m: m.group().replace(" ", ""), text).split()


def is_same_word(a: str, b: str, real_words: Collection[str] = ()) -> bool:
    """Equal, or one a misspelling of the other. Two different words in real_words are never the same."""
    if a == b:
        return True
    if min(len(a), len(b)) < MIN_FUZZY_WORD_LENGTH or (a in real_words and b in real_words):
        return False
    # Swapped letters ("Isreal") cost the ratio twice, so they are allowed separately.
    return fuzz.ratio(a, b) >= WORD_THRESHOLD or (a[0] == b[0] and sorted(a) == sorted(b))


def is_same_name(a: Collection[str], b: Collection[str], real_words: Collection[str] = ()) -> bool:
    """Every word on each side has a partner on the other, or they differ only in spacing."""
    if not a or not b:
        return False
    if "".join(a) == "".join(b):
        return True
    return all(any(is_same_word(x, y, real_words) for y in b) for x in a) and all(
        any(is_same_word(x, y, real_words) for x in a) for y in b
    )


# Words any school can carry. "Day", "Hall", "Hill", "Academy", "Charter" and
# "Preparatory" are left out on purpose: they are what tells two schools apart.
_SCHOOL_COMMON_WORDS = frozenset({"school", "schools", "the", "of", "for", "and", "at", "in"})
_SCHOOL_LEVELS = {
    "elementary": "elementary",
    "elem": "elementary",
    "es": "elementary",
    "middle": "middle",
    "intermediate": "middle",
    "ms": "middle",
    "high": "high",
    "hs": "high",
}
SCHOOL_LEVEL_ABBREVIATIONS = frozenset({"elem", "es", "ms", "hs"})


def split_school(name: str) -> tuple[list[str], set[str]]:
    """The words that identify a school, and its level: "elementary", "junior high", "middle" and/or "high"."""
    rest: list[str] = []
    levels: set[str] = set()
    words = split_words(name)
    for i, word in enumerate(words):
        if word in {"jr", "junior", "sr", "senior"}:
            # The "Jr." in a person's name says nothing about the level.
            if word in {"jr", "junior"} and words[i + 1 : i + 2] == ["high"]:
                levels.add("junior high")
            continue
        if word == "high" and i and words[i - 1] in {"jr", "junior"}:
            continue
        level = _SCHOOL_LEVELS.get(word) or next(
            (_SCHOOL_LEVELS[known] for known in ("elementary", "middle", "intermediate") if is_same_word(word, known)),
            None,
        )
        if level:
            levels.add(level)
        elif word not in _SCHOOL_COMMON_WORDS:
            rest.append(word)
    return rest, levels


def is_same_school(a: str, b: str, real_words: Collection[str] = ()) -> bool:
    """Same identifying words, and no conflict of level (a name without one conflicts with nothing)."""
    a_words, a_levels = split_school(a)
    b_words, b_levels = split_school(b)
    if a_levels and b_levels and not a_levels & b_levels:
        return False
    return is_same_name(a_words, b_words, real_words)


def school_key(name: str) -> str:
    """A school's name without its spelling habits: "Head-Royce School" and "Head Royce" are one key."""
    words, levels = split_school(name)
    return " ".join([*words, *sorted(levels)])


# Words any synagogue can carry, and the small words around a name in a typed
# answer ("I work at Temple ..."). "am" and "or" are missing on purpose: Beth Am, Or Shalom.
_CONGREGATION_COMMON_WORDS = re.compile(
    r"congregation|temple|synagogue|shul|the|of|in|at|a|an|and|with|to|from|for|on|by|near|area"
    r"|im?|we|our|my|is|are|was|were|members?|belong|attend(?:s|ed|ing|ance)?|works?"
    r"|affiliat(?:ed|ion)|services?|sometimes|occasionally|currently|formerly|previously|part|joining|(?:pre)?school|ca|calif|california|usa"
)


def _is_common_congregation_word(word: str) -> bool:
    return bool(_CONGREGATION_COMMON_WORDS.fullmatch(word)) or any(
        is_same_word(word, common) for common in ("congregation", "temple", "synagogue")
    )


def congregation_words(name: str) -> list[str]:
    """The words that identify a synagogue, its town included when the answer gives one."""
    return [word for word in split_words(name) if not _is_common_congregation_word(word)]


def is_same_congregation(a: str, b: str) -> bool:
    return is_same_name(congregation_words(a), congregation_words(b))
