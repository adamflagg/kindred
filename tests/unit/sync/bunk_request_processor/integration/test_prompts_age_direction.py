"""#1401 regression guard: prompt files use the structured age_direction field.

Each of the 4 prompts that can emit age_preference requests must:
  (a) mention the `age_direction` field, AND
  (b) NOT contain old-shape phrases (target_name = "older"/"younger"/"unclear" or
      age_preference "older"/"younger") that would re-introduce the
      target_name-overload bug class, AND
  (c) say that the camper's own age or grade makes no age_preference at all, AND
  (d) say that any other grade is compared with the camper's own, which gives the direction.

`parse_not_bunk_with.txt` is excluded — it forbids age_preference output entirely.
"""

import re
from pathlib import Path

import pytest

from bunking.sync.bunk_request_processor.prompts.loader import clear_cache, format_prompt

REPO_ROOT = Path(__file__).resolve().parents[5]
PROMPTS_DIR = REPO_ROOT / "config" / "prompts"

AGE_PREF_PROMPTS = [
    "parse_bunk_with.txt",
    "parse_request.txt",
    "parse_bunking_notes.txt",
    "parse_internal_notes.txt",
]

OLD_SHAPE_PATTERNS = [
    re.compile(r"target_name\s*[:=]?\s*['\"]older['\"]", re.IGNORECASE),
    re.compile(r"target_name\s*[:=]?\s*['\"]younger['\"]", re.IGNORECASE),
    re.compile(r"target_name\s*[:=]?\s*['\"]unclear['\"]", re.IGNORECASE),
    re.compile(r"age_preference\s*[:=]?\s*['\"]older['\"]", re.IGNORECASE),
    re.compile(r"age_preference\s*[:=]?\s*['\"]younger['\"]", re.IGNORECASE),
]


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_mentions_age_direction(prompt_name: str) -> None:
    """Each age_preference-emitting prompt must instruct the AI on the age_direction field."""
    path = PROMPTS_DIR / prompt_name
    text = path.read_text()
    assert "age_direction" in text, (
        f"{prompt_name} must mention the age_direction field — otherwise the AI will "
        f"fall back to overloading target_name with direction values."
    )


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_does_not_contain_old_shape(prompt_name: str) -> None:
    """No prompt may carry the legacy target_name='older'/'younger'/'unclear' overload."""
    path = PROMPTS_DIR / prompt_name
    text = path.read_text()
    for pattern in OLD_SHAPE_PATTERNS:
        match = pattern.search(text)
        assert match is None, (
            f"{prompt_name} contains deprecated old-shape phrase {match.group()!r} — "
            f"this was the bug class age_direction was introduced to eliminate (#1401)."
        )


# What the form's own two answers already say: a wish for the camper's own age or grade is no wish
# for older or younger kids, so it makes no request.
NO_REQUEST_WORDINGS = [
    "own age",
    "own grade",
    "similar age",
    '"6th graders" for a 6th grader',
    '"5th/6th/7th" for a 6th grader',
    "who a named person is",
    "younger or older",
    "cabin or unit",
]


def _rendered(prompt_name: str) -> str:
    clear_cache()
    return format_prompt(prompt_name.removesuffix(".txt"), requester_info="Grade: 5\n", request_text="Own grade")


def _rules(prompt_name: str) -> str:
    """The shared age rules as the model gets them, each run of white space made one space."""
    rules = _rendered(prompt_name).partition("=== AGE PREFERENCE RULES ===")[2].partition("\n===")[0]
    return re.sub(r"\s+", " ", rules)


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_says_own_age_or_grade_makes_no_age_preference(prompt_name: str) -> None:
    rules = _rules(prompt_name)
    no_request = rules.partition("NO age_preference request")[2]
    for wording in NO_REQUEST_WORDINGS:
        assert wording in no_request, f"{prompt_name} must list {wording!r} as making no age_preference"


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_gives_same_age_or_older_a_direction(prompt_name: str) -> None:
    rules = _rules(prompt_name)
    assert re.search(r'"same age or older".*"older"', rules)
    assert re.search(r'"same age or younger".*"younger"', rules)


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_turns_a_not_round_both_ways(prompt_name: str) -> None:
    """With only "not with older kids" listed, the live model sometimes read "not with younger kids" as younger."""
    direction = _rules(prompt_name).partition("NO age_preference request")[0]
    assert re.search(
        r'"not with younger kids", "no younger", [^;]*"no 5th graders" for a 6th grader -> "older"', direction
    )
    assert re.search(
        r'"not with older kids", "no older", [^;]*"no 7th graders" for a 6th grader -> "younger"', direction
    )
    assert 'was the oldest and does not want that again -> "older"' in direction
    assert 'was the youngest and does not want that again -> "younger"' in direction


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_compares_another_grade_with_the_campers_own(prompt_name: str) -> None:
    """A grade that is not only the camper's own is a direction, alone or beside the camper's own."""
    direction = _rules(prompt_name).partition("NO age_preference request")[0]
    assert "compare it with the camper's Grade" in direction
    assert 'For a 6th grader "7th graders" and "6th/7th" are "older"; "5th graders" and "5th/6th" are "younger"' in (
        direction
    )


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_does_not_guess_when_the_campers_grade_is_not_known(prompt_name: str) -> None:
    """Grade is blank, or 0 (kindergarten and "no grade" are both stored as 0): staff read the answer."""
    unreadable = _rules(prompt_name).partition("Leave age_direction null ONLY")[2]
    assert "Grade is missing, 0 or below" in unreadable


def test_internal_notes_example_compares_the_grades() -> None:
    example = _rendered("parse_internal_notes.txt").partition('Input: "Bunk with 5th/6th" for a 6th grader')[2]
    assert example.lstrip().startswith('Output: 1 age_preference request with age_direction="younger"')


@pytest.mark.parametrize("prompt_name", AGE_PREF_PROMPTS)
def test_prompt_does_not_teach_a_null_direction_as_a_normal_answer(prompt_name: str) -> None:
    """Null is for a wish that is there but cannot be read, never for "no direction"."""
    text = _rendered(prompt_name)
    assert "undirected" not in text.lower()
    assert "age_direction=null" not in text
