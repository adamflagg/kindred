"""What Forecast compares with (owner, 2026-12-22): by session paired as Today pairs them, and by program length below.

- By session: each row's Prior Yr is last year's session as Today matches it, and 2yr Prior reads the season before by
  the same rule. One test holds the two pages together over every kind of link. (On a past day Forecast counts who was
  enrolled and Today who had applied: ``test_forecast_enrolled_days.py``.)
- All-gender cabins are counted inside their session's row (goals and revenue too) and listed under it.
- By program length: every session of a length counts, whatever its lineage. Its total is the session table's.
"""

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.schemas.forecast import ForecastResponse, SessionForecast
from api.services.forecast_service import ForecastService
from api.services.registration_service import RegistrationService
from api.services.session_availability_service import SessionAvailabilityService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.utils.session_metrics import Picked, SessionLength, session_length
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import create_mock_attendee, create_mock_session, wire_session_lineages

CAMP = ["main", "embedded", "ag"]
TODAY = date(2026, 11, 21)  # registration day 10 of the 2027 season
REG_DATES = {
    2027: {"priority_reg_date": "2026-11-11"},
    2026: {"priority_reg_date": "2025-11-12"},
    2025: {"priority_reg_date": "2024-11-13"},
}

# (cm_id, name, session type, first day, last day, parent)
SessionSpec = tuple[int, str, str, str, str, int | None]


def season(year: int, *specs: SessionSpec) -> dict[int, Any]:
    return {
        cm: create_mock_session(
            cm,
            name,
            year=year,
            session_type=stype,
            start_date=f"{year}-{start}",
            end_date=f"{year}-{end}",
            parent_id=parent,
        )
        for cm, name, stype, start, end, parent in specs
    }


@dataclass
class World:
    """Three seasons of sessions and who holds them, all registered on each season's priority day."""

    current: dict[int, Any]
    prior: dict[int, Any]
    older: dict[int, Any] = field(default_factory=dict)
    held: Mapping[int, Mapping[int, Iterable[int]]] = field(default_factory=dict)
    """season → session → the campers in it."""
    rows: tuple[LineageRow, ...] = ()
    goals: dict[Any, dict[str, Any]] = field(default_factory=dict)
    prices: dict[int, Decimal] = field(default_factory=dict)
    maxes: Mapping[int, Mapping[int | str, int]] = field(default_factory=dict)
    """season → session (or a teen program's ``type_<name>``) → the Max typed for it."""
    late: Mapping[int, Mapping[int, Iterable[int]]] = field(default_factory=dict)
    """Registered on day 40: not counted at day 10."""

    def sessions(self, year: int) -> dict[int, Any]:
        return {2027: self.current, 2026: self.prior, 2025: self.older}.get(year, {})

    def attendees(self, year: int) -> list[Any]:
        out: list[Any] = []
        for source, offset in ((self.held, 0), (self.late, 40)):
            for sid, pids in source.get(year, {}).items():
                day = date.fromordinal(date.fromisoformat(REG_DATES[year]["priority_reg_date"]).toordinal() + offset)
                for pid in pids:
                    att = create_mock_attendee(
                        pid,
                        sid,
                        year=year,
                        gender="F" if pid % 2 else "M",
                        effective_date=day.isoformat(),
                        enrollment_date=f"{day.isoformat()} 18:00:00.000Z",
                    )
                    att.expand["session"] = self.sessions(year)[sid]
                    out.append(att)
        return out

    def repo(self) -> MagicMock:
        repo = MagicMock()

        async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
            return {
                k: v for k, v in self.sessions(year).items() if session_types is None or v.session_type in session_types
            }

        async def fetch_attendees(year: int, status_filter: Any = None, expand_person: bool = False) -> list[Any]:
            return [] if status_filter == "waitlisted" else self.attendees(year)

        async def with_persons(year: int, status_filter: Any = None) -> list[Any]:
            return self.attendees(year)

        async def with_dates(year: int, session_cm_id: Any = None, expand_person: bool = False) -> list[Any]:
            return self.attendees(year)

        async def reg_dates(year: int, *, strict: bool = False) -> dict[str, str]:
            return REG_DATES.get(year, {})

        async def availability_config(year: int) -> list[Any]:
            return [
                SimpleNamespace(config_key=str(key), value={"capacity_override": n})
                for key, n in self.maxes.get(year, {}).items()
            ]

        repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
        repo.fetch_attendees = AsyncMock(side_effect=fetch_attendees)
        repo.fetch_attendees_with_persons = AsyncMock(side_effect=with_persons)
        repo.fetch_attendees_with_dates = AsyncMock(side_effect=with_dates)
        repo.fetch_registration_dates = AsyncMock(side_effect=reg_dates)
        repo.fetch_first_charges = AsyncMock(return_value={})
        repo.fetch_application_times = AsyncMock(return_value={})
        repo.fetch_summer_enrollment_history = AsyncMock(return_value=[])
        repo.fetch_budget_config = AsyncMock(return_value=self.goals)
        repo.fetch_session_prices = AsyncMock(return_value=self.prices)
        repo.fetch_availability_config = AsyncMock(side_effect=availability_config)
        repo.fetch_persons = AsyncMock(return_value={})
        wire_session_lineages(repo, {2025: self.older, 2026: self.prior, 2027: self.current}, self.rows)
        return repo

    async def forecast(self, types: list[str] | None = None, **kwargs: Any) -> ForecastResponse:
        return await ForecastService(self.repo()).calculate_forecast(
            **{"year": 2027, "session_types": types or CAMP, "today": TODAY, **kwargs}
        )

    async def today(self, types: list[str] | None = None, **kwargs: Any) -> Any:
        return await TodayService(self.repo()).session_fill(2027, types or CAMP, today=TODAY, **kwargs)

    async def pace(self, duration: SessionLength | None = None) -> tuple[int, int | None]:
        """Today's Pace: its last point, and last year on the same day."""
        page = await VelocityService(self.repo()).get_velocity(
            2027, compare_years=[2026], session_types=CAMP, today=TODAY, picked=Picked(lengths=duration)
        )
        return page.daily[-1].enrolled, page.prior_years[0].at_current_point


def row(result: ForecastResponse, name: str) -> SessionForecast:
    return next(s for s in result.sessions if s.session_name == name)


def top_rows(result: ForecastResponse) -> list[SessionForecast]:
    """The rows that count on their own: an all-gender cabin is inside its session's."""
    return [s for s in result.sessions if s.parent_cm_id is None]


# ---------------------------------------------------------------------------
# Today and Forecast read one figure
# ---------------------------------------------------------------------------

TWO = (9100002, "Session 2", "main", "06-21", "07-11", None)

LINKS: dict[str, World] = {
    "plain link": World(
        current=season(2027, TWO),
        prior=season(2026, TWO),
        held={2027: {9100002: range(1, 4)}, 2026: {9100002: range(1, 6)}},
    ),
    "rename": World(
        current=season(2027, (9100901, "Starter Camp", "embedded", "06-13", "06-19", None)),
        prior=season(2026, (9100001, "Starter Camp 1", "embedded", "06-14", "06-20", None)),
        rows=(LineageRow(2026, 9100001, "SUM:starter"), LineageRow(2027, 9100901, "SUM:starter")),
        held={2027: {9100901: range(1, 4)}, 2026: {9100001: range(1, 3)}},
    ),
    "split": World(
        current=season(
            2027,
            (9100031, "Session 3 North", "main", "07-11", "07-17", None),
            (9100032, "Session 3 South", "main", "07-18", "07-31", None),
        ),
        prior=season(2026, (9100003, "Session 3", "main", "07-12", "08-01", None)),
        rows=(
            LineageRow(2026, 9100003, "SUM:three"),
            LineageRow(2027, 9100031, "SUM:three", role="part"),
            LineageRow(2027, 9100032, "SUM:three", role="part"),
        ),
        held={2027: {9100031: (11, 12), 9100032: (12, 14, 15)}, 2026: {9100003: (11, 12, 13)}},
    ),
    "merge": World(
        current=season(2027, (9100053, "Session 5", "main", "07-11", "07-31", None)),
        prior=season(
            2026,
            (9100051, "Session 5 East", "main", "07-12", "07-18", None),
            (9100052, "Session 5 West", "main", "07-19", "08-01", None),
        ),
        rows=(
            LineageRow(2026, 9100051, "SUM:five", role="part"),
            LineageRow(2026, 9100052, "SUM:five", role="part"),
            LineageRow(2027, 9100053, "SUM:five"),
        ),
        held={2027: {9100053: (1, 2, 3)}, 2026: {9100051: (1, 2, 3), 9100052: (1, 2, 3, 4)}},
    ),
    "embedded fold": World(
        current=season(2027, TWO),
        prior=season(
            2026,
            TWO,
            (9100012, "Session 2a", "embedded", "06-21", "07-04", 9100002),
            (9100013, "Session 2a AG", "ag", "06-21", "07-04", 9100012),
        ),
        held={2027: {9100002: range(1, 4)}, 2026: {9100002: range(1, 6), 9100012: range(20, 24), 9100013: (30,)}},
    ),
    "all-gender in both years": World(
        current=season(2027, TWO, (9100021, "Session 2 AG", "ag", "06-21", "07-11", 9100002)),
        prior=season(2026, TWO, (9100021, "Session 2 AG", "ag", "06-21", "07-11", 9100002)),
        held={2027: {9100002: (1, 2), 9100021: (3,)}, 2026: {9100002: range(1, 6), 9100021: (7, 8)}},
    ),
    "all-gender only last year": World(
        current=season(2027, TWO),
        prior=season(2026, TWO, (9100021, "Session 2 AG", "ag", "06-21", "07-11", 9100002)),
        held={2027: {9100002: (1, 2)}, 2026: {9100002: range(1, 6), 9100021: (7, 8)}},
    ),
    "no link": World(
        current=season(2027, TWO, (9100007, "Session 7", "main", "08-01", "08-14", None)),
        prior=season(2026, TWO),
        held={2027: {9100002: (1,), 9100007: (4, 5)}, 2026: {9100002: range(1, 6)}},
    ),
}

FIGURES = {
    "plain link": {"Session 2": 5},
    "rename": {"Starter Camp": 2},
    "split": {"Session 3 North": 3, "Session 3 South": None},
    "merge": {"Session 5": 4},
    "embedded fold": {"Session 2": 10},
    "all-gender in both years": {"Session 2": 7},
    "all-gender only last year": {"Session 2": 7},
    "no link": {"Session 2": 5, "Session 7": None},
}


class TestTodayAndForecastAgree:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("link", LINKS)
    async def test_each_session_has_one_prior_figure(self, link: str) -> None:
        """Every kind of link: the figure, its breakdown and what it compares with are the same on both pages."""

        def seen(name: str, r: Any) -> tuple[Any, ...]:
            parts = None if r.prior_parts is None else [(p.name, p.prior, p.folded) for p in r.prior_parts]
            return name, r.enrolled, parts, r.compared_enrolled, r.split_with, r.split_length

        world = LINKS[link]
        today = (await world.today()).rows
        forecast = top_rows(await world.forecast())
        assert {r.session_name: r.prior_year_count for r in forecast} == FIGURES[link]
        assert {r.session_name: r.prior for r in today} == FIGURES[link]
        assert [seen(r.session_name, r) for r in forecast] == [seen(r.session_name, r) for r in today]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("link", LINKS)
    async def test_one_session_picked_agrees_too(self, link: str) -> None:
        world = LINKS[link]
        for sid in world.current:
            if world.current[sid].session_type == "ag":
                continue
            today = {r.session_name: r.prior for r in (await world.today(picked=Picked(sid))).rows}
            forecast = {r.session_name: r.prior_year_count for r in top_rows(await world.forecast(picked=Picked(sid)))}
            assert forecast == today

    @pytest.mark.asyncio
    @pytest.mark.parametrize("link", LINKS)
    async def test_the_season_before_reads_the_same_way(self, link: str) -> None:
        """2yr Prior: the same sessions one season earlier give the figure Prior Yr gives here."""
        world = LINKS[link]
        older = {cm: MagicMock(**{**vars_of(s), "year": 2025}) for cm, s in world.prior.items()}
        for s in older.values():
            s.start_date, s.end_date = (d.replace("2026", "2025") for d in (s.start_date, s.end_date))
        shifted = World(
            current=world.current,
            prior={},
            older=older,
            rows=tuple(
                LineageRow(r.year - (r.year == 2026), r.session_cm_id, r.lineage_key, r.role) for r in world.rows
            )
            + tuple(
                LineageRow(year, cm, f"SUM:kept-{cm}")
                for cm in older
                if cm in world.current and older[cm].session_type != "ag"
                for year in (2025, 2027)
            ),
            held={2027: world.held[2027], 2025: world.held[2026]},
        )
        rows = top_rows(await shifted.forecast())
        assert {r.session_name: r.two_year_prior_count for r in rows} == FIGURES[link]
        assert all(r.prior_year_count is None for r in rows)


def vars_of(session: Any) -> dict[str, Any]:
    return {
        k: getattr(session, k)
        for k in ("id", "cm_id", "name", "session_type", "start_date", "end_date", "parent_id", "retired_at")
    }


# ---------------------------------------------------------------------------
# A whole season with every case in it
# ---------------------------------------------------------------------------


def whole_summer(**over: Any) -> World:
    """2027: Starter Camp (1 week, renamed), Session 2 (now 2 weeks, two all-gender cabins), Session 3 (3 weeks),
    Session 4 (now 2.5 weeks) and Session 7 (new, 1 week). 2026: Session 2 ran 3 weeks with 2a and Starter Camp 2
    inside its dates; Session 4 ran 2 weeks with an all-gender cabin; Session 6 is not offered in 2027."""
    base: dict[str, Any] = {
        "current": season(
            2027,
            (9100901, "Starter Camp", "embedded", "06-13", "06-19", None),
            (9100002, "Session 2", "main", "06-20", "07-03", None),
            (9100021, "AG 2 (7-8)", "ag", "06-20", "07-03", 9100002),
            (9100022, "AG 2 (5-6)", "ag", "06-20", "07-03", 9100002),
            (9100003, "Session 3", "main", "07-05", "07-25", None),
            (9100004, "Session 4", "main", "07-27", "08-12", None),
            (9100007, "Session 7", "main", "08-14", "08-20", None),
        ),
        "prior": season(
            2026,
            (9100001, "Starter Camp 1", "embedded", "06-14", "06-20", None),
            (9100002, "Session 2", "main", "06-21", "07-11", None),
            (9100021, "AG 2 (7-8)", "ag", "06-21", "07-11", 9100002),
            (9100012, "Session 2a", "embedded", "06-21", "07-04", 9100002),
            (9100011, "Starter Camp 2", "embedded", "07-05", "07-11", 9100002),
            (9100003, "Session 3", "main", "07-12", "08-01", None),
            (9100004, "Session 4", "main", "08-02", "08-15", None),
            (9100041, "AG 4 (4-6)", "ag", "08-02", "08-15", 9100004),
            (9100006, "Session 6", "main", "08-16", "08-22", None),
        ),
        "older": season(
            2025,
            (9100001, "Starter Camp 1", "embedded", "06-15", "06-21", None),
            (9100002, "Session 2", "main", "06-22", "07-12", None),
            (9100015, "Session 2b", "embedded", "06-29", "07-12", 9100002),
            (9100004, "Session 4", "main", "07-27", "08-12", None),
        ),
        "rows": (LineageRow(2025, 9100001, "SUM:starter"), LineageRow(2027, 9100901, "SUM:starter")),
        "held": {
            2027: {
                9100901: range(100, 104),
                9100002: range(200, 206),
                9100021: range(210, 212),
                9100022: (220,),
                9100003: range(300, 305),
                9100004: range(400, 403),
                9100007: (700,),
            },
            2026: {
                9100001: range(100, 103),
                9100002: range(200, 205),
                9100021: range(210, 212),
                9100012: range(230, 234),
                9100011: range(240, 242),
                9100003: range(300, 306),
                9100004: range(400, 404),
                9100041: (410,),
                9100006: range(600, 602),
            },
            2025: {
                9100001: range(100, 102),
                9100002: range(200, 203),
                9100015: range(230, 232),
                9100004: range(400, 406),
            },
        },
    }
    return World(**{**base, **over})


def goals(**by_id: int) -> dict[Any, dict[str, Any]]:
    return {int(k.removeprefix("s")): {"participant_goal": v} for k, v in by_id.items()}


ALL_GOALS = goals(s9100901=5, s9100002=10, s9100021=4, s9100022=2, s9100003=8, s9100004=6, s9100007=3)
PRICES = {
    9100901: Decimal(1000),
    9100002: Decimal(2000),
    9100021: Decimal(2000),
    9100022: Decimal(2000),
    9100003: Decimal(3000),
    9100004: Decimal(2500),
    9100007: Decimal(900),
}


class TestAllGenderInTheirSession:
    @pytest.mark.asyncio
    async def test_the_session_row_counts_its_cabins_and_each_keeps_a_row(self) -> None:
        result = await whole_summer().forecast()
        two = row(result, "Session 2")
        assert (two.enrolled, two.enrolled_boys, two.enrolled_girls, two.waitlisted) == (9, 5, 4, 0)
        assert (two.prior_year_count, two.two_year_prior_count) == (13, 5)
        cabins = [s for s in result.sessions if s.parent_cm_id == 9100002]
        assert [(c.session_name, c.enrolled, c.prior_year_count) for c in cabins] == [
            ("AG 2 (5-6)", 1, None),
            ("AG 2 (7-8)", 2, 2),
        ]

    @pytest.mark.asyncio
    async def test_a_cabin_only_last_year_had_counts_and_is_named_in_the_count(self) -> None:
        four = row(await whole_summer().forecast(), "Session 4")
        assert four.prior_year_count == 5
        assert four.prior_cabins_not_offered == 1
        assert row(await whole_summer().forecast(), "Session 2").prior_cabins_not_offered is None

    @pytest.mark.asyncio
    async def test_goals_and_revenue_include_the_cabins(self) -> None:
        two = row(await whole_summer(goals=ALL_GOALS, prices=PRICES).forecast(), "Session 2")
        assert (two.participant_goal, two.pct_of_goal, two.participants_vs_budget) == (16, 56.2, -7)
        assert (two.budget_revenue, two.actual_revenue, two.revenue_delta) == (32000, 18000, -14000)
        assert two.revenue_pct == 56.2

    @pytest.mark.asyncio
    async def test_one_missing_goal_leaves_the_session_blank_never_partial(self) -> None:
        some = {k: v for k, v in ALL_GOALS.items() if k != 9100022}
        result = await whole_summer(goals=some, prices=PRICES).forecast()
        two = row(result, "Session 2")
        assert (two.participant_goal, two.pct_of_goal, two.participants_vs_budget) == (None, None, None)
        assert (two.budget_revenue, two.actual_revenue, two.revenue_delta, two.revenue_pct) == (None,) * 4
        assert row(result, "AG 2 (7-8)").participant_goal == 4
        assert two.goal_missing == ["AG 2 (5-6)"]
        assert row(result, "Session 3").goal_missing is None

    @pytest.mark.asyncio
    async def test_the_sessions_own_missing_goal_is_named_too(self) -> None:
        some = {k: v for k, v in ALL_GOALS.items() if k != 9100002}
        two = row(await whole_summer(goals=some).forecast(), "Session 2")
        assert (two.participant_goal, two.goal_missing) == (None, ["Session 2"])

    @pytest.mark.asyncio
    async def test_with_no_goal_anywhere_nothing_is_missing(self) -> None:
        two = row(await whole_summer().forecast(), "Session 2")
        assert (two.participant_goal, two.goal_missing) == (None, None)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("missing", "goal", "named"),
        [
            ((), 16, None),
            ((9100022,), None, ["AG 2 (5-6)"]),
            ((9100002,), None, ["Session 2"]),
            ((9100002, 9100021, 9100022), None, None),
        ],
        ids=["all set", "a cabin's missing", "the session's own missing", "none set"],
    )
    async def test_todays_goal_is_forecasts(
        self, missing: tuple[int, ...], goal: int | None, named: list[str] | None
    ) -> None:
        """Owner, 2026-12-22: Today's goal counts the all-gender cabins' too, so % of goal is one figure."""
        world = whole_summer(goals={k: v for k, v in ALL_GOALS.items() if k not in missing})
        today = {r.session_name: (r.enrolled, r.goal, r.goal_missing) for r in (await world.today()).rows}
        forecast = {
            r.session_name: (r.enrolled, r.participant_goal, r.goal_missing) for r in top_rows(await world.forecast())
        }
        assert today == forecast
        assert today["Session 2"] == (9, goal, named)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("retired", "missing"), [(True, None), (False, ["AG 2 (3-4)"])])
    async def test_a_cabin_campminder_no_longer_returns_waits_for_no_goal(
        self, retired: bool, missing: list[str] | None
    ) -> None:
        world = whole_summer(goals=ALL_GOALS)
        world.current.update(season(2027, (9100023, "AG 2 (3-4)", "ag", "06-20", "07-03", 9100002)))
        world.current[9100023].retired_at = "2026-12-01 00:00:00.000Z" if retired else ""
        today = next(r for r in (await world.today()).rows if r.session_name == "Session 2")
        forecast = row(await world.forecast(), "Session 2")
        assert today.goal == forecast.participant_goal == (None if missing else 16)
        assert today.goal_missing == forecast.goal_missing == missing

    @pytest.mark.asyncio
    async def test_a_cabin_with_no_row_takes_no_other_cabins_figure(self) -> None:
        """Cabins change grade band and id most years: the one that runs takes last year's, not the empty retired one."""
        world = World(
            current=season(
                2027,
                TWO,
                (9100021, "AG 2 (6-7)", "ag", "06-21", "07-11", 9100002),
                (9100022, "AG 2 (7-8)", "ag", "06-21", "07-11", 9100002),
            ),
            prior=season(2026, TWO, (9100023, "AG 2 (8-9)", "ag", "06-21", "07-11", 9100002)),
            held={2027: {9100002: (1, 2), 9100022: (3,)}, 2026: {9100002: (1, 2), 9100023: (7, 8)}},
        )
        world.current[9100021].retired_at = "2026-12-01 00:00:00.000Z"
        result = await world.forecast()
        assert [s.session_name for s in result.sessions] == ["Session 2", "AG 2 (7-8)"]
        assert row(result, "AG 2 (7-8)").prior_year_count == 2
        assert row(result, "Session 2").prior_cabins_not_offered is None

    @pytest.mark.asyncio
    async def test_the_totals_count_every_goal_and_price_once(self) -> None:
        result = await whole_summer(goals=ALL_GOALS, prices=PRICES).forecast()
        for total in (result.section_totals["camp"], result.grand_total):
            assert (total.enrolled, total.participant_goal) == (22, 38)
            assert total.budget_revenue == 5000 + 32000 + 24000 + 15000 + 2700
            assert total.actual_revenue == 4000 + 18000 + 15000 + 7500 + 900

    @pytest.mark.asyncio
    async def test_a_missing_goal_takes_its_whole_session_out_of_the_total(self) -> None:
        """As on Today (owner, 2026-12-22): the total's goal adds only sessions whose goal is complete, a cabin's included."""
        some = {k: v for k, v in ALL_GOALS.items() if k != 9100022}
        total = (await whole_summer(goals=some).forecast()).grand_total
        assert total.participant_goal == 22
        assert total.goal_enrolled is not None
        assert total.goal_enrolled < total.enrolled


ALL_MAXES: dict[int | str, int] = {
    9100901: 6, 9100002: 12, 9100021: 4, 9100022: 4, 9100003: 9, 9100004: 8, 9100007: 5
}  # fmt: skip


class TestSessionMax:
    """Forecast says how high a session could go beside its goal (#2942), from the Max the other pages read."""

    @pytest.mark.asyncio
    async def test_a_session_adds_its_cabins_and_a_cabin_shows_its_own(self) -> None:
        result = await whole_summer(maxes={2027: ALL_MAXES}).forecast()
        two, cabin = row(result, "Session 2"), row(result, "AG 2 (7-8)")
        assert (two.max, two.max_missing) == (20, None)
        assert cabin.max == 4

    @pytest.mark.asyncio
    async def test_a_cabin_with_none_leaves_its_session_blank_and_is_named(self) -> None:
        some = {k: v for k, v in ALL_MAXES.items() if k != 9100022}
        two = row(await whole_summer(maxes={2027: some}).forecast(), "Session 2")
        assert (two.max, two.max_missing) == (None, ["AG 2 (5-6)"])

    @pytest.mark.asyncio
    async def test_the_total_counts_only_sessions_with_a_max_on_both_sides(self) -> None:
        """As the goal's does: otherwise campers with no Max would count against a Max that is not theirs."""
        some = {k: v for k, v in ALL_MAXES.items() if k != 9100022}
        result = await whole_summer(maxes={2027: some}).forecast()
        for total in (result.section_totals["camp"], result.grand_total):
            assert (total.enrolled, total.max, total.max_enrolled) == (22, 28, 22 - 9)

    @pytest.mark.asyncio
    async def test_with_no_max_anywhere_the_totals_have_none(self) -> None:
        total = (await whole_summer().forecast()).grand_total
        assert (total.max, total.max_enrolled) == (None, None)

    @pytest.mark.asyncio
    async def test_a_cabins_typed_0_counts_as_no_places(self) -> None:
        """This season's cabin and last year's alike (owner, 2026-12-26)."""
        result = await whole_summer(maxes={2027: {**ALL_MAXES, 9100022: 0}, 2026: {9100004: 16, 9100041: 0}}).forecast()
        two, cabin = row(result, "Session 2"), row(result, "AG 2 (5-6)")
        assert (two.max, two.max_missing, cabin.max) == (16, None, 0)
        assert result.grand_total.max == sum(ALL_MAXES.values()) - 4
        assert result.lengths is not None
        half = next(r for r in result.lengths.rows if r.length == "2.5-week")
        assert [own.prior_max for own in half.by_session or []] == [16]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "changed",
        [{}, {9100022: None}, {9100022: 0}, {9100002: None, 9100021: None, 9100022: None}],
        ids=["all", "a cabin's", "a cabin's 0", "none"],
    )
    async def test_every_page_reads_one_max(self, changed: dict[int | str, int | None]) -> None:
        typed: dict[int | str, int | None] = {**ALL_MAXES, **changed}
        world = whole_summer(maxes={2027: {k: v for k, v in typed.items() if v is not None}})
        today = {r.session_name: (r.enrolled, r.max, r.max_missing) for r in (await world.today()).rows}
        forecast = {r.session_name: (r.enrolled, r.max, r.max_missing) for r in top_rows(await world.forecast())}
        availability = {
            s.session_name: (s.enrolled, s.max, s.max_missing)
            for s in (await SessionAvailabilityService(world.repo()).calculate_availability(2027, CAMP)).sessions
        }
        overview = {
            s.session_name: (s.count, s.capacity, s.max_missing)
            for s in (await RegistrationService(world.repo()).calculate_registration(2027, CAMP)).by_session
        }
        assert today == forecast == availability == overview


class TestRowsAddUpToTheSection:
    @staticmethod
    def _adds_up(result: ForecastResponse, section: str = "camp") -> None:
        total = result.section_totals[section]
        rows = top_rows(result)
        outside = result.outside_rows.get(section, [])
        for f in ("enrolled", "enrolled_boys", "enrolled_girls", "waitlisted"):
            assert sum(getattr(r, f) or 0 for r in rows) == (getattr(total, f) or 0), f
        for f in ("prior_year_count", "two_year_prior_count"):
            assert sum(getattr(r, f) or 0 for r in [*rows, *outside]) == (getattr(total, f) or 0), f
        # The change adds up too: a session with no match is all gain, and a split's other parts are on its first row
        if total.participants_vs_prior_year is not None:
            alone = [r.enrolled for r in rows if r.prior_year_count is None and not r.split_with]
            changes = [r.participants_vs_prior_year or 0 for r in rows]
            beyond = [(r.enrolled or 0) - (r.prior_year_count or 0) for r in outside]
            assert sum([*alone, *changes, *beyond]) == total.participants_vs_prior_year

    @pytest.mark.asyncio
    async def test_the_whole_summer(self) -> None:
        result = await whole_summer().forecast()
        self._adds_up(result)
        assert (result.section_totals["camp"].prior_year_count, result.grand_total.prior_year_count) == (29, 29)
        # Session 6 ran last year and nothing continues it: the total counts it, so a last row says so
        (gone,) = result.outside_rows["camp"]
        assert (gone.kind, gone.prior_year_count, gone.two_year_prior_count) == ("not_offered", 2, None)
        assert [(p.name, p.prior) for p in gone.prior_parts or []] == [("Session 6", 2)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("link", LINKS)
    async def test_every_kind_of_link(self, link: str) -> None:
        self._adds_up(await LINKS[link].forecast())

    @pytest.mark.asyncio
    async def test_a_camper_in_both_halves_of_a_merge_is_counted_once_on_the_row(self) -> None:
        """The total still counts places, so a row says how many the merge's row left out."""
        (repeats,) = (await LINKS["merge"].forecast()).outside_rows["camp"]
        assert (repeats.kind, repeats.prior_year_count, repeats.prior_parts) == ("repeats", 3, None)
        assert repeats.enrolled is None

    @pytest.mark.asyncio
    async def test_a_camper_in_both_parts_of_a_split_is_compared_once_on_the_row(self) -> None:
        """This year's second place: both rows' Enrolled count it, their comparison does not, the total's change does."""
        for picked in (None, 9100032):
            result = await LINKS["split"].forecast(picked=Picked(picked))
            (repeats,) = result.outside_rows["camp"]
            assert (repeats.kind, repeats.enrolled, repeats.prior_year_count) == ("repeats", 1, None)
            assert row(result, "Session 3 North").participants_vs_prior_year == 1
            assert result.section_totals["camp"].participants_vs_prior_year == 2

    @pytest.mark.asyncio
    async def test_nothing_is_outside_the_rows_when_every_session_is_matched(self) -> None:
        assert (await LINKS["embedded fold"].forecast()).outside_rows == {}

    @pytest.mark.asyncio
    async def test_a_session_that_changed_section_is_nobodys_second_place(self) -> None:
        moved = (9100005, "Session 5", "main", "07-12", "07-25", None)
        world = World(
            current=season(2027, TWO, (*moved[:2], "quest", *moved[3:])),
            prior=season(2026, TWO, moved, (9100500, "Quest 1", "quest", "06-21", "07-04", None)),
            rows=(LineageRow(2026, 9100005, "SUM:five"), LineageRow(2027, 9100005, "SUM:five")),
            held={2027: {9100002: (1,), 9100005: (4,)}, 2026: {9100002: (1, 2), 9100005: (4, 5, 6), 9100500: (9,)}},
        )
        result = await world.forecast([*CAMP, "quest"])
        assert row(result, "Session 5").prior_year_count == 3
        outside = {
            section: [(r.kind, [(p.name, p.prior) for p in r.prior_parts or []]) for r in rows]
            for section, rows in result.outside_rows.items()
        }
        assert outside == {
            "camp": [("not_offered", [("Session 5", 3)])],
            "quest": [("not_offered", [("Quest 1", 1)])],
        }

    @pytest.mark.asyncio
    async def test_a_past_week_adds_up_the_same_way(self) -> None:
        world = whole_summer(late={2026: {9100002: (299,)}, 2027: {9100003: (399,)}})
        result = await world.forecast(day_offset=13)
        self._adds_up(result)
        assert row(result, "Session 2").prior_year_count == 13
        assert row(result, "Session 3").enrolled == 5


class TestOneSessionPicked:
    @pytest.mark.asyncio
    async def test_its_total_is_its_own_figure_with_no_length_table(self) -> None:
        result = await whole_summer().forecast(picked=Picked(9100002))
        assert [s.session_name for s in result.sessions] == ["Session 2", "AG 2 (5-6)", "AG 2 (7-8)"]
        assert result.grand_total.prior_year_count == row(result, "Session 2").prior_year_count == 13
        assert result.grand_total.enrolled == 9
        assert (result.lengths, result.outside_rows) == (None, {})

    @pytest.mark.asyncio
    async def test_either_part_of_a_split_shows_both(self) -> None:
        for sid in (9100031, 9100032):
            result = await LINKS["split"].forecast(picked=Picked(sid))
            assert [s.session_name for s in result.sessions] == ["Session 3 North", "Session 3 South"]
            assert result.grand_total.prior_year_count == 3


# ---------------------------------------------------------------------------
# By program length
# ---------------------------------------------------------------------------


def counted(parts: Any) -> list[tuple[str, int]]:
    return [(p.name, p.count) for p in parts]


class TestByProgramLength:
    @pytest.mark.asyncio
    async def test_every_session_counts_under_its_own_length(self) -> None:
        lengths = (await whole_summer().forecast()).lengths
        assert lengths is not None
        rows = {r.length: r for r in lengths.rows}
        assert list(rows) == ["1-week", "2-week", "2.5-week", "3-week"]
        # Session 2 is 2 weeks now and was 3; 2a and Starter Camp 2 count as what they were, not in Session 2
        assert counted(rows["2-week"].sessions) == [("Session 2", 9)]
        assert counted(rows["2-week"].prior_sessions) == [("Session 4", 5), ("Session 2a", 4)]
        assert counted(rows["2-week"].two_year_sessions) == [("Session 2b", 2)]
        assert counted(rows["3-week"].prior_sessions) == [("Session 2", 7), ("Session 3", 6)]
        assert counted(rows["1-week"].prior_sessions) == [
            ("Starter Camp 1", 3),
            ("Session 6", 2),
            ("Starter Camp 2", 2),
        ]
        two = rows["2-week"]
        assert (two.enrolled, two.prior_year_count, two.participants_vs_prior_year, two.two_year_prior_count) == (
            9,
            9,
            0,
            2,
        )

    @pytest.mark.asyncio
    async def test_a_length_last_year_did_not_run_has_no_gain_and_shows_its_sessions_own_comparison(self) -> None:
        lengths = (await whole_summer(maxes={2026: {9100004: 16, 9100041: 8}}).forecast()).lengths
        assert lengths is not None
        half = next(r for r in lengths.rows if r.length == "2.5-week")
        assert (half.enrolled, half.prior_year_count, half.participants_vs_prior_year) == (3, None, None)
        assert half.prior_sessions == []
        assert half.two_year_prior_count == 6  # 2025's Session 4 ran 2.5 weeks
        (own,) = half.by_session or []
        assert (own.session_name, own.enrolled, own.prior_year_count, own.prior_sessions) == (
            "Session 4",
            3,
            5,
            ["Session 4"],
        )
        assert own.prior_max == 24
        assert all(r.by_session is None for r in lengths.rows if r.length != "2.5-week")

    @pytest.mark.asyncio
    async def test_a_length_only_last_year_ran_keeps_its_line(self) -> None:
        """Or the table would not add up to the session table."""
        world = whole_summer()
        world.prior[9100006].end_date = "2026-09-10"
        lengths = (await world.forecast()).lengths
        assert lengths is not None
        long = next(r for r in lengths.rows if r.length == "4-week+")
        assert (long.enrolled, long.sessions, long.prior_year_count) == (0, [], 2)
        assert long.participants_vs_prior_year is None

    @pytest.mark.asyncio
    async def test_the_total_is_the_session_tables(self) -> None:
        for world in (whole_summer(goals=ALL_GOALS), *LINKS.values()):
            result = await world.forecast()
            assert result.lengths is not None
            total, camp = result.lengths.total, result.section_totals["camp"]
            assert total is not None
            for f in ("enrolled", "prior_year_count", "two_year_prior_count", "participant_goal", "pct_of_goal"):
                assert getattr(total, f) == getattr(camp, f), f
            assert total.participants_vs_prior_year == camp.participants_vs_prior_year
            for f in ("enrolled", "prior_year_count", "two_year_prior_count"):
                assert sum(getattr(r, f) or 0 for r in result.lengths.rows) == (getattr(total, f) or 0), f

    @pytest.mark.asyncio
    async def test_a_missing_goal_or_max_is_blank_never_partial(self) -> None:
        maxes = {
            2027: {9100901: 20, 9100002: 24, 9100021: 8, 9100003: 16, 9100004: 16},  # not Session 7, nor AG 2 (5-6)
            2026: {9100003: 24, 9100002: 16, 9100021: 8},  # nor 2026's Session 4
        }
        some = {k: v for k, v in ALL_GOALS.items() if k != 9100022}
        lengths = (await whole_summer(goals=some, maxes=maxes).forecast()).lengths
        assert lengths is not None
        rows = {r.length: r for r in lengths.rows}
        assert rows["1-week"].participant_goal == 8
        assert rows["2-week"].participant_goal is None
        assert rows["2-week"].pct_of_goal is None
        assert (rows["1-week"].max, rows["2-week"].max, rows["3-week"].max) == (None, None, 16)
        assert rows["3-week"].prior_max == 48
        assert rows["2-week"].prior_max is None
        assert lengths.total is not None
        assert lengths.total.prior_max is None

    @pytest.mark.asyncio
    @pytest.mark.parametrize("broken", [2026, 2027])
    async def test_a_max_that_cannot_be_read_blanks_only_the_max(self, broken: int) -> None:
        repo = whole_summer(maxes={2026: {9100003: 16, 9100002: 16, 9100021: 8}, 2027: {9100003: 16}}).repo()
        typed = repo.fetch_availability_config.side_effect

        async def fails(year: int) -> list[Any]:
            if year == broken:
                raise RuntimeError("no config")
            return list(await typed(year))

        repo.fetch_availability_config = AsyncMock(side_effect=fails)
        result = await ForecastService(repo).calculate_forecast(year=2027, session_types=CAMP, today=TODAY)
        assert result.grand_total.prior_year_count == 29
        assert result.lengths is not None
        three = next(r for r in result.lengths.rows if r.length == "3-week")
        assert (three.max, three.prior_max) == ((None, 40) if broken == 2027 else (16, None))
        assert result.not_loaded == ["maxes"]

    @pytest.mark.asyncio
    async def test_maxes_add_up_with_the_cabins(self) -> None:
        typed = {sid: 8 if s.session_type == "ag" else 16 for sid, s in whole_summer().current.items()}
        result = await whole_summer(maxes={2027: typed}).forecast()
        lengths = result.lengths
        assert lengths is not None
        assert {r.length: r.max for r in lengths.rows} == {"1-week": 32, "2-week": 32, "2.5-week": 16, "3-week": 16}
        assert lengths.total is not None
        assert (lengths.total.max, lengths.total.max_enrolled) == (96, 22)

    @pytest.mark.asyncio
    async def test_quests_and_teens_stay_out_of_it(self) -> None:
        world = whole_summer()
        world.current[9100500] = create_mock_session(
            9100500, "Quest 1", year=2027, session_type="quest", start_date="2027-06-20", end_date="2027-07-03"
        )
        with_quests = await world.forecast([*CAMP, "quest", "scit", "tli"])
        assert with_quests.lengths is not None
        assert "Quest 1" not in {p.name for r in with_quests.lengths.rows for p in r.sessions}
        assert (await world.forecast(["quest"])).lengths is None


LENGTHS: tuple[SessionLength, ...] = ("1-week", "2-week", "2.5-week", "3-week", "4-week+")


def every_case(**over: Any) -> World:
    """``whole_summer`` (a rename, embedded sessions added in, all-gender cabins, a new session, one not offered, a
    length last year did not run) with a split into two lengths, a split into one length, and a merge."""
    world = whole_summer()
    world.current.update(
        season(
            2027,
            (9100081, "Session 8 North", "main", "08-21", "08-27", None),
            (9100082, "Session 8 South", "main", "08-28", "09-10", None),
            (9100083, "Session 8 South AG", "ag", "08-28", "09-10", 9100082),
            (9100091, "Session 9 East", "main", "09-11", "09-24", None),
            (9100092, "Session 9 West", "main", "09-25", "10-08", None),
            (9100053, "Session 5", "main", "10-09", "10-29", None),
        )
    )
    world.prior.update(
        season(
            2026,
            (9100008, "Session 8", "main", "08-23", "09-12", None),
            (9100009, "Session 9", "main", "09-13", "10-03", None),
            (9100051, "Session 5 East", "main", "10-04", "10-10", None),
            (9100052, "Session 5 West", "main", "10-11", "10-24", None),
        )
    )
    held = {year: dict(sessions) for year, sessions in world.held.items()}
    held[2027] |= {
        9100081: (801, 802),
        9100082: (802, 803, 804),
        9100083: (805,),
        9100091: (901, 902),
        9100092: (902, 903),
        9100053: (501, 502),
    }
    held[2026] |= {
        9100008: range(801, 808),
        9100009: range(901, 906),
        9100051: range(501, 504),
        9100052: range(502, 506),
    }
    rows = (
        *world.rows,
        LineageRow(2026, 9100008, "SUM:eight"),
        LineageRow(2027, 9100081, "SUM:eight", role="part"),
        LineageRow(2027, 9100082, "SUM:eight", role="part"),
        LineageRow(2026, 9100009, "SUM:nine"),
        LineageRow(2027, 9100091, "SUM:nine", role="part"),
        LineageRow(2027, 9100092, "SUM:nine", role="part"),
        LineageRow(2026, 9100051, "SUM:five", role="part"),
        LineageRow(2026, 9100052, "SUM:five", role="part"),
        LineageRow(2027, 9100053, "SUM:five"),
    )
    return replace(world, held=held, rows=rows, **over)


class TestLengthPicked:
    """A length pick is a plain filter (owner, 2026-12-23): both tables stay, cut to it, and no row's figure moves."""

    @staticmethod
    def _of(whole: ForecastResponse, world: World, length: str) -> list[SessionForecast]:
        """The unfiltered rows of the length, each cabin with its session."""
        return [
            r
            for r in whole.sessions
            if session_length(world.current[r.parent_cm_id or r.session_cm_id], world.current) == length
        ]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", [{}, {"day_offset": 13}], ids=["today", "a past week"])
    async def test_every_row_is_the_row_with_nothing_picked(self, read: dict[str, Any]) -> None:
        maxes = {2027: {9100003: 16, 9100004: 16}, 2026: {9100003: 16, 9100002: 16, 9100021: 8}}
        world = every_case(goals=ALL_GOALS, prices=PRICES, maxes=maxes)
        whole = await world.forecast(**read)
        assert whole.lengths is not None
        seen: list[SessionForecast] = []
        for length in LENGTHS:
            picked = await world.forecast(picked=Picked(lengths=length), **read)
            assert picked.sessions == self._of(whole, world, length), length
            assert picked.lengths is not None
            assert picked.lengths.rows == [r for r in whole.lengths.rows if r.length == length]
            assert (picked.lengths.total, picked.durations) == (None, [length])
            seen += picked.sessions
        assert len(seen) == len(whole.sessions)
        assert whole.durations == []

    @pytest.mark.asyncio
    async def test_the_fixture_has_every_case(self) -> None:
        """Or the test above would prove less than it says."""
        rows = {r.session_name: r for r in (await every_case().forecast()).sessions}
        two = rows["Session 2"]
        assert [(p.name, p.prior, p.folded) for p in two.prior_parts or []] == [
            ("Session 2", 7, False),
            ("Session 2a", 4, True),
            ("Starter Camp 2", 2, True),
        ]
        assert (rows["Session 8 North"].compared_enrolled, rows["Session 8 North"].prior_year_count) == (5, 7)
        assert rows["Session 8 South"].split_with == ["Session 8 North"]
        assert (rows["Session 9 East"].compared_enrolled, rows["Session 9 East"].prior_year_count) == (3, 5)
        assert (rows["Session 5"].enrolled, rows["Session 5"].prior_year_count) == (2, 5)
        assert rows["AG 2 (7-8)"].prior_year_count == 2
        assert rows["Session 7"].prior_year_count is None

    @pytest.mark.asyncio
    async def test_today_reads_the_same_rows(self) -> None:
        world = every_case(goals=ALL_GOALS)
        for length in LENGTHS:
            today, forecast = (
                await world.today(picked=Picked(lengths=length)),
                await world.forecast(picked=Picked(lengths=length)),
            )

            def parts(r: Any) -> Any:
                return None if r.prior_parts is None else [(p.name, p.prior, p.folded) for p in r.prior_parts]

            assert [
                (r.session_name, r.enrolled, r.prior, parts(r), r.compared_enrolled, r.split_with, r.goal)
                for r in today.rows
            ] == [
                (
                    r.session_name,
                    r.enrolled,
                    r.prior_year_count,
                    parts(r),
                    r.compared_enrolled,
                    r.split_with,
                    r.participant_goal,
                )
                for r in top_rows(forecast)
            ], length
            assert forecast.lengths is not None
            assert [(r.length, r.prior) for r in (today.lengths.rows if today.lengths else [])] == [
                (r.length, r.prior_year_count) for r in forecast.lengths.rows
            ]

    @pytest.mark.asyncio
    async def test_the_session_rows_add_up_to_their_own_total(self) -> None:
        """Each session with its own match, so the two tables can end on different changes."""
        world = every_case(goals=ALL_GOALS, prices=PRICES)
        whole = await world.forecast()
        sums = dict.fromkeys(("enrolled", "prior_year_count", "two_year_prior_count", "participant_goal"), 0)
        for length in LENGTHS:
            result = await world.forecast(picked=Picked(lengths=length))
            TestRowsAddUpToTheSection._adds_up(result)
            total = result.section_totals["camp"]
            for f in sums:
                sums[f] += getattr(total, f) or 0
                assert getattr(result.grand_total, f) == getattr(total, f), f
            assert result.grand_total.participants_vs_prior_year == total.participants_vs_prior_year
        assert sums == {f: getattr(whole.section_totals["camp"], f) for f in sums}

    @pytest.mark.asyncio
    async def test_two_weeks_reads_its_own_sessions_match_and_the_lengths(self) -> None:
        result = await whole_summer().forecast(picked=Picked(lengths="2-week"))
        assert [s.session_name for s in result.sessions] == ["Session 2", "AG 2 (5-6)", "AG 2 (7-8)"]
        two = row(result, "Session 2")
        assert (two.enrolled, two.prior_year_count, two.participants_vs_prior_year) == (9, 13, -4)
        assert (two.two_year_prior_count, result.outside_rows) == (5, {})
        assert result.lengths is not None
        (weeks,) = result.lengths.rows
        assert (weeks.enrolled, weeks.prior_year_count, weeks.participants_vs_prior_year) == (9, 9, 0)
        assert counted(weeks.prior_sessions) == [("Session 4", 5), ("Session 2a", 4)]

    @pytest.mark.asyncio
    async def test_a_session_not_offered_any_more_is_listed_under_its_own_length(self) -> None:
        world = whole_summer()
        (gone,) = (await world.forecast(picked=Picked(lengths="1-week"))).outside_rows["camp"]
        assert (gone.kind, gone.prior_year_count) == ("not_offered", 2)
        assert [(p.name, p.prior) for p in gone.prior_parts or []] == [("Session 6", 2)]
        for length in ("2-week", "2.5-week", "3-week"):
            assert (await world.forecast(picked=Picked(lengths=length))).outside_rows == {}

    @pytest.mark.asyncio
    async def test_a_split_into_two_lengths_compares_once_on_the_row_it_always_did(self) -> None:
        """Session 8 ran as one: North (1 week) carries the comparison for both, so South's length has none, and a
        total never sets half the program against the whole."""
        world = every_case()
        one = await world.forecast(picked=Picked(lengths="1-week"))
        north, total = row(one, "Session 8 North"), one.section_totals["camp"]
        assert (north.enrolled, north.compared_enrolled, north.participants_vs_prior_year) == (2, 5, -2)
        # Starter Camp 4, Session 7 1 and North 2, whose comparison counts both parts' 5
        assert (total.enrolled, total.compared_enrolled) == (7, 10)
        assert (total.prior_year_count, total.participants_vs_prior_year) == (3 + 7 + 2, -2)

        two = await world.forecast(picked=Picked(lengths="2-week"))
        south, total = row(two, "Session 8 South"), two.section_totals["camp"]
        assert (south.enrolled, south.prior_year_count, south.split_with) == (4, None, ["Session 8 North"])
        # North is out of view, so the page says how long it runs; North's own row compares, so it names none
        assert (south.split_length, north.split_length) == ("1-week", None)
        assert (total.enrolled, total.compared_enrolled) == (9 + 4 + 4, 9 + 4)
        assert total.participants_vs_prior_year == 13 - (13 + 5)

    @pytest.mark.asyncio
    async def test_a_split_led_by_a_session_with_no_dates_still_answers(self) -> None:
        """South's length ran nowhere last year, so By program length gives its own comparison, with no length for North."""
        world = every_case()
        lead, south = (
            next(s for s in world.current.values() if s.name == f"Session 8 {n}") for n in ("North", "South")
        )
        lead.end_date = ""
        south.end_date = south.start_date[:4] + "-12-30"
        result = await world.forecast()
        assert row(result, "Session 8 South").split_with == ["Session 8 North"]
        assert row(result, "Session 8 South").split_length is None
        assert result.lengths is not None
        own = [o for r in result.lengths.rows for o in r.by_session or [] if o.session_name == "Session 8 South"]
        assert [(o.split_with, o.split_length) for o in own] == [(["Session 8 North"], None)]

    @pytest.mark.asyncio
    async def test_a_total_that_compares_all_its_campers_says_nothing_more(self) -> None:
        for length in ("2.5-week", "3-week"):
            assert (await every_case().forecast(picked=Picked(lengths=length))).section_totals[
                "camp"
            ].compared_enrolled is None

    @pytest.mark.asyncio
    async def test_a_length_last_year_did_not_run_still_compares_its_sessions(self) -> None:
        result = await whole_summer().forecast(picked=Picked(lengths="2.5-week"))
        four = row(result, "Session 4")
        assert (four.enrolled, four.prior_year_count, four.participants_vs_prior_year) == (3, 5, -2)
        assert result.lengths is not None
        (half,) = result.lengths.rows
        assert (half.prior_year_count, half.participants_vs_prior_year, half.two_year_prior_count) == (None, None, 6)

    @pytest.mark.asyncio
    async def test_a_length_only_last_year_ran_has_its_length_row_alone(self) -> None:
        world = whole_summer()
        world.prior[9100006].end_date = "2026-09-10"
        result = await world.forecast(picked=Picked(lengths="4-week+"))
        assert result.sessions == []
        assert result.lengths is not None
        assert [(r.length, r.sessions, r.prior_year_count) for r in result.lengths.rows] == [("4-week+", [], 2)]
        assert result.length_teens_only is False

    @pytest.mark.asyncio
    async def test_a_length_only_a_teen_program_runs_says_so(self) -> None:
        """As Today's does: no camp session of the length, never a flat no program."""
        world = whole_summer()
        world.prior[9100006].end_date = "2026-09-10"
        world.current |= season(2027, (9100601, "Counselor In-Training", "scit", "06-14", "07-12", None))
        result = await world.forecast(picked=Picked(lengths="4-week+"))
        assert (result.sessions, result.length_teens_only) == ([], True)
        assert (await world.forecast(picked=Picked(lengths="2-week"))).length_teens_only is False
        assert (await world.forecast()).length_teens_only is False

    @pytest.mark.asyncio
    async def test_a_length_no_season_ran_has_no_row(self) -> None:
        result = await whole_summer().forecast(picked=Picked(lengths="4-week+"))
        assert result.lengths is not None
        assert (result.sessions, result.lengths.rows) == ([], [])

    @pytest.mark.asyncio
    async def test_a_retired_session_with_nobody_in_it_did_not_run(self) -> None:
        """No such program, not a gain on 0."""
        world = World(
            current=season(2027, (9100007, "Session 7", "main", "08-14", "08-20", None)),
            prior=season(2026, TWO, (9100006, "Session 6", "main", "08-16", "08-22", None)),
            held={2027: {9100007: (1, 2)}, 2026: {9100002: (5,)}},
        )
        world.prior[9100006].retired_at = "2026-12-01 00:00:00.000Z"
        result = await world.forecast(picked=Picked(lengths="1-week"))
        total = result.grand_total
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (2, None, None)
        assert result.lengths is not None
        assert result.lengths.rows[0].prior_year_count is None

    @pytest.mark.asyncio
    async def test_quests_and_teens_stay_out_whatever_the_page_asks_for(self) -> None:
        world = every_case()
        world.current.update(season(2027, (9100500, "Quest 1", "quest", "06-20", "07-03", None)))
        summer = await world.forecast([*CAMP, "quest", "scit", "tli"], picked=Picked(lengths="2-week"))
        assert summer.sessions == (await world.forecast(picked=Picked(lengths="2-week"))).sessions

    @pytest.mark.asyncio
    async def test_with_no_lineage_to_read_no_session_compares_and_the_length_does(self) -> None:
        repo = whole_summer().repo()
        with patch("api.services.forecast_service.load_session_lineages", side_effect=RuntimeError("no table")):
            result = await ForecastService(repo).calculate_forecast(
                year=2027, session_types=CAMP, today=TODAY, picked=Picked(lengths="2-week")
            )
        assert row(result, "Session 2").prior_year_count is None
        assert result.section_totals["camp"].prior_year_count is None
        assert result.lengths is not None
        assert result.lengths.rows[0].prior_year_count == 9
        assert result.not_loaded == ["pairing"]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("read", "broken", "part"),
        [
            ("fetch_sessions", 2026, "prior"),
            ("fetch_registration_dates", 2026, "prior"),
            ("fetch_sessions", 2025, "two_year"),
            ("fetch_registration_dates", 2025, "two_year"),
        ],
    )
    async def test_an_earlier_season_that_cannot_be_read_is_named(self, read: str, broken: int, part: str) -> None:
        repo = whole_summer().repo()
        works = getattr(repo, read).side_effect

        async def fails(year: int, *args: Any, **kwargs: Any) -> Any:
            if year == broken:
                raise RuntimeError("no table")
            return await works(year, *args, **kwargs)

        setattr(repo, read, AsyncMock(side_effect=fails))
        result = await ForecastService(repo).calculate_forecast(year=2027, session_types=CAMP, today=TODAY)
        assert result.not_loaded == [part]
        assert result.grand_total.enrolled > 0

    @pytest.mark.asyncio
    async def test_nothing_is_named_when_every_read_worked(self) -> None:
        assert (await whole_summer().forecast()).not_loaded == []


# ---------------------------------------------------------------------------
# Session fill's total is Forecast's
# ---------------------------------------------------------------------------

SUMMER = [*CAMP, "quest", "scit", "tli"]


def with_quests_and_teens(world: World) -> World:
    """Quest 1 ran both years, Quest 2 is new, Quest 3 and TLI are not offered in 2027."""
    current = season(
        2027,
        (9100501, "Quest 1", "quest", "06-20", "07-03", None),
        (9100502, "Quest 2", "quest", "07-05", "07-18", None),
        (9100601, "CIT", "scit", "06-20", "07-16", None),
    )
    prior = season(
        2026,
        (9100501, "Quest 1", "quest", "06-21", "07-04", None),
        (9100503, "Quest 3", "quest", "07-12", "07-25", None),
        (9100601, "CIT", "scit", "06-21", "07-17", None),
        (9100602, "TLI", "tli", "06-21", "07-17", None),
    )
    held = {
        2027: {**world.held[2027], 9100501: (1, 2), 9100502: (3, 4, 5), 9100601: (6,)},
        2026: {**world.held[2026], 9100501: (1,), 9100503: (3, 4), 9100601: (6, 7), 9100602: (8,)},
        2025: world.held.get(2025, {}),
    }
    return replace(world, current={**world.current, **current}, prior={**world.prior, **prior}, held=held)


def beyond(outside: Mapping[str, Iterable[Any]]) -> dict[str, list[Any]]:
    """Each section's grey rows, as last year has them."""
    return {
        section: [
            (r.kind, r.enrolled, r.prior_year_count, [(p.name, p.prior) for p in r.prior_parts or []]) for r in rows
        ]
        for section, rows in outside.items()
    }


@pytest.mark.asyncio
class TestTodaysTotalIsForecasts:
    """Every session this year against every session last year (owner, 2026-12-23), by one rule on both pages.

    Left out of the fixture on purpose: a camper who gave up a second place in the SAME session. On a past day Pace
    then reads one low (``_further_places`` in ``velocity_service.py``), a known gap that is not this rule's.
    """

    @staticmethod
    def _adds_up(today: Any) -> None:
        """The rows and the grey ones make the total's change; a session with no match is all gain."""
        grey = [r for rows in today.total.outside_rows.values() for r in rows]
        assert sum(r.prior or 0 for r in today.rows) + sum(r.prior_year_count or 0 for r in grey) == today.total.prior
        rows = sum(
            (r.enrolled if r.compared_enrolled is None else r.compared_enrolled) - (r.prior or 0)
            for r in today.rows
            if r.prior is not None or not r.split_with
        )
        change = today.total.compared_enrolled - today.total.prior
        assert rows + sum((r.enrolled or 0) - (r.prior_year_count or 0) for r in grey) == change

    @pytest.mark.parametrize("length", [None, *LENGTHS])
    async def test_camp_for_every_length_and_for_none(self, length: SessionLength | None) -> None:
        world = every_case(goals=ALL_GOALS)
        today, forecast = (
            await world.today(picked=Picked(lengths=length)),
            await world.forecast(picked=Picked(lengths=length)),
        )
        total = forecast.section_totals["camp"]
        assert (sum(r.enrolled for r in today.rows), today.total.prior) == (total.enrolled, total.prior_year_count)
        assert beyond(today.total.outside_rows) == beyond(forecast.outside_rows)
        if today.total.prior is not None:
            forecast_compares = total.enrolled if total.compared_enrolled is None else total.compared_enrolled
            assert today.total.compared_enrolled == forecast_compares
            self._adds_up(today)

    async def test_with_nothing_picked_pace_and_the_lengths_end_on_it_too(self) -> None:
        world = every_case()
        today = await world.today()
        now = sum(r.enrolled for r in today.rows)
        assert await world.pace() == (now, today.total.prior)
        enrolled = {r.session_cm_id: r.enrolled for r in today.rows}
        assert sum(enrolled[sid] for r in today.lengths.rows for sid in r.session_cm_ids) == now
        assert sum(r.prior or 0 for r in today.lengths.rows) == today.total.prior
        # Session 7 is new and counts; Session 6 is not offered and does too, on a grey row
        assert beyond(today.total.outside_rows) == {
            "camp": [("not_offered", None, 2, [("Session 6", 2)]), ("repeats", 2, 2, [])]
        }

    @pytest.mark.parametrize("length", LENGTHS)
    async def test_with_a_length_picked_pace_reads_the_lengths_own_row(self, length: SessionLength) -> None:
        """The whole length on both; Session fill's total is its sessions' own matches, so the two can differ."""
        world = every_case()
        today = await world.today(picked=Picked(lengths=length))
        row = today.lengths.rows[0] if today.lengths else None
        assert await world.pace(length) == (sum(r.enrolled for r in today.rows), row.prior if row else None)

    async def test_all_summer_is_forecasts_grand_total(self) -> None:
        world = with_quests_and_teens(every_case())
        today, forecast = await world.today(SUMMER), await world.forecast(SUMMER)
        assert today.total.prior == forecast.grand_total.prior_year_count
        assert sum(r.enrolled for r in today.rows) == forecast.grand_total.enrolled
        assert beyond(today.total.outside_rows) == beyond(forecast.outside_rows)
        assert beyond(today.total.outside_rows)["quest"] == [("not_offered", None, 2, [("Quest 3", 2)])]
        assert beyond(today.total.outside_rows)["teen"] == [("not_offered", None, 1, [("TLI", 1)])]
        self._adds_up(today)

    @pytest.mark.parametrize("link", LINKS)
    async def test_every_kind_of_link(self, link: str) -> None:
        today, forecast = await LINKS[link].today(), await LINKS[link].forecast()
        assert today.total.prior == forecast.section_totals["camp"].prior_year_count
        assert beyond(today.total.outside_rows) == beyond(forecast.outside_rows)
        self._adds_up(today)

    async def test_one_session_picked_has_its_rows_alone(self) -> None:
        """Nothing changes there: the page adds up the session's own cabin groups, or its parts."""
        for sid in (9100002, 9100081, 9100053):
            assert (await every_case().today(picked=Picked(sid))).total is None

    async def test_no_same_day_has_no_total_to_compare(self) -> None:
        world = every_case()
        with patch.dict(REG_DATES, {2026: {}}):
            assert (await world.today()).total is None

    async def test_a_season_that_ran_nothing_in_scope_compares_nothing(self) -> None:
        world = replace(LINKS["plain link"], prior={}, held={2027: {9100002: (1, 2)}})
        total = (await world.today()).total
        assert (total.prior, total.outside_rows) == (None, {})


@pytest.mark.asyncio
class TestSeveralPicked:
    """Several sessions, kinds or lengths at once (#3513): the rows picked, each as it is with nothing picked, and one
    total. A kind picked whole compares with everything it ran last year, a session with its own match."""

    @staticmethod
    def _picked_rows(whole: Any, ids: set[int], teens: Collection[str] = ()) -> list[Any]:
        every = whole.sessions if isinstance(whole, ForecastResponse) else whole.rows
        return [
            r
            for r in every
            if r.session_cm_id in ids or (getattr(r, "parent_cm_id", None) in ids) or r.session_type in teens
        ]

    async def test_two_sessions_show_their_rows_and_add_them_up(self) -> None:
        world = with_quests_and_teens(every_case(goals=ALL_GOALS))
        types, pick = [*CAMP, "quest"], Picked((9100501, 9100002))
        today, forecast = await world.today(types, picked=pick), await world.forecast(types, picked=pick)
        ids = {9100002, 9100501}
        assert today.rows == self._picked_rows(await world.today(types), ids)
        assert forecast.sessions == self._picked_rows(await world.forecast(types), ids)
        assert [r.session_name for r in today.rows] == ["Session 2", "Quest 1"]
        # What each compares with alone, added up; nothing they do not continue is counted or listed
        assert today.total.prior == forecast.grand_total.prior_year_count == 13 + 1
        assert forecast.grand_total.enrolled == sum(r.enrolled for r in today.rows)
        assert (today.total.outside_rows, forecast.outside_rows) == ({}, {})
        assert (today.lengths, forecast.lengths, today.picked_parts) == (None, None, None)
        assert today.headline_prior == 14

    async def test_a_part_of_a_split_beside_another_session_brings_every_part(self) -> None:
        world = every_case()
        pick = Picked((9100003, 9100091))
        today, forecast = await world.today(picked=pick), await world.forecast(picked=pick)
        ids = {9100003, 9100091, 9100092}
        assert today.rows == self._picked_rows(await world.today(), ids)
        assert forecast.sessions == self._picked_rows(await world.forecast(), ids)
        assert today.total.prior == forecast.grand_total.prior_year_count
        assert beyond(today.total.outside_rows) == beyond(forecast.outside_rows)
        assert today.headline_prior == today.total.prior  # nobody held two of them last year

    async def test_whole_quests_compare_with_all_they_ran_and_a_session_with_its_match(self) -> None:
        world = with_quests_and_teens(every_case())
        types, pick = [*CAMP, "quest"], Picked(9100002, kinds=("quest",))
        today, forecast = await world.today(types, picked=pick), await world.forecast(types, picked=pick)
        assert [r.session_name for r in today.rows] == ["Session 2", "Quest 1", "Quest 2"]
        # Session 2's 13, and the quests' 3: Quest 3 is not offered any more and still counts
        assert today.total.prior == forecast.grand_total.prior_year_count == 13 + 3
        gone = {"quest": [("not_offered", None, 2, [("Quest 3", 2)])]}
        assert beyond(today.total.outside_rows) == beyond(forecast.outside_rows) == gone
        assert today.headline_prior == 13 + 3
        assert (today.lengths, forecast.lengths) == (None, None)

    async def test_with_no_lineage_to_read_a_mix_has_no_total_to_compare_with(self) -> None:
        """Session 2's match is unknown, so last year's quests alone would read as a gain."""
        repo = with_quests_and_teens(every_case()).repo()
        with patch("api.services.forecast_service.load_session_lineages", side_effect=RuntimeError("no table")):
            result = await ForecastService(repo).calculate_forecast(
                year=2027, session_types=[*CAMP, "quest"], today=TODAY, picked=Picked(9100002, kinds=("quest",))
            )
        assert row(result, "Session 2").prior_year_count is None
        assert result.grand_total.prior_year_count is None

    async def test_whole_at_camp_beside_a_quest_keeps_its_total_and_its_lengths(self) -> None:
        world = with_quests_and_teens(every_case(goals=ALL_GOALS))
        types, pick = [*CAMP, "quest"], Picked(9100501, kinds=CAMP)
        today, forecast = await world.today(types, picked=pick), await world.forecast(types, picked=pick)
        camp_today, camp = await world.today(), await world.forecast()
        assert forecast.section_totals["camp"] == camp.section_totals["camp"]
        assert forecast.section_totals["quest"].prior_year_count == 1
        assert (today.lengths, forecast.lengths) == (camp_today.lengths, camp.lengths)
        assert today.total.prior == camp_today.total.prior + 1
        assert "quest" not in beyond(forecast.outside_rows)

    async def test_a_teen_program_beside_a_session_is_its_own_row(self) -> None:
        world = with_quests_and_teens(every_case())
        types, pick = [*CAMP, "quest", "scit"], Picked(9100002, kinds=("scit",))
        today, forecast = await world.today(types, picked=pick), await world.forecast(types, picked=pick)
        assert [r.session_name for r in today.rows] == ["Session 2", "SCIT"]
        assert [r.session_name for r in top_rows(forecast)] == ["Session 2", "SCIT"]
        assert today.total.prior == forecast.grand_total.prior_year_count == 13 + 2
        assert beyond(forecast.outside_rows) == {}
        page = await SessionAvailabilityService(world.repo()).calculate_availability(2027, types, pick)
        assert [s.session_cm_id for s in page.sessions] == [9100002]
        assert [t.session_type for t in page.teen_sessions] == ["scit"]

    async def test_two_lengths_are_one_total_of_every_session_that_long(self) -> None:
        world = every_case(goals=ALL_GOALS)
        two: tuple[SessionLength, ...] = ("1-week", "3-week")
        pick = Picked(lengths=two)
        today, forecast = await world.today(picked=pick), await world.forecast(picked=pick)
        whole = await world.forecast()
        assert forecast.lengths is not None
        assert whole.lengths is not None
        assert forecast.lengths.rows == [r for r in whole.lengths.rows if r.length in two]
        each = [await world.today(picked=Picked(lengths=length)) for length in two]
        assert today.lengths.rows == [r for one in each for r in one.lengths.rows]
        assert sorted(r.session_cm_id for r in today.rows) == sorted(r.session_cm_id for one in each for r in one.rows)
        assert today.length.prior == sum(one.length.prior for one in each)
        assert (today.length.durations, today.length.not_run, today.durations) == ([*two], [], [*two])
        # Forecast's table of lengths adds them up too, against every earlier session that long
        total = forecast.lengths.total
        assert total is not None
        assert total.enrolled == sum(r.enrolled for r in forecast.lengths.rows) == sum(r.enrolled for r in today.rows)
        assert total.prior_year_count == today.length.prior
        assert total.participants_vs_prior_year == total.enrolled - today.length.prior
        page = await VelocityService(world.repo()).get_velocity(
            2027, compare_years=[2026], session_types=CAMP, today=TODAY, picked=pick
        )
        assert (page.daily[-1].enrolled, page.prior_years[0].at_current_point) == (total.enrolled, today.length.prior)

    async def test_a_picked_length_last_year_did_not_run_is_named_beside_one_it_did(self) -> None:
        world = every_case()
        gone: SessionLength = next(r.length for r in (await world.today()).lengths.rows if r.prior is None)
        today = await world.today(picked=Picked(lengths=(gone, "3-week")))
        assert today.length.not_run == [gone]
        assert today.length.missing_year is None
        assert today.length.prior == (await world.today(picked=Picked(lengths="3-week"))).length.prior
