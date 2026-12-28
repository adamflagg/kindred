"""Geographic with two seasons: a place's list of last season's campers is as long as the number it was opened from.

Last season is counted on the same registration day as this one (``same_point_of``), so its list reads that day too
(``as_of``), and for the sessions a picked one compares with (``picked_in``). A list of the season as it ended would name
campers who came later and leave out those who had a spot on that day and gave it up since.
"""

from collections.abc import Callable
from datetime import date, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import metrics
from api.schemas.metrics import DrilldownAttendee
from api.services.drilldown_service import DrilldownService
from api.services.metrics_cache import MetricsCache
from api.services.registration_service import RegistrationService
from api.utils.session_metrics import Picked
from bunking.auth_middleware import AuthUser, get_current_user
from tests.unit.api import test_picked_session_last_year as picked
from tests.unit.api.test_velocity_added_in import LAST_YEAR, SECOND
from tests.unit.api.test_velocity_enrolled import AG, CAMP, S1, S2, SESSIONS, STARTS, Charges, _app, _on, _repo

CANCELLED = 32
DAY = 10  # this season's registration day
CITIES = {0: "Springfield, IL", 1: "Riverside, CA", 2: "Hillcrest, OR"}


def _last_season() -> list[Any]:
    apps = [
        _app(1, 0, 1, year=2026),
        _app(1, 0, 1, sid=S2, year=2026),  # in two sessions
        _app(2, 0, 20, year=2026),  # approved after the day: not enrolled on it
        _app(3, 0, 20, year=2026),  # charged on day 8, the status date moved again later
        _app(4, 0, 30, year=2026, status_id=CANCELLED),  # had a spot on the day, gave it up since
        _app(5, 0, 8, year=2026, status_id=CANCELLED),  # gone by the day
        _app(6, 2, 5, sid=AG, year=2026),
        _app(7, 2, 5, sid=S2, year=2026),
        _app(8, 0, sid=S1, year=2026, status_id=8),  # waitlisted
    ]
    for app in apps:
        app.expand["session"] = SESSIONS[2026][app.expand["session"].cm_id]
    return apps


CHARGES: Charges = {2026: {(3, S1): 8, (4, S1): 1, (5, S1): 1}}


def _with_places(repo: Any) -> Any:
    """Everybody lives, studies and prays somewhere, so the places add up to the campers."""
    campers: Callable[[int], dict[int, Any]] = repo.fetch_persons.side_effect

    def persons(year: int) -> dict[int, Any]:
        return {
            pid: SimpleNamespace(
                **vars(person),
                year=year,
                first_name=f"Camper{pid}",
                last_name="Testfamily",
                normalized_city=CITIES[pid % 3],
                normalized_school="Oak Valley Elementary" if pid % 2 else "Riverside Elementary",
                normalized_congregation="Beth Test",
                years_at_camp=1,
            )
            for pid, person in campers(year).items()
        }

    repo.fetch_persons.side_effect = persons
    repo.fetch_drilldown_households.return_value = {}
    return repo


def _served() -> Any:
    records = {2026: _last_season(), 2027: []}
    repo = _repo(records, CHARGES)
    repo.fetch_persons.side_effect = lambda year: {a.person_id: a.expand["person"] for a in records[year]}
    return _with_places(repo)


async def _list(repo: Any, kind: str, place: str, **ask: Any) -> list[DrilldownAttendee]:
    return await DrilldownService(repo).get_attendees_for_breakdown(2026, kind, place, session_types=CAMP, **ask)


async def _agree(repo: Any, *, today: date, pick: Picked = Picked(), same_point: bool = True) -> int:
    """Every place's number against its own list; how many campers its cities add up to."""
    page = await RegistrationService(repo).calculate_registration(
        2026, CAMP, same_point_of=2027 if same_point else None, today=today, picked=pick
    )
    as_of = date.fromisoformat(page.as_of_date) if page.as_of_date else None
    assert (as_of is not None) is same_point
    counts = {("city", c.city): c.count for c in page.by_city}
    counts |= {("school", s.school): s.count for s in page.by_school}
    counts |= {("synagogue", s.synagogue): s.count for s in page.by_synagogue}
    lists = {key: len(await _list(repo, *key, as_of=as_of, picked=pick)) for key in counts}
    assert lists == counts
    return sum(c.count for c in page.by_city)


@pytest.mark.asyncio
class TestTheListIsTheNumber:
    @pytest.mark.parametrize("day", [0, 1, 4, DAY, 25, 40])
    async def test_on_every_registration_day(self, day: int) -> None:
        total = await _agree(_served(), today=STARTS[2027] + timedelta(days=day))
        assert total == {0: 0, 1: 3, 4: 3, DAY: 5, 25: 6, 40: 5}[day]

    async def test_at_the_final_once_the_season_is_over(self) -> None:
        assert await _agree(_served(), today=STARTS[2027], same_point=False) == 5

    @pytest.mark.parametrize("same_point", [True, False])
    async def test_with_a_session_picked_in_this_season(self, same_point: bool) -> None:
        """The pick's id means nothing last year: its match and the sessions added to it are read, as the number is."""
        repo = _with_places(picked._served(LAST_YEAR))
        pick = Picked(SECOND, picked_in=2027)
        assert await _agree(repo, today=picked.DAY, pick=pick, same_point=same_point) == (13 if same_point else 16)


@pytest.mark.asyncio
class TestTheRows:
    async def _all(self) -> dict[int, DrilldownAttendee]:
        day = STARTS[2026] + timedelta(days=DAY)
        return {r.person_id: r for r in await _list(_served(), "synagogue", "Beth Test", as_of=day)}

    async def test_who_is_on_it(self) -> None:
        assert set(await self._all()) == {1, 3, 4, 6, 7}

    async def test_everybody_on_it_reads_as_enrolled_with_the_day_they_got_their_spot(self) -> None:
        """A camper who left since still had a spot that day; CampMinder's own date is now the day they left."""
        rows = await self._all()
        assert {r.status for r in rows.values()} == {"enrolled"}
        assert {pid: (r.enrollment_date or "")[:10] for pid, r in rows.items()} == {
            1: _on(1, 2026),
            3: _on(8, 2026),
            4: _on(1, 2026),
            6: _on(5, 2026),
            7: _on(5, 2026),
        }
        # The browser reads this one as a moment in California: midday, so it can't slip to the day before
        assert all((r.enrollment_date or "").endswith(" 12:00:00.000Z") for r in rows.values())

    async def test_registered_stays_the_day_the_family_applied(self) -> None:
        rows = await self._all()
        assert {pid: r.effective_date for pid, r in rows.items()} == {
            1: _on(0, 2026),
            3: _on(0, 2026),
            4: _on(0, 2026),
            6: _on(2, 2026),
            7: _on(2, 2026),
        }

    async def test_a_camper_in_two_sessions_is_one_row_with_both(self) -> None:
        one = (await self._all())[1]
        assert [s.session_cm_id for s in one.sessions] == [S1, S2]
        assert [(s.enrollment_date or "")[:10] for s in one.sessions] == [_on(1, 2026)] * 2


class TestTheRoute:
    """``as_of`` and ``picked_in`` are Geographic's: any other list would ignore them and answer with the wrong campers."""

    @pytest.fixture
    def client(self, monkeypatch: pytest.MonkeyPatch) -> Any:
        monkeypatch.setenv("AUTH_MODE", "bypass")
        monkeypatch.setenv("SKIP_PB_AUTH", "true")
        monkeypatch.setenv("METRICS_SQL_ENABLED", "false")
        empty_pb = MagicMock()
        empty_pb.collection.return_value.get_full_list.return_value = []
        with (
            patch("api.routers.metrics.pb", empty_pb),
            patch("api.routers.metrics.metrics_cache", MetricsCache(ttl_seconds=300, max_size=100)),
            patch("api.routers.metrics.schedule_aid_warm"),
        ):
            from api.main import create_app

            yield TestClient(create_app(), raise_server_exceptions=False)

    @pytest.mark.parametrize("ask", ["as_of=2025-11-22", "picked_in=2027&session_cm_id=1000001"])
    @pytest.mark.parametrize("kind", ["gender", "waitlist_total", "cancellation_total"])
    def test_other_lists_refuse_them(self, client: TestClient, ask: str, kind: str) -> None:
        url = f"/api/metrics/drilldown?year=2026&breakdown_type={kind}&breakdown_value=F&{ask}"
        response = client.get(url)
        assert response.status_code == 422, response.text[:200]
        assert "city, school and synagogue" in response.text

    @pytest.mark.parametrize("kind", ["city", "school", "synagogue"])
    def test_the_places_take_them(self, client: TestClient, kind: str) -> None:
        url = f"/api/metrics/drilldown?year=2026&breakdown_type={kind}&breakdown_value=Springfield"
        assert client.get(f"{url}&as_of=2025-11-22&picked_in=2027").status_code == 200

    @pytest.mark.parametrize("extra", ["status_filter=waitlisted", "compare_year=2025"])
    def test_a_past_day_lists_enrolled_campers_only(self, client: TestClient, extra: str) -> None:
        url = "/api/metrics/drilldown?year=2026&breakdown_type=city&breakdown_value=Springfield&as_of=2025-11-22"
        response = client.get(f"{url}&{extra}")
        assert response.status_code == 422, response.text[:200]
        assert "enrolled campers only" in response.text


SENTENCES = ["We belong to Quillfeather Shul", "Pilar attends Quillfeather Shul"]


def _with_sentences() -> Any:
    repo = _served()
    named: Callable[[int], dict[int, Any]] = repo.fetch_persons.side_effect

    def persons(year: int) -> dict[int, Any]:
        found = named(year)
        for pid, sentence in zip((1, 8), SENTENCES, strict=True):
            found[pid].normalized_congregation = sentence
        return found

    repo.fetch_persons.side_effect = persons
    return repo


@pytest.mark.asyncio
class TestTheClickOnOtherAnswers:
    """Ruling 219: without metrics.geo "Other answers" lists its campers, and a guessed sentence lists nobody."""

    async def _ids(self, *permissions: str, place: str, status: str = "enrolled") -> set[int]:
        user = AuthUser("reader", email="reader@example.com", display_name="R", groups=[], is_admin=False)
        user.permissions = set(permissions)
        app = FastAPI()
        app.include_router(metrics.router)
        app.dependency_overrides[get_current_user] = lambda: user
        no_saves = MagicMock()
        no_saves.collection.return_value.get_full_list.return_value = []
        with (
            patch("api.routers.metrics._create_repository", return_value=_with_sentences()),
            patch("api.routers.metrics.pb", no_saves),
        ):
            params: dict[str, str | int] = {
                "year": 2026,
                "breakdown_type": "synagogue",
                "breakdown_value": place,
                "status_filter": status,
            }
            response = TestClient(app).get("/api/metrics/drilldown", params=params)
        assert response.status_code == 200, response.text
        assert not any(sentence in response.text for sentence in SENTENCES)
        return {row["person_id"] for row in response.json()}

    @pytest.mark.parametrize(("status", "camper"), [("enrolled", 1), ("waitlisted", 8)])
    async def test_without_the_permission(self, status: str, camper: int) -> None:
        assert await self._ids(place="Other answers", status=status) == {camper}
        assert [await self._ids(place=sentence, status=status) for sentence in SENTENCES] == [set(), set()]

    @pytest.mark.parametrize(("status", "lists"), [("enrolled", [{1}, set()]), ("waitlisted", [set(), {8}])])
    async def test_with_it_each_sentence_lists_its_own_camper(self, status: str, lists: list[set[int]]) -> None:
        assert await self._ids("metrics.geo", place="Other answers", status=status) == set()
        assert [await self._ids("metrics.geo", place=s, status=status) for s in SENTENCES] == lists
