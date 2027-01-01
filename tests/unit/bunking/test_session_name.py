"""The name printed for a session: the one staff gave it, else CampMinder's. No season or program has a rule of its own."""

import pytest

from bunking.session_name import shown_name


@pytest.mark.parametrize(
    ("short", "tiny", "shown"),
    [
        ("Session Two", "Two", ("Session Two", "Two")),
        ("Session Two", "", ("Session Two", "Session Two")),
        ("", "Two", ("Session 2", "Two")),
        ("Session 2", "", ("Session 2", "Session 2")),
        ("", "", ("Session 2", "Session 2")),
    ],
)
def test_the_name_staff_gave_wins(short: str, tiny: str, shown: tuple[str, str]) -> None:
    got = [shown_name("Session 2", form, short_name=short, tiny_name=tiny) for form in ("short", "tiny")]
    assert tuple(got) == shown


@pytest.mark.parametrize(
    "name",
    [
        "All-Gender Cabin-Session 2 (7th & 8th grades)",
        "Surf `n` Turf Quest",
        "Women's Weekend (3 nights)",
        "Family Camp 1: Memorial Day Weekend",
    ],
)
def test_no_program_has_a_name_made_up_for_it(name: str) -> None:
    for form in ("short", "tiny"):
        assert shown_name(name, form, short_name="", tiny_name="") == name
