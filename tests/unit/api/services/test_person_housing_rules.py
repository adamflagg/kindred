"""The adult-weekend cabin attribution rule (adult camper journey).

Every case here is one the 2026-09-16 prod snapshot actually contains.
Fixtures are fictional; only the SHAPE of the dates mirrors the real weekends.
"""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

from api.services.person_housing_rules import (
    ADULT_WEEKEND_CABIN_FIELD_CM_IDS,
    LIVE_HOUSING_FROM_YEAR,
    AdultWeekend,
    AttributedCabin,
    CabinValue,
    adult_weekends_from_rows,
    attribute_adult_cabins,
    enrolled_sessions_by_year,
    last_year_session_cm_ids,
    live_cabins_for_year,
    named_adult_cabins,
    overlay_live_cabins,
    parse_instant,
    pick_year_cabin,
    weekend_last_day_ends,
)
from bunking.session_lineage import LineageRow, SessionLineages

OLD_FIELD = 212997  # Adult Weekend Program Cabin, 2022-23
NEW_FIELD = 223823  # Reportable Family Camp Cabin, 2022+
WW = 1001  # a Women's-Weekend-shaped session (fictional id)
DD = 1002  # a fall-retreat-shaped session (fictional id)


def _at(text: str) -> datetime:
    """A UTC instant from 'YYYY-MM-DDTHH:MM'."""
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


def _value(year: int, raw: str, written: str | None, field: int = NEW_FIELD) -> CabinValue:
    return CabinValue(year=year, field_cm_id=field, raw=raw, written_at=_at(written) if written else None)


def _weekend(year: int, session_cm_id: int, last_day: str) -> AdultWeekend:
    """`last_day` is the session's end date, stored as midnight Pacific of that day."""
    ends = weekend_last_day_ends(f"{last_day} 07:00:00.000Z")
    assert ends is not None
    return AdultWeekend(year=year, session_cm_id=session_cm_id, last_day_ends=ends)


def _no_codes(raw: str, year: int) -> tuple[str, ...]:
    return ()


class TestParsing:
    def test_campminder_seven_digit_fractions_parse(self) -> None:
        assert parse_instant("2022-10-20T06:04:03.8176448+00:00") == datetime(2022, 10, 20, 6, 4, 3, 817644, tzinfo=UTC)

    def test_pocketbase_dates_parse(self) -> None:
        assert parse_instant("2025-10-19 07:00:00.000Z") == datetime(2025, 10, 19, 7, tzinfo=UTC)

    def test_blank_and_garbage_are_unknown_not_errors(self) -> None:
        assert parse_instant("") is None
        assert parse_instant("   ") is None
        assert parse_instant("not a date") is None

    def test_a_naive_value_is_read_as_utc(self) -> None:
        assert parse_instant("2022-09-15") == datetime(2022, 9, 15, tzinfo=UTC)

    def test_the_weekend_is_over_24h_after_its_last_day_stamp(self) -> None:
        assert weekend_last_day_ends("2022-10-02 07:00:00.000Z") == datetime(2022, 10, 3, 7, tzinfo=UTC)

    def test_an_unreadable_end_date_has_no_end(self) -> None:
        assert weekend_last_day_ends("") is None


class TestAllowlist:
    def test_only_the_two_cabin_fields(self) -> None:
        """The allowlist. Widening this is how Race, financial aid and the
        salary-bearing `20XX History` staff fields would reach the wire."""
        assert ADULT_WEEKEND_CABIN_FIELD_CM_IDS == (212997, 223823)


class TestOneWeekend:
    def test_a_single_value_labels_the_weekend(self) -> None:
        out = attribute_adult_cabins(
            [_value(2024, "River F", "2024-10-10T18:00")], [_weekend(2024, WW, "2024-10-20")], _no_codes
        )
        assert out == [AttributedCabin(year=2024, session_cm_id=WW, cabin_name="River F", cabin_name_raw="River F")]

    def test_the_name_is_the_raw_string_trimmed_never_the_present_unit_name(self) -> None:
        """Owner ruling 2026-09-22: as recorded that year. Resolving to a
        renamed unit changes nothing about the label, and inner spacing
        survives (housing_lookup_key: it is significant)."""

        def renamed(raw: str, year: int) -> tuple[str, ...]:
            return ("wawona",)

        out = attribute_adult_cabins(
            [_value(2022, "  Golden Triangle -  Doctor's House ", "2022-09-15T12:00", OLD_FIELD)],
            [_weekend(2022, WW, "2022-10-02")],
            renamed,
        )
        assert out[0].cabin_name == "Golden Triangle -  Doctor's House"
        assert out[0].cabin_name_raw == "  Golden Triangle -  Doctor's House "

    def test_the_same_text_in_both_fields_collapses_to_one(self) -> None:
        out = attribute_adult_cabins(
            [_value(2023, "Ridge C", "2023-10-16T12:00", OLD_FIELD), _value(2023, " ridge c", "2023-10-16T12:00")],
            [_weekend(2023, WW, "2023-10-22")],
            _no_codes,
        )
        assert len(out) == 1

    def test_two_spellings_of_one_unit_collapse_to_the_later_write(self) -> None:
        def same_unit(raw: str, year: int) -> tuple[str, ...]:
            return ("tenaya-1",)

        out = attribute_adult_cabins(
            [
                _value(2022, "Golden Triangle -Tenaya 1", "2022-09-14T12:00", OLD_FIELD),
                _value(2022, "Golden Triangle - Tenaya 1", "2022-09-15T12:00"),
            ],
            [_weekend(2022, WW, "2022-10-02")],
            same_unit,
        )
        assert [c.cabin_name for c in out] == ["Golden Triangle - Tenaya 1"]

    def test_a_value_written_after_the_weekend_loses_to_one_written_before(self) -> None:
        """The 2022-10-19 mis-key, measured on the prod snapshot: the real
        September cabin, plus a value typed in the D&D batch 17 days after
        her only weekend ended."""
        out = attribute_adult_cabins(
            [_value(2022, "River H", "2022-09-15T12:00", OLD_FIELD), _value(2022, "River C", "2022-10-19T19:01")],
            [_weekend(2022, WW, "2022-10-02")],
            _no_codes,
        )
        assert [c.cabin_name for c in out] == ["River H"]

    def test_the_latest_value_written_before_the_weekend_wins(self) -> None:
        """The 2023 re-assignment: Sep 19, then Oct 10, weekend ends Oct 15."""
        out = attribute_adult_cabins(
            [
                _value(2023, "Health Center - Upstairs 1", "2023-09-19T12:00", OLD_FIELD),
                _value(2023, "Golden Triangle - Tenaya 3", "2023-10-10T12:00"),
            ],
            [_weekend(2023, WW, "2023-10-15")],
            _no_codes,
        )
        assert [c.cabin_name for c in out] == ["Golden Triangle - Tenaya 3"]

    def test_a_value_written_during_the_last_day_still_counts_as_before(self) -> None:
        """end 2023-10-15 07:00Z + 24h = 2023-10-16 07:00Z; 06:59Z is still the last day."""
        out = attribute_adult_cabins(
            [_value(2023, "Early", "2023-09-01T12:00", OLD_FIELD), _value(2023, "Last day", "2023-10-16T06:59")],
            [_weekend(2023, WW, "2023-10-15")],
            _no_codes,
        )
        assert [c.cabin_name for c in out] == ["Last day"]

    def test_a_lone_late_edit_is_still_the_answer(self) -> None:
        """Very rare among single values. The Go ingest treats one weekend as certain."""
        out = attribute_adult_cabins(
            [_value(2023, "Ridge B", "2023-11-02T12:00")], [_weekend(2023, WW, "2023-10-15")], _no_codes
        )
        assert [c.cabin_name for c in out] == ["Ridge B"]

    def test_two_places_written_at_the_same_instant_is_no_cabin(self) -> None:
        out = attribute_adult_cabins(
            [_value(2024, "River A", "2024-10-10T12:00", OLD_FIELD), _value(2024, "River B", "2024-10-10T12:00")],
            [_weekend(2024, WW, "2024-10-20")],
            _no_codes,
        )
        assert out == []

    def test_an_undated_value_counts_as_the_earliest_write(self) -> None:
        out = attribute_adult_cabins(
            [_value(2024, "Undated", None, OLD_FIELD), _value(2024, "Dated", "2024-10-01T12:00")],
            [_weekend(2024, WW, "2024-10-20")],
            _no_codes,
        )
        assert [c.cabin_name for c in out] == ["Dated"]


class TestTwoWeekends:
    def test_a_value_written_between_them_belongs_to_the_second(self) -> None:
        """Most of the measured cases. The first weekend's value was
        overwritten, so a blank there is the honest answer."""
        out = attribute_adult_cabins(
            [_value(2024, "Tioga 4", "2024-10-21T12:00")],
            [_weekend(2024, DD, "2024-04-28"), _weekend(2024, WW, "2024-10-27")],
            _no_codes,
        )
        assert out == [AttributedCabin(year=2024, session_cm_id=WW, cabin_name="Tioga 4", cabin_name_raw="Tioga 4")]

    def test_one_value_per_field_labels_both_weekends(self) -> None:
        """The two 2022 women: 212997 written before WW, 223823 before D&D."""
        out = attribute_adult_cabins(
            [_value(2022, "Ridge L", "2022-09-15T12:00", OLD_FIELD), _value(2022, "River H", "2022-10-24T12:00")],
            [_weekend(2022, WW, "2022-10-02"), _weekend(2022, DD, "2022-10-30")],
            _no_codes,
        )
        assert {(c.session_cm_id, c.cabin_name) for c in out} == {(WW, "Ridge L"), (DD, "River H")}

    def test_a_value_written_before_both_belongs_to_the_first(self) -> None:
        """2025 Grown-Ups Offline + D&D — owner ruling 2026-09-22."""
        out = attribute_adult_cabins(
            [_value(2025, "El Cap", "2025-10-06T12:00")],
            [_weekend(2025, WW, "2025-10-12"), _weekend(2025, DD, "2025-10-26")],
            _no_codes,
        )
        assert [(c.session_cm_id, c.cabin_name) for c in out] == [(WW, "El Cap")]

    def test_a_value_written_after_every_weekend_belongs_to_the_last(self) -> None:
        out = attribute_adult_cabins(
            [_value(2025, "Late", "2025-12-01T12:00")],
            [_weekend(2025, WW, "2025-10-12"), _weekend(2025, DD, "2025-10-26")],
            _no_codes,
        )
        assert [(c.session_cm_id, c.cabin_name) for c in out] == [(DD, "Late")]

    def test_weekends_order_by_when_they_end_not_by_input_order(self) -> None:
        out = attribute_adult_cabins(
            [_value(2024, "Tioga 4", "2024-10-21T12:00")],
            [_weekend(2024, WW, "2024-10-27"), _weekend(2024, DD, "2024-04-28")],
            _no_codes,
        )
        assert [c.session_cm_id for c in out] == [WW]

    def test_a_weekend_listed_twice_counts_once(self) -> None:
        out = attribute_adult_cabins(
            [_value(2024, "River F", "2024-10-10T12:00")],
            [_weekend(2024, WW, "2024-10-20"), _weekend(2024, WW, "2024-10-20")],
            _no_codes,
        )
        assert len(out) == 1

    def test_the_same_place_written_before_each_of_two_weekends_labels_both(self) -> None:
        """PR1 review fix (2026-09-22, controller ruling): collapsing same-place
        values BEFORE assigning them to weekends kept only the later write, so
        the earlier weekend lost a value it genuinely had. Collapsing must
        happen PER WEEKEND, after assignment: one cabin string written once before WW
        ends and again (a different field) before DD ends is two separate
        answers, one per weekend, not one collapsed answer for whichever
        weekend the later write lands in."""
        out = attribute_adult_cabins(
            [_value(2022, "River H", "2022-09-15T12:00", OLD_FIELD), _value(2022, "River H", "2022-10-24T12:00")],
            [_weekend(2022, WW, "2022-10-02"), _weekend(2022, DD, "2022-10-30")],
            _no_codes,
        )
        assert {(c.session_cm_id, c.cabin_name) for c in out} == {(WW, "River H"), (DD, "River H")}

    def test_three_weekends_each_take_their_own_value(self) -> None:
        """Already passes under both the old and new order -- included as a
        regression guard alongside the two-weekend fix above, since three
        weekends is the shape most likely to expose an off-by-one in the
        per-weekend pool split."""
        au = 1003  # a third adult-weekend-shaped session (fictional id)
        out = attribute_adult_cabins(
            [
                _value(2022, "Ridge A", "2022-08-01T12:00"),
                _value(2022, "Ridge B", "2022-09-01T12:00"),
                _value(2022, "Ridge C", "2022-10-01T12:00"),
            ],
            [
                _weekend(2022, WW, "2022-08-10"),
                _weekend(2022, DD, "2022-09-10"),
                _weekend(2022, au, "2022-10-10"),
            ],
            _no_codes,
        )
        assert {(c.session_cm_id, c.cabin_name) for c in out} == {
            (WW, "Ridge A"),
            (DD, "Ridge B"),
            (au, "Ridge C"),
        }


class TestScope:
    def test_a_year_with_no_enrolled_weekend_gets_nothing(self) -> None:
        """A cancelled enrollment is never passed in as a weekend, even with a cabin on file."""
        assert attribute_adult_cabins([_value(2023, "Ridge H", "2023-10-16T12:00")], [], _no_codes) == []

    def test_a_weekend_with_no_value_gets_nothing(self) -> None:
        assert attribute_adult_cabins([], [_weekend(2026, WW, "2026-10-18")], _no_codes) == []

    def test_values_only_attribute_within_their_own_year(self) -> None:
        assert (
            attribute_adult_cabins(
                [_value(2023, "Ridge A", "2023-10-01T12:00")], [_weekend(2024, WW, "2024-10-20")], _no_codes
            )
            == []
        )

    def test_a_blank_value_is_ignored(self) -> None:
        assert (
            attribute_adult_cabins(
                [_value(2024, "   ", "2024-10-01T12:00")], [_weekend(2024, WW, "2024-10-20")], _no_codes
            )
            == []
        )

    def test_output_is_ordered_by_year_then_weekend(self) -> None:
        out = attribute_adult_cabins(
            [
                _value(2025, "B", "2025-10-01T12:00"),
                _value(2023, "A", "2023-10-01T12:00"),
            ],
            [_weekend(2025, WW, "2025-10-19"), _weekend(2023, WW, "2023-10-15")],
            _no_codes,
        )
        assert [c.year for c in out] == [2023, 2025]


class TestPickYearCabin:
    """kindred#2767: the roster card shows ONE last-year cabin per guest.

    Attribution can give a guest two cabins in one season (one guest had two
    enrolled adult weekends in 2025). The ruling: prefer the weekend that
    shares this board's session_cm_id -- CampMinder reuses a program's id
    every season -- else the latest-ending weekend.
    """

    def _cabin(self, year: int, session_cm_id: int, name: str) -> AttributedCabin:
        return AttributedCabin(year=year, session_cm_id=session_cm_id, cabin_name=name, cabin_name_raw=name)

    def test_the_only_cabin_that_year_is_the_answer(self) -> None:
        weekends = [_weekend(2025, WW, "2025-10-19")]
        picked = pick_year_cabin([self._cabin(2025, WW, "Ridge A")], weekends, year=2025, prefer_session_cm_id=DD)
        assert picked is not None
        assert picked.cabin_name == "Ridge A"

    def test_another_years_cabin_is_never_the_answer(self) -> None:
        weekends = [_weekend(2024, WW, "2024-10-20")]
        assert pick_year_cabin([self._cabin(2024, WW, "Ridge A")], weekends, year=2025, prefer_session_cm_id=WW) is None

    def test_nothing_attributed_is_no_answer(self) -> None:
        assert pick_year_cabin([], [], year=2025, prefer_session_cm_id=WW) is None

    def test_two_cabins_prefer_this_boards_own_program(self) -> None:
        # WW ends AFTER DD here, so the preference is doing the work, not the
        # latest-ending fallback.
        weekends = [_weekend(2025, DD, "2025-10-12"), _weekend(2025, WW, "2025-10-19")]
        cabins = [self._cabin(2025, DD, "Lake B"), self._cabin(2025, WW, "Ridge A")]
        picked = pick_year_cabin(cabins, weekends, year=2025, prefer_session_cm_id=DD)
        assert picked is not None
        assert picked.cabin_name == "Lake B"

    def test_two_cabins_neither_this_program_takes_the_latest_ending_weekend(self) -> None:
        other = 1003
        weekends = [_weekend(2025, WW, "2025-10-19"), _weekend(2025, DD, "2025-10-26")]
        # Listed latest-first on purpose, so input order cannot be the tiebreak.
        cabins = [self._cabin(2025, DD, "Lake B"), self._cabin(2025, WW, "Ridge A")]
        picked = pick_year_cabin(list(reversed(cabins)), weekends, year=2025, prefer_session_cm_id=other)
        assert picked is not None
        assert picked.cabin_name == "Lake B"


def _fc(year: int, cm_id: int, start: str) -> SimpleNamespace:
    """A fictional Family Camp session (the weekend runs three nights)."""
    return SimpleNamespace(
        year=year, cm_id=cm_id, name=f"Weekend {cm_id}", session_type="family", start_date=start, end_date=start
    )


class TestLastYearSessionCmIds:
    """The board session's lineage in last season: the ids `pick_year_cabin` should prefer."""

    def test_a_renumbered_weekend_reads_the_same_number_last_year(self) -> None:
        sessions = [
            _fc(2026, 9100001, "2026-06-05"),
            _fc(2026, 9100002, "2026-06-12"),
            _fc(2027, 9100011, "2027-06-04"),
        ]
        rows = [
            LineageRow(2026, 9100001, "FC1"),
            LineageRow(2026, 9100002, "FC2"),
            LineageRow(2027, 9100011, "FC1"),
        ]
        lineages = SessionLineages(rows, sessions)
        assert last_year_session_cm_ids(lineages, board_year=2027, board_cm_id=9100011, season=2026) == frozenset(
            {9100001}
        )

    def test_a_kept_id_inherits(self) -> None:
        sessions = [_fc(2026, 9100001, "2026-06-05"), _fc(2027, 9100001, "2027-06-04")]
        lineages = SessionLineages([], sessions)
        assert last_year_session_cm_ids(lineages, board_year=2027, board_cm_id=9100001, season=2026) == frozenset(
            {9100001}
        )

    def test_parts_are_all_preferred(self) -> None:
        sessions = [
            _fc(2026, 9100001, "2026-06-05"),
            _fc(2026, 9100002, "2026-06-12"),
            _fc(2027, 9100011, "2027-06-04"),
        ]
        rows = [
            LineageRow(2026, 9100001, "FC1", role="part"),
            LineageRow(2026, 9100002, "FC1", role="part"),
            LineageRow(2027, 9100011, "FC1"),
        ]
        lineages = SessionLineages(rows, sessions)
        assert last_year_session_cm_ids(lineages, board_year=2027, board_cm_id=9100011, season=2026) == frozenset(
            {9100001, 9100002}
        )

    def test_a_board_that_is_not_a_lineage_has_no_answer(self) -> None:
        hebrew = SimpleNamespace(
            year=2027,
            cm_id=9100090,
            name="Other",
            session_type="hebrew",
            start_date="2027-06-04",
            end_date="2027-06-05",
        )
        lineages = SessionLineages([], [hebrew])
        assert last_year_session_cm_ids(lineages, board_year=2027, board_cm_id=9100090, season=2026) is None
        assert last_year_session_cm_ids(None, board_year=2027, board_cm_id=9100090, season=2026) is None

    def test_a_board_filed_a_season_late_reads_its_own_prior_run(self) -> None:
        """A lineage row with `lineage_season` (a retreat filed one season after the season it belongs to) puts the
        board at position 2026 while its cabin rows last season are filed in 2026: the prior run is the 2026-filed
        retreat at position 2025, not the board itself at position 2026."""
        sessions = [
            _fc(2026, 9100021, "2026-01-09"),
            _fc(2026, 9100022, "2026-06-12"),
            _fc(2027, 9100031, "2027-01-08"),
        ]
        rows = [
            LineageRow(2026, 9100021, "WR", lineage_season=2025),
            LineageRow(2027, 9100031, "WR", lineage_season=2026),
        ]
        lineages = SessionLineages(rows, sessions)
        assert last_year_session_cm_ids(lineages, board_year=2027, board_cm_id=9100031, season=2026) == frozenset(
            {9100021}
        )

    def test_a_lineage_with_no_run_last_season_is_an_empty_set(self) -> None:
        sessions = [_fc(2027, 9100011, "2027-06-04")]
        lineages = SessionLineages([LineageRow(2027, 9100011, "FC9")], sessions)
        assert last_year_session_cm_ids(lineages, board_year=2027, board_cm_id=9100011, season=2026) == frozenset()


class TestPickYearCabinByLineage:
    def _cabin(self, year: int, session_cm_id: int, name: str) -> AttributedCabin:
        return AttributedCabin(year=year, session_cm_id=session_cm_id, cabin_name=name, cabin_name_raw=name)

    def test_the_lineage_weekend_beats_the_latest_ending_one(self) -> None:
        # Board is renumbered: its bare id (WW) is not in last season at all.
        weekends = [_weekend(2026, DD, "2026-06-07"), _weekend(2026, 1003, "2026-06-14")]
        cabins = [self._cabin(2026, DD, "Lake B"), self._cabin(2026, 1003, "Ridge A")]
        picked = pick_year_cabin(cabins, weekends, year=2026, prefer_session_cm_id=WW, lineage_session_cm_ids={DD})
        assert picked is not None
        assert picked.cabin_name == "Lake B"

    def test_the_lineage_wins_over_a_reused_bare_id(self) -> None:
        # The board's bare id WW was reused by another weekend last season.
        weekends = [_weekend(2026, WW, "2026-06-14"), _weekend(2026, DD, "2026-06-07")]
        cabins = [self._cabin(2026, WW, "Ridge A"), self._cabin(2026, DD, "Lake B")]
        picked = pick_year_cabin(cabins, weekends, year=2026, prefer_session_cm_id=WW, lineage_session_cm_ids={DD})
        assert picked is not None
        assert picked.cabin_name == "Lake B"

    def test_an_empty_lineage_set_does_not_fall_back_to_the_bare_id(self) -> None:
        weekends = [_weekend(2026, WW, "2026-06-07"), _weekend(2026, DD, "2026-06-14")]
        cabins = [self._cabin(2026, WW, "Ridge A"), self._cabin(2026, DD, "Lake B")]
        picked = pick_year_cabin(
            cabins, weekends, year=2026, prefer_session_cm_id=WW, lineage_session_cm_ids=frozenset()
        )
        assert picked is not None
        assert picked.cabin_name == "Lake B"  # latest ending

    def test_no_lineage_keeps_the_bare_id_preference(self) -> None:
        weekends = [_weekend(2026, WW, "2026-06-07"), _weekend(2026, DD, "2026-06-14")]
        cabins = [self._cabin(2026, WW, "Ridge A"), self._cabin(2026, DD, "Lake B")]
        picked = pick_year_cabin(cabins, weekends, year=2026, prefer_session_cm_id=WW, lineage_session_cm_ids=None)
        assert picked is not None
        assert picked.cabin_name == "Ridge A"

    def test_parts_tie_break_on_the_latest_ending_part(self) -> None:
        weekends = [
            _weekend(2026, WW, "2026-06-07"),
            _weekend(2026, DD, "2026-06-14"),
            _weekend(2026, 1003, "2026-06-21"),
        ]
        cabins = [self._cabin(2026, WW, "A"), self._cabin(2026, DD, "B"), self._cabin(2026, 1003, "C")]
        picked = pick_year_cabin(cabins, weekends, year=2026, prefer_session_cm_id=1, lineage_session_cm_ids={WW, DD})
        assert picked is not None
        assert picked.cabin_name == "B"


class TestLiveCabinsForYear:
    """kindred#2775's reading rule, per party-year. For 2026 onward the
    per-weekend CampMinder-layer rows (live `lodging_assignments`) are the
    source -- but only when EVERY enrolled weekend that year has one.
    Otherwise the caller keeps today's one-cabin-for-the-year rule, never
    blank. Years before 2026 have no history and never read live rows."""

    def test_the_floor_is_2026(self) -> None:
        assert LIVE_HOUSING_FROM_YEAR == 2026

    def test_every_enrolled_weekend_live_reads_live(self) -> None:
        assert live_cabins_for_year(2026, {WW, DD}, {WW: "Ridge A", DD: "Lake B"}) == {WW: "Ridge A", DD: "Lake B"}

    def test_one_weekend_without_a_live_row_keeps_todays_rule(self) -> None:
        assert live_cabins_for_year(2026, {WW, DD}, {WW: "Ridge A"}) is None

    def test_a_live_row_that_names_nothing_counts_as_missing(self) -> None:
        # A live row whose units no longer exist names nothing; never blank.
        assert live_cabins_for_year(2026, {WW}, {WW: ""}) is None

    def test_a_year_before_2026_never_reads_live(self) -> None:
        assert live_cabins_for_year(2025, {WW}, {WW: "Ridge A"}) is None

    def test_no_enrolled_weekend_reads_nothing(self) -> None:
        assert live_cabins_for_year(2026, set(), {WW: "Ridge A"}) is None

    def test_a_live_row_for_a_weekend_not_enrolled_is_ignored(self) -> None:
        assert live_cabins_for_year(2026, {WW}, {WW: "Ridge A", DD: "Lake B"}) == {WW: "Ridge A"}


class TestOverlayLiveCabins:
    """The adult journey's side of kindred#2775: a person-year that reads live
    rows REPLACES the attribution rule's answer for that year; every other
    year is the rule's, untouched."""

    def _named(self, year: int, session_cm_id: int, name: str, raw: str) -> AttributedCabin:
        return AttributedCabin(year=year, session_cm_id=session_cm_id, cabin_name=name, cabin_name_raw=raw)

    def test_a_2025_year_is_the_rules_even_with_a_live_row(self) -> None:
        rule = [self._named(2025, WW, "Ridge A", "Ridge A")]
        weekends = [_weekend(2025, WW, "2025-10-19")]
        assert overlay_live_cabins(rule, weekends, {(2025, WW): "Lake B"}) == rule

    def test_a_2026_adult_with_a_live_row_gets_that_cabin(self) -> None:
        rule = [self._named(2026, WW, "Ridge A", "ridge a ")]
        weekends = [_weekend(2026, WW, "2026-10-18")]
        out = overlay_live_cabins(rule, weekends, {(2026, WW): "Lake B"})
        # The live row's registry name; the as-typed string rides along as
        # provenance for the hover.
        assert out == [self._named(2026, WW, "Lake B", "ridge a ")]

    def test_a_2026_adult_without_a_live_row_keeps_todays_rule_as_typed(self) -> None:
        rule = [self._named(2026, WW, "Ridge Hut", "Ridge Hut")]
        weekends = [_weekend(2026, WW, "2026-10-18")]
        assert overlay_live_cabins(rule, weekends, {}) == rule

    def test_a_live_weekend_the_rule_could_not_attribute_still_shows(self) -> None:
        weekends = [_weekend(2026, WW, "2026-10-18")]
        out = overlay_live_cabins([], weekends, {(2026, WW): "Lake B"})
        assert out == [self._named(2026, WW, "Lake B", "")]

    def test_two_weekends_one_live_keeps_the_rule_for_the_whole_year(self) -> None:
        rule = [self._named(2026, WW, "Ridge A", "Ridge A")]
        weekends = [_weekend(2026, WW, "2026-10-18"), _weekend(2026, DD, "2026-10-25")]
        assert overlay_live_cabins(rule, weekends, {(2026, WW): "Lake B"}) == rule

    def test_output_stays_ordered_by_year_then_weekend(self) -> None:
        rule = [self._named(2025, WW, "Ridge A", "Ridge A")]
        weekends = [
            _weekend(2025, WW, "2025-10-19"),
            _weekend(2026, DD, "2026-10-25"),
            _weekend(2026, WW, "2026-10-18"),
        ]
        out = overlay_live_cabins(rule, weekends, {(2026, WW): "Lake B", (2026, DD): "Pine C"})
        assert [(c.year, c.session_cm_id) for c in out] == [(2025, WW), (2026, WW), (2026, DD)]


class TestAWeekendCampCancelled:
    """It takes the cabin typed for it, so no other weekend gets that cabin, and then nobody slept there."""

    def _rows(self, cancelled_at: str) -> list[Any]:
        def row(session_cm_id: int, end: str, cancelled_at: str = "") -> Any:
            session = SimpleNamespace(cm_id=session_cm_id, end_date=f"{end} 07:00:00.000Z", cancelled_at=cancelled_at)
            return SimpleNamespace(year=2025, expand={"session": session})

        return [row(WW, "2025-03-09"), row(DD, "2025-10-19", cancelled_at)]

    def _cabins(self, values: list[CabinValue], cancelled_at: str) -> list[tuple[int, str]]:
        rows = self._rows(cancelled_at)
        cabins = named_adult_cabins(
            values,
            adult_weekends_from_rows(rows),
            {},
            _no_codes,
            lambda raw, year: raw,
            enrolled_sessions_by_year(rows),
        )
        return [(cabin.session_cm_id, cabin.cabin_name) for cabin in cabins]

    def test_its_cabin_is_not_given_to_the_weekend_that_ran(self) -> None:
        typed = [_value(2025, "Aspen", "2025-09-10T12:00")]
        assert self._cabins(typed, "") == [(DD, "Aspen")]
        assert self._cabins(typed, "2025-10-01 12:00:00.000Z") == []

    def test_the_weekend_that_ran_keeps_its_own(self) -> None:
        typed = [_value(2025, "Cedar", "2025-02-10T12:00"), _value(2025, "Aspen", "2025-09-10T12:00", OLD_FIELD)]
        assert self._cabins(typed, "2025-10-01 12:00:00.000Z") == [(WW, "Cedar")]

    def test_it_needs_no_cabin_from_campminder_for_the_year_to_read_them(self) -> None:
        assert enrolled_sessions_by_year(self._rows("2025-10-01 12:00:00.000Z")) == {2025: {WW}}
