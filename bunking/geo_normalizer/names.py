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


_POSSESSIVE_S = re.compile(r"(?<=[^\W\d_]['’])S\b")


def title_case(name: str) -> str:
    """`str.title` takes the s after an apostrophe for a word of its own: "Children'S". O'Farrell keeps its capital."""
    return _POSSESSIVE_S.sub("s", name.title())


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
    # Two letters more is another name ("chapin"/"champion"), unless they are an ending ("homeschooled").
    if abs(len(a) - len(b)) > 1 and not (a.startswith(b) or b.startswith(a)):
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
# "Highschool". Not "preschool" or "homeschool", which are words of their own.
_JOINED_SCHOOL = re.compile(r"\b(day|elementary|middle|high)school\b", re.IGNORECASE)


def split_school(name: str) -> tuple[list[str], set[str]]:
    """The words that identify a school, and its level: "elementary", "junior high", "middle" and/or "high"."""
    rest: list[str] = []
    levels: set[str] = set()
    words = split_words(_JOINED_SCHOOL.sub(r"\1 school", name))
    for i, word in enumerate(words):
        if word in {"junior", "senior"} and words[i + 1 : i + 2] == ["school"]:
            # "Mayfield Junior School" and "Mayfield Senior School" are two schools.
            rest.append(word)
            continue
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
        elif word not in _SCHOOL_COMMON_WORDS and not is_same_word(word, "school"):
            rest.append(word)
    return rest, levels


def is_other_level(a: str, b: str) -> bool:
    """One is, say, a middle school and the other a high school. A name without a level conflicts with nothing."""
    a_levels, b_levels = split_school(a)[1], split_school(b)[1]
    return bool(a_levels and b_levels and not a_levels & b_levels)


def is_same_school(a: str, b: str, real_words: Collection[str] = ()) -> bool:
    """Same identifying words, and no conflict of level."""
    return not is_other_level(a, b) and is_same_name(split_school(a)[0], split_school(b)[0], real_words)


def school_key(name: str) -> str:
    """A school's name without its spelling habits: "Head-Royce School" and "Head Royce" are one key."""
    words, levels = split_school(name)
    return " ".join([*words, *sorted(levels)])


# Words any synagogue can carry, and the small words around a name in a typed
# answer ("I work at Temple ..."). "am" and "or" are missing on purpose: Beth Am, Or Shalom.
_CONGREGATION_COMMON_WORDS = re.compile(
    r"congregation|temple|synagogue|shul|the|of|in|at|a|an|and|with|to|from|for|on|by|near|area"
    r"|im?|we|our|my|is|are|was|were|members?|belong|attend(?:s|ed|ing|ance)?|works?"
    r"|affiliat(?:ed|ion)|services?|sometimes|occasionally|currently|formerly|previously|part|joining|(?:pre)?school|religious|ca|calif|california|usa"
    r"|past|lapsed|recently|joined|last|month|this|year"  # "(joined last month)"
    r"|\d{5}"  # a ZIP code
)


# The kind of synagogue it is. Beside a name it adds nothing ("Kehilla (Renewal)"); inside
# one it can be part of it, so it is not a common word ("Quillfeather Reform Congregation").
CONGREGATION_KINDS = frozenset(
    {"conservative", "masorti", "reform", "orthodox", "reconstructionist", "renewal"},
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
