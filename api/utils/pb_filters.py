"""Utilities for safely building PocketBase filter strings."""

from typing import Final

MAX_WORDS: Final = 4
MAX_WORD_LENGTH: Final = 40


def pb_escape(value: str) -> str:
    """Escape a value for safe interpolation into PocketBase filter strings.

    PocketBase filter syntax uses single and double quotes for string literals.
    This function escapes characters that could break out of a quoted context.

    Usage:
        filter = f'name = "{pb_escape(user_input)}"'
    """
    value = value.replace("\\", "\\\\")
    value = value.replace('"', '\\"')
    value = value.replace("'", "\\'")
    return value


def words_of(typed: str) -> list[str]:
    """The words typed in a name search, less the quotes round one, so a name copied from a list (Theodore "Teddy"
    Winterbourne) finds its person, and less %: it is PocketBase's wildcard, and a word of it alone would match nearly
    everything. Only the first few words: PocketBase refuses a long filter."""
    words = [word for part in typed.replace("%", "").split() if (word := part.strip('"“”'))]
    return [word[:MAX_WORD_LENGTH] for word in words[:MAX_WORDS]]


def named_filter(word: str, person: str = "") -> str:
    """One word typed in a search is somewhere in a person's first name, nickname or last name. `person` is the way to
    the person from the rows that are searched, as in "person."."""
    fields = ("first_name", "preferred_name", "last_name")
    return "(" + " || ".join(f"{person}{field} ~ '{pb_escape(word)}'" for field in fields) + ")"
