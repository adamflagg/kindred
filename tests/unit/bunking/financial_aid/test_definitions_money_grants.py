"""Slice 3's numbered notes (campership slice 3 back-end PR-B2, ask 4; clean spec §4.8): Money › To place, Money ›
Sources and Grants. Each new text is PENDING OWNER (owner question 4)."""

from __future__ import annotations

import re

from bunking.financial_aid.definitions import BY_KEY, SURFACES


def _text(key: str) -> str:
    definition = BY_KEY.get(key)
    assert definition is not None, key
    return definition.text


def test_slice_3s_three_surfaces_number_their_notes_in_this_order() -> None:
    assert SURFACES.get("money-to-place") == (
        "not_yet_in_campminder",
        "to_place_suggestion",
        "placement_tick",
        "posted",
    )
    # Who-pays spec §6 (PR 3): Money › Funders carries the approved mock's three notes (money-funders-reorg.html).
    assert SURFACES.get("money-sources") == ("who_pays", "group_and_label", "lines_this_season")
    # Final audit: the Register's five columns (Expected was cut, so its note goes); the Ledger names its Outside grants.
    assert SURFACES.get("grants") == (
        "register_amount",
        "register_offsets",
        "register_stands",
        "register_cancelled",
        "register_not_counted",
    )
    assert SURFACES.get("money-ledger") == ("in_campminder_net", "outside_grants_ledger")


def test_the_ledger_and_register_notes_say_what_the_mock_says() -> None:
    # Final UX (owner 10-09, star 5 and design-language section 12): the Ledger's notes are the mock's shorter words.
    # The tie-out line (client side) now carries the gap's causes, so the note only points at it.
    assert _text("in_campminder_net") == (
        "In CampMinder (net): the family's live camp-aid lines this season, after any reclassifying, net of "
        "reversals. It isn't Posted; the tie-out line shows the gap."
    )
    # Who-pays spec §6: "not classified" is "nobody has decided who pays" now; the column still holds those lines.
    assert _text("outside_grants_ledger") == (
        "Outside grants: every other funder's lines, net of reversals, including lines nobody has decided who pays "
        "yet. Outside money is never Posted."
    )
    assert "never typed" in _text("register_cancelled")


def test_the_grants_notes_are_the_final_mocks_five_short_notes() -> None:
    """Final UX (owner 10-09, star 5; design-language section 12; money-grants.html): five short notes. The long unnumbered
    sentence under the table is gone (its words are notes 4 and 5), and Counted became Not counted (star 17). These
    keys are on no other surface (SURFACES lists them under grants alone), so no other page's notes change."""
    assert _text("register_amount") == (
        "Amount: the grant line's net in CampMinder, or a commitment's amount. Outside money: never in Remaining or "
        "Posted."
    )
    assert _text("register_offsets") == (
        "Aid request it offsets: the camper's request, by session, and the round the grant lowers; \"applied \u00b7 no "
        'request fits" when the family applied but none of its requests fits; or "didn\'t apply". A never-applied '
        "household's line goes to a camper only when it has one eligible camper."
    )
    assert _text("register_stands") == (
        'Where it stands: "\u2713 in CM" once a CampMinder line carries it; "Committed \u00b7 not in CM" while only '
        "entered by hand."
    )
    assert _text("register_cancelled") == (
        "Cancelled (\u2298 before a name): from the camper's enrollment, never typed. A posted grant still counts "
        "until CampMinder reverses it."
    )
    assert _text("register_not_counted") == (
        "Not counted (a grey italic amount): a reversed line, a line waiting for its camper, or a commitment whose "
        "camper cancelled. Every other line counts, a didn't-apply family's household line included."
    )
    assert BY_KEY["register_not_counted"].term == "Not counted"
    owners = [s for s, keys in SURFACES.items() if any(k.startswith("register_") for k in keys)]
    assert owners == ["grants"]
    assert len(SURFACES["grants"]) <= 6  # design-language section 12: six notes at most


def test_funders_notes_are_the_approved_mocks_three() -> None:
    """Who-pays spec §6 (PR 3; money-funders-reorg.html): Money › Funders' three notes. The old four (Funder with "No
    funder yet", the per-description incentive flag, Reporting group, Lines this season) described fields the new
    model drops. The camp is named by the {camp} placeholder, filled from branding when served."""
    assert _text("who_pays") == (
        "Who pays: {camp}'s own aid programs, an outside funder, or Not aid. It is the one thing decided per "
        "CampMinder line; whether it counts as aid, toward the budget, and lowers awards all follow from it."
    )
    assert _text("group_and_label") == (
        "Program group and Label: set once on the funder; its line names follow. The label is for Development's "
        "report only."
    )
    assert _text("lines_this_season") == (
        "Lines this season: live CampMinder lines and their net; reversed lines are left out."
    )
    owners = [s for s, keys in SURFACES.items() if {"who_pays", "group_and_label", "lines_this_season"} & set(keys)]
    assert owners == ["money-sources"]
    for gone in ("funder", "incentive", "reporting_group", "source_lines"):
        assert gone not in BY_KEY, gone


def test_the_pays_last_help_says_pays_last() -> None:
    """Who-pays spec §5: the funder's "Pays last" (the screen's word for pays_after_camp_aid)."""
    definition = BY_KEY["last_dollar"]
    assert definition.term == "Pays last"
    assert "{camp} awards first" in definition.text
    assert "full-cost" not in definition.text


def test_to_place_notes_say_what_the_final_mock_says() -> None:
    """Final UX (owner 10-09, star 5; design-language section 12): Money > To place's notes are the mock's shorter words.
    The meanings are unchanged: D151's figure, D12/D16's suggestion and D146/D152's placement check. These keys are on
    no other surface (SURFACES lists them under money-to-place alone), so no other page's notes change."""
    assert _text("not_yet_in_campminder") == (
        "Not yet in CampMinder: what a request still lacks there: its locked total plus decided rounds waiting for "
        "Posted, less camp aid already placed on it."
    )
    assert _text("to_place_suggestion") == (
        "Suggestion: the dashboard's proposed placement or split, with its evidence. It counts toward nothing until "
        "a person confirms it, and never picks between equal matches."
    )
    assert _text("placement_tick") == (
        "Placing checks Posted: on the rounds the money covers in full, oldest first. If pricing changed since the "
        "posting, the money is placed and Posted is checked by hand."
    )
    surfaces_with = [s for s, keys in SURFACES.items() if "placement_tick" in keys or "to_place_suggestion" in keys]
    assert surfaces_with == ["money-to-place"]
    assert len(SURFACES["money-to-place"]) <= 6  # design-language section 12: six notes at most


def test_no_note_says_tick_or_awaiting_tonights_sync() -> None:
    """Owner text item 30: staff check Posted, never tick it; and V1's "pending" replaced "awaiting tonight's sync"."""
    for key, definition in BY_KEY.items():
        words = f"{definition.term} {definition.text}"
        assert not re.search(r"\b(un-?)?tick(ed|s|ing)?\b", words, re.IGNORECASE), key
        assert "awaiting tonight" not in words, key


def test_expected_is_never_a_grant_and_a_season_counts_no_commitment() -> None:
    assert "never a grant" in _text("expected_grant")  # D56
    assert "commitment not yet in CampMinder are left out" in _text("grantor_season")  # owner question 3's default


def test_expected_clears_on_a_line_or_an_open_commitment() -> None:
    """expected_grants clears on a line of the source family (a reversed one too) or an open hand-entered commitment."""
    text = _text("expected_grant")
    assert (
        "It clears itself when a line or an open commitment arrives (a reversed line counts: the application was answered)."
        in text
    )


def test_in_campminder_net_names_money_funders_where_sources_were_folded_in() -> None:
    """Owner Q2 (10-08): Money › Sources folded into Money › Funders, so the note never names the old tab.

    The final-UX rewording (10-09, star 5) dropped the tab's name altogether: "after any reclassifying" says it
    in the mock's shorter words, so only the absence of the retired name is still pinned.
    """
    text = BY_KEY["in_campminder_net"].text
    assert "Money › Sources" not in text
