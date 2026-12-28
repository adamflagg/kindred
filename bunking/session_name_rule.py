"""The rule that used to name every session: a short and a tiny name read off CampMinder's own.

Staff type the names now (`bunking/session_names.py`). The rule stays for seasons up to `LAST_RULE_SEASON` only: it is
what the one-time fill stores for them, and what a page prints until that fill has run. After it, delete this module,
`frontend/src/utils/sessionNameRule.ts` and the fixture both run (`tests/fixtures/session_name_cases.json`).

A straight copy of the TypeScript rule, which says why each program reads as it does.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from typing import Final, Literal

LAST_RULE_SEASON: Final = 2027

Form = Literal["short", "tiny"]
_Render = Callable[[str], str]

_LEADING_YEAR: Final = re.compile(r"^20[0-9]{2}\s+")

# A weekend that never took a number, and the 2017-2019 ones that took theirs later: (short, tiny).
_NAMED_WEEKENDS: Final[Mapping[str, tuple[str, str]]] = {
    "Spring Family Camp": ("Family Camp 1", "FC1"),
    "Keshet LGBTQ Family Camp": ("Family Camp 2", "FC2"),
    "Summer Family Camp": ("Family Camp 3", "FC3"),
    "Fall Family Camp I": ("Family Camp 4", "FC4"),
    "Fall Family Camp II": ("Family Camp 5", "FC5"),
    "Fall Family Camp III": ("Family Camp 6", "FC6"),
    "Winter Family Camp": ("Winter Family Camp", "WFC"),
    "JFAM Winter Family Camp": ("Winter Family Camp", "WFC"),
    "Ready, Set, Camp": ("Ready, Set, Camp", "RSC"),
    "Spring Family Retreat": ("Spring Family Retreat", "Spring FR"),
}
_QUEST_TINY: Final[Mapping[str, str]] = {
    "northwestcanadaquest": "NW Canada",
    "questh20": "H20",
    "rockandriverquest": "Rock & River",
    "sierraslamquest": "Sierra Slam",
    "surfnturfquest": "Surf n Turf",
    "tasteofquest": "Taste Quest",
    "womenofthewildquest": "WotW",
}
_TEEN_TINY: Final[Mapping[str, str]] = {
    "counselorintraining": "CIT",
    "specialistintraining": "SIT",
    "teenleadershipinstitute": "TLI",
    "teenwinterretreat": "TWR",
}
_ADULT_TINY: Final[Mapping[str, str]] = {"women's weekend": "WW", "men's weekend": "MW"}


def without_year(name: str) -> str:
    """The name without the year CampMinder put in front of one season's weekends ("2021 Family Camp 6")."""
    return _LEADING_YEAR.sub("", name.strip())


def _raw(name: str) -> str:
    return name


def _before_colon(name: str) -> str:
    return name.split(":")[0].strip() or name.strip()


def _adult_title(name: str) -> str:
    return re.sub(r"\s*\([^()]*\)\s*$", "", name.strip().split(":")[0].strip()).strip()


def _key(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", _adult_title(name).lower())


# -- camp ----------------------------------------------------------------------------------------------------------------


def _taste_tiny(name: str) -> str:
    cohort = re.search(r"\s([0-9]{1,2})\s*$", name)
    return f"Taste {cohort[1]}" if cohort else "Taste"


def _camp_tiny(name: str) -> str:
    if "taste" in name.lower():
        return _taste_tiny(name)
    if session := re.search(r"Session\s*([0-9]+[a-z]?)", name, re.IGNORECASE):
        return f"S{session[1]}"
    number = re.search(r"[0-9]+[a-z]?", name)
    return number[0] if number else name.split(" ")[0]


def _ag_short(name: str) -> str:
    if not re.search(r"gender|\bag[\s-]", name, re.IGNORECASE):
        return name
    session = re.search(r"session\s*(\w+)", name, re.IGNORECASE)
    grades = re.search(r"([0-9]+)\w*\s*[-–&]\s*([0-9]+)\w*\s*grades?\b", name, re.IGNORECASE)
    return " ".join(["AG", *([session[1]] if session else []), *([f"({grades[1]}-{grades[2]})"] if grades else [])])


def _ag_tiny(name: str) -> str:
    if "taste" in name.lower():
        return _taste_tiny(name)
    session = re.search(r"session\s*(\w+)", name, re.IGNORECASE)
    return f"AG {session[1]}" if session else "AG"


# -- weekends ------------------------------------------------------------------------------------------------------------


def _weekend_short(name: str) -> str:
    named = _NAMED_WEEKENDS.get(name.strip())
    return named[0] if named else _before_colon(name)


def _weekend_tiny(name: str) -> str:
    if named := _NAMED_WEEKENDS.get(name.strip()):
        return named[1]
    # An apostrophe sits inside a word; every other mark parts two.
    identity = re.sub(r"['’]", "", _before_colon(without_year(name)))
    words = re.sub(r"[\W_]+", " ", identity).split()
    if len(words) < 2 or not words[-1].isdigit():
        return _before_colon(name)
    letters = [w[0] for w in words[:-1] if w.lower() != "jfam"] or [w[0] for w in words[:-1]]
    return ("".join(letters) + words[-1]).upper()


def _adult_tiny(name: str) -> str:
    return _ADULT_TINY.get(_adult_title(name).replace("’", "'").lower(), _before_colon(name))


def _adult_reg(rule: _Render) -> _Render:
    """An adults-only registration reads as its weekend plus "Adults"."""

    def render(name: str) -> str:
        weekend = re.sub(r"^\s*adult reg:\s*", "", name, flags=re.IGNORECASE).strip()
        if ":" not in weekend:
            weekend = re.sub(r"\s*\(([^()]+)\)\s*$", r": \1", weekend)
        return f"{rule(weekend)} Adults"

    return render


# -- the rest ------------------------------------------------------------------------------------------------------------


def _region(name: str) -> tuple[str, str] | None:
    """The region the cohort after the dash names, else the first one named anywhere."""
    named = re.search(r"[-–]\s*(east bay|san francisco)\b", name, re.IGNORECASE) or re.search(
        r"(east bay|san francisco)", name, re.IGNORECASE
    )
    if named is None:
        return None
    return ("EB", "East Bay") if named[1].lower() == "east bay" else ("SF", "San Francisco")


def _bmitzvah(name: str) -> tuple[str, str] | None:
    year, region = re.search(r"\byear\s*([12])\b", name, re.IGNORECASE), _region(name)
    return (f"B*Mitzvah Y{year[1]} {region[1]}", f"BM{year[1]} {region[0]}") if year and region else None


def _bmitzvah_short(name: str) -> str:
    found = _bmitzvah(name)
    return found[0] if found else name


def _bmitzvah_tiny(name: str) -> str:
    found = _bmitzvah(name)
    return found[1] if found else _before_colon(name)


def _hebrew_short(name: str) -> str:
    found = re.match(
        r"^\s*(hebrew\s+[0-9]+)\s*[-–]\s*(mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)days?\s+at\s+"
        r"([0-9]{1,2}(?::[0-9]{2})?\s*[ap]m)\b",
        name,
        re.IGNORECASE,
    )
    return f"{found[1]} · {found[2][:3].capitalize()} {found[3]}" if found else name


def _hebrew_tiny(name: str) -> str:
    number = re.match(r"^\s*hebrew\s+([0-9]+)", name, re.IGNORECASE)
    return f"Heb {number[1]}" if number else _before_colon(name)


def _school_short(name: str) -> str:
    region = _region(name)
    return f"Family School {region[0]}" if region else name


def _school_tiny(name: str) -> str:
    region = _region(name)
    return f"TFS {region[0]}" if region else _before_colon(name)


def _other_tiny(name: str) -> str:
    key = _key(name)
    if key in ("staffkids", "staffkidsatcamp"):
        return "Staff Kids"
    if key == "goldrush":
        return "Gold Rush"
    return "Board" if re.search(r"(^|\s)board$", _adult_title(name), re.IGNORECASE) else _before_colon(name)


_CAMP: Final[tuple[_Render, _Render]] = (_raw, _camp_tiny)
_TEEN: Final[tuple[_Render, _Render]] = (_raw, lambda name: _TEEN_TINY.get(_key(name), name.strip()))
_RULES: Final[Mapping[str, tuple[_Render, _Render]]] = {
    "ag": (_ag_short, _ag_tiny),
    "quest": (lambda name: name.replace("`n`", "n"), lambda name: _QUEST_TINY.get(_key(name), _before_colon(name))),
    "scit": _TEEN,
    "tli": _TEEN,
    "teen": _TEEN,
    "bmitzvah": (_bmitzvah_short, _bmitzvah_tiny),
    "hebrew": (_hebrew_short, _hebrew_tiny),
    "school": (_school_short, _school_tiny),
    "other": (_raw, _other_tiny),
    "family": (_weekend_short, _weekend_tiny),
    "family_adult": (_adult_reg(_weekend_short), _adult_reg(_weekend_tiny)),
    "adult": (_adult_title, _adult_tiny),
}


def rule_name(name: str, session_type: str, form: Form) -> str:
    """The name the rule gives a session. An empty name stays empty."""
    if not name:
        return ""
    short, tiny = _RULES.get(session_type, _CAMP)
    return short(name) if form == "short" else tiny(name)
