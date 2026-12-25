"""Requests › Form intake's notes (PR 3; the approved mock's Audit item 8, and the adult aid form mock v2's five): each
opens with its bold term."""

from __future__ import annotations

from bunking.financial_aid.definitions import BY_KEY, SURFACES


def test_form_intake_shows_five_notes_in_the_mocks_order() -> None:
    keys = SURFACES["requests-form-intake"]
    assert keys == (
        "intake_form_asked",
        "intake_became",
        "intake_campminder_aid",
        "intake_needs_a_look",
        "intake_responses_to_link",
    )
    # B3 (owner 2026-12-08): the columns are On the aid form and Sessions, and every note is in plain words.
    assert [BY_KEY[k].term for k in keys] == [
        "On the aid form",
        "Sessions",
        "CampMinder aid",
        "Needs a look",
        "Responses to link",
    ]
    for key in keys:
        note = BY_KEY[key]
        assert note.text.startswith(f"{note.term}:")


def test_the_needs_a_look_note_says_what_the_filter_counts() -> None:
    text = BY_KEY["intake_needs_a_look"].text
    for words in ("What to do", "no request behind it", "unclear"):
        assert words in text
    assert "shown, never counted" in BY_KEY["intake_campminder_aid"].text


# B3 (owner 2026-12-08): "this is too much lingo". No note says these words; the guide's glossary is not the page's.
JARGON = ("reg. ask", "Became", "Form asked", "bucket", "covers", "status 2")


def test_no_note_uses_the_old_lingo() -> None:
    for key in SURFACES["requests-form-intake"]:
        for word in JARGON:
            assert word not in BY_KEY[key].text, (key, word)


def test_the_sessions_note_says_what_each_mark_means() -> None:
    text = BY_KEY["intake_became"].text
    # B4 ruling 3 (owner 2026-12-08): a waitlisted session is no longer listed, so "WL waitlisted" left this list.
    for words in ("✓ enrolled", "✕ cancelled", "only while"):
        assert words in text


def test_the_sessions_note_says_a_waitlisted_session_does_not_show() -> None:
    """B4 ruling 3 (owner 2026-12-08): the request on a waitlisted session stays and is not flagged, so Sessions no
    longer lists it; the note must not promise a WL mark. Ruling 6: a weekend the family's request covers reads
    "family request"."""
    text = BY_KEY["intake_became"].text
    assert "WL" not in text
    assert "A waitlisted or cancelled session shows" not in text
    assert "a waitlisted one doesn't show" in text
    assert '"family request"' in text


def test_the_needs_a_look_note_says_a_reviewed_session_with_no_request_leaves() -> None:
    """Owner 2026-12-08 (gap rows): Mark Reviewed applies to a session with no request; it comes back only when the
    facts change."""
    look = BY_KEY["intake_needs_a_look"].text
    assert "a session with no request no one has marked reviewed" in look


def test_the_adult_aid_form_reads_in_the_notes() -> None:
    """Adult aid form mock v2: On the aid form names the chip, Sessions counts adults, Needs a look gains the deleted
    and second-after-a-decision responses, and Responses to link says when the dashboard links one on its own."""
    assert '"adult aid form" marks the Google form' in BY_KEY["intake_form_asked"].text
    assert "it prices that adult's own request" in BY_KEY["intake_form_asked"].text
    assert "camper or adult" in BY_KEY["intake_became"].text
    look = BY_KEY["intake_needs_a_look"].text
    assert "deleted in Google, unlinked" in look
    assert "sent again after a decision" in look
    link = BY_KEY["intake_responses_to_link"].text
    for words in ("could not tie to one person", "exactly one registered person", "name, birthdate and email"):
        assert words in link


def test_the_needs_a_look_note_names_the_left_session_and_the_missing_cancel_reason() -> None:
    """B3 (owner 2026-12-08): a request still open on a session the camper left, and a CampMinder cancellation that
    still needs its reason, are in Needs a look; the note says so in plain words."""
    look = BY_KEY["intake_needs_a_look"].text
    assert "a session they left" in look
    assert "cancelled in CampMinder" in look
    assert "reason" in look


def test_the_notes_say_each_camper_needs_their_own_form() -> None:
    """Owner 2026-12-09 ("each child needs their own form, basically ... summer and tbm be per camper, not family"): the
    notes no longer say a household's form covers its campers. Family Camp stays the family's."""
    asked = BY_KEY["intake_form_asked"].text
    assert "the family filed the form, but it doesn't list this camper" not in asked
    assert "Each child needs their own aid form for summer and B*Mitzvah; Family Camp is the family's." in asked
    assert "the camper has no aid form of their own for that kind of program; a sibling's form never counts" in asked
    sessions = BY_KEY["intake_became"].text
    # A Family Camp request made from registration is the family's: the household's form, not a camper's own.
    assert "because the camper's own aid form (for Family Camp, the family's) doesn't list the session" in sessions
    look = BY_KEY["intake_needs_a_look"].text
    assert "only in a kind of program they have their own aid form for" in look


def test_the_notes_say_a_family_camp_camper_is_on_the_familys_form() -> None:
    """Owner 2026-12-09 ("reword the family's form piece"): a Family Camp camper whose household filed the Family Camp
    form reads "On the family's form", not "Not on the form"; "Not on the form" stays for summer and B*Mitzvah."""
    asked = BY_KEY["intake_form_asked"].text
    assert (
        '"On the family\'s form": the camper is at Family Camp and their household filed the Family Camp form.' in asked
    )
    assert "the camper has no aid form of their own for that kind of program; a sibling's form never counts" in asked


def test_no_note_says_a_request_comes_from_an_amount_entered_at_registration() -> None:
    """Owner 2026-12-25: it never does; the amount is a signal in What to do."""
    for key in ("intake_became", "intake_needs_a_look"):
        assert "registration" not in BY_KEY[key].text, key
