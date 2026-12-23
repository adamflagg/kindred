"""Reports › Development's notes (Reports back end, Part B; clean spec §4.8, §5.7, §5.10, §5.11; D87–D94, D99,
D101, D103, D142): development's signed meanings, on its own surface."""

from __future__ import annotations

from bunking.financial_aid.definitions import BY_KEY, SURFACES


def test_the_development_surface_lists_its_six_notes_in_order() -> None:
    """Final design (owner 10-09: at most six notes): Budget, Need, Total Awards, Who counts, First-time, and
    Past seasons, which was As reported until those seasons were rebuilt (owner ruling 2026-10-29, HX-2 C)."""
    assert SURFACES["reports-development"] == (
        "dev_budget",
        "need",
        "total_awards_granted",
        "dev_recipients",
        "first_time",
        "past_seasons",
    )


def test_each_note_leads_with_the_words_the_mock_does() -> None:
    assert [BY_KEY[k].term for k in SURFACES["reports-development"]] == [
        "Budget",
        "Need and Total Requests",
        "Total Awards Granted",
        "Who counts",
        "First-time",
        "Past seasons",
    ]


def test_budget_is_the_first_board_passed_figure() -> None:
    text = BY_KEY["dev_budget"].text
    assert "as the board first passed it; a later revision doesn't move it" in text
    assert "A past or as-reported season shows the figure finance typed." in text


def test_total_awards_granted_is_all_money_never_relabelled_awarded() -> None:
    """D87, §5.6: "Awarded" and "Total Awards Granted" are never relabelled as each other."""
    note = BY_KEY["total_awards_granted"]
    assert (note.term, note.spec) == ("Total Awards Granted", "§5.7")
    assert "plus every outside grant" in note.text
    assert "Average award = Total ÷ Grants/Awards" in note.text
    assert "awarded" not in note.term.lower()


def test_need_counts_live_requests_of_campers_who_attended_at_most_the_sessions_cost() -> None:
    """D91, 29b, Rule M: the highest round's ask plus earlier-round awards, at most the session's cost."""
    text = BY_KEY["need"].text
    assert "for each live request of a camper who attended" in text
    assert (
        "the highest, over the rounds it asked in, of that round's ask plus the camp's awards "
        "in the rounds before it, at most its session's cost"
    ) in text
    assert "the latest ask" not in text
    assert "% of need met = money received, up to need, ÷ need." in text
    assert "left out" in text  # outside grants are left out of need
    assert "never capped" not in text


def test_who_counts_folds_in_teens_gender_and_household_level_grants() -> None:
    """D89, D92-D94, D142, D103 in one note: attended and got money from any source, applied or not."""
    assert {"D89", "D92", "D93", "D94", "D103", "D142"} <= set(BY_KEY["dev_recipients"].rulings)
    text = BY_KEY["dev_recipients"].text
    assert "attended an aid-eligible session and got money from any source, applied or not" in text
    assert "Weekend counts families" in text
    assert "Teens are 13–17 on their first day" in text
    assert "Gender Identity" in text
    assert "only when the household has one eligible camper" in text


def test_first_time_note_carries_appeals() -> None:
    text = BY_KEY["first_time"].text
    assert "unless a grantor defines it" in text
    assert "Appeals: a Round 2 or later ask from a camper who attended" in text


def test_past_seasons_says_where_a_rebuilt_column_comes_from() -> None:
    """Owner ruling 2026-10-29 (HX-2 C): 2025 and earlier are rebuilt from their own sources, no longer as reported."""
    text = BY_KEY["past_seasons"].text
    assert (
        "2025 and earlier are rebuilt from that season's Campership sheet (the camp's awards) and CampMinder "
        "(outside grants)" in text
    )
    assert "backfill" not in text
    assert "with care" not in text  # their basis is no longer in doubt


def test_past_seasons_says_the_average_is_the_camps_awards_alone() -> None:
    """The stored count is this camp's own awards, so dividing the all-money total by it would overstate the average."""
    text = BY_KEY["past_seasons"].text
    assert "Their Grants/Awards count the camp's awards only, so their Average award leaves outside grants out" in text


def test_past_seasons_says_its_age_lines_come_from_that_seasons_campership_sheet() -> None:
    """Owner ruling 2026-10-16 (CS-AGES25): a past season's age lines count its Campership sheet, and are blank until
    it is loaded; the note under the table is the one place staff read why."""
    assert "age lines count that season's Campership sheet, blank until it is loaded" in BY_KEY["past_seasons"].text


def test_past_seasons_still_says_what_an_as_reported_2026_is() -> None:
    text = BY_KEY["past_seasons"].text
    assert "2026 as reported is the figures already sent to funders, typed once" in text
    assert "may count the camp's own aid only" in text


def test_total_awards_granted_says_a_match_fund_is_the_camps_own_money_under_the_funds_name() -> None:
    """N5: the match fund's part of Round 1 is the camp's money, shown under the fund's name, and counted as incentive
    when the fund is."""
    text = BY_KEY["total_awards_granted"].text
    assert (
        "a camp match fund's part of Round 1 is the camp's own money, shown under the fund's name and counted as "
        "incentive when the fund is"
    ) in text
