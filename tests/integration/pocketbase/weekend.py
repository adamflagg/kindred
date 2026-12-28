"""Weekends on the scratch PocketBase, and the lodging services pointed at them.

`Weekend` is an empty one. `family_weekend` and `adult_weekend` are the same thing with people on it, all made up:
the names come from tests/fixtures/fictional_people.json, and nothing here was copied from a real database.

Import this inside a fixture, never at the top of a test file. The api package reads its settings when it is
imported, and tests/unit/api/conftest.py has to set AUTH_MODE before that happens; pytest collects this folder first.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from itertools import count
from typing import Any

import bunking  # noqa: F401 -- before any api module: importing api first runs into a cycle between the two
from api.dependencies import lodging_cache
from api.schemas.lodging import PushExecuteRequest, PushExecuteResponse, WeekendRosterResponse
from api.schemas.lodging_friend_groups import FriendGroup, FriendGroupCreateRequest, FriendGroupUpdateRequest
from api.services.lodging_friend_group_service import LodgingFriendGroupRepository, LodgingFriendGroupService
from api.services.lodging_repository import LodgingRepository
from api.services.lodging_roster_service import LodgingRosterService
from api.services.lodging_write_service import LodgingWriteService
from tests.integration.pocketbase.conftest import ScratchPocketBase

YEAR = 2026
STAFF = "staff@example.com"
TABLES = ("lodging_write_ins", "lodging_write_in_pushes", "lodging_friend_groups", "lodging_friend_group_members")
ENROLLED, CANCELLED = 2, 32
_weekends = count(1000001)
_households = count(2100001)
_people = count(3200001)


class Weekend:
    """One weekend with three cabins and an empty scenario. Each test gets its own."""

    def __init__(self, scratch: ScratchPocketBase, session_type: str = "family") -> None:
        self.scratch = scratch
        self.pb = scratch.pb
        self.cm_id = next(_weekends)
        self.session = self.create(
            "camp_sessions",
            cm_id=self.cm_id,
            name=f"{session_type.capitalize()} weekend {self.cm_id}",
            year=YEAR,
            start_date="2026-09-04",
            end_date="2026-09-07",
            session_type=session_type,
        )
        self.scenario = self.create("saved_scenarios", name="Plan", session=self.session, year=YEAR)
        area = self.create("lodging_areas", name="Meadow", code=f"meadow-{self.cm_id}", year=YEAR)
        self.units = {
            name: self.create(
                "lodging_units",
                area=area,
                name=name,
                code=f"{name}-{self.cm_id}",
                year=YEAR,
                sleeps=4,
                is_active=True,
                inventory_class="family_pool",
            )
            for name in ("cedar", "fern", "aspen")
        }
        self.writes = LodgingWriteService(LodgingRepository(self.pb))
        self.groups = LodgingFriendGroupService(LodgingRepository(self.pb), LodgingFriendGroupRepository(self.pb))

    def create(self, table: str, **body: Any) -> str:
        return str(self.pb.collection(table).create(body).id)

    def household(self, title: str, *adults: str) -> tuple[str, int]:
        """A household and the adults its form names: (record id, CampMinder id)."""
        cm_id = next(_households)
        record_id = self.create("households", cm_id=cm_id, year=YEAR, mailing_title=title)
        for number, name in enumerate(adults, start=1):
            self.create("family_camp_adults", household=record_id, year=YEAR, adult_number=number, name=name)
        return record_id, cm_id

    def register(
        self, name: str, household: tuple[str, int], birthdate: str = "", age: float = 0, *, status_id: int = ENROLLED
    ) -> int:
        """One person and their registration for this weekend. Returns their CampMinder id."""
        cm_id = next(_people)
        first, _, last = name.partition(" ")
        record_id, household_cm_id = household
        person = self.create(
            "persons",
            cm_id=cm_id,
            year=YEAR,
            first_name=first,
            last_name=last,
            birthdate=birthdate,
            age=age,  # CampMinder's own, years.months
            household=record_id,
            household_id=household_cm_id,
        )
        self.create("attendees", person=person, person_id=cm_id, session=self.session, year=YEAR, status_id=status_id)
        return cm_id

    def place(self, *units: str, household: int = 0, person: int = 0) -> None:
        """What the nightly writes: one household or one person in one cabin, or across several."""
        self.create(
            "lodging_assignments",
            session=self.session,
            session_cm_id=self.cm_id,
            year=YEAR,
            household_cm_id=household,
            person_cm_id=person,
            units=[self.units[unit] for unit in units],
            source="campminder_sync",
        )

    async def roster(self) -> WeekendRosterResponse:
        """The live board's roster, from the service the API route calls.

        Its reads are cached by year for the whole process. The sync clears that cache after it writes; these rows
        are written behind its back, so clear it here, and again so that no later test is served them.
        """
        lodging_cache.invalidate_all()
        try:
            return await LodgingRosterService(LodgingRepository(self.pb)).build_roster(YEAR, self.cm_id)
        finally:
            lodging_cache.invalidate_all()

    def write_in(self, unit: str, name: str, *, scenario: bool = False, **extra: Any) -> None:
        row = {"unit": self.units[unit], "session": self.session, "session_cm_id": self.cm_id, "year": YEAR}
        body = {**row, "occupant_name": name, **extra}
        if scenario:
            self.create("lodging_write_ins_draft", **body, scenario=self.scenario)
        else:
            self.create("lodging_write_ins", **body)

    def live(self) -> list[tuple[str, str, int, str, str]]:
        """(cabin, occupant, party size, note, Jotform link) for everyone on the live board."""
        cabins = {record_id: name for name, record_id in self.units.items()}
        rows: list[Any] = self.pb.collection("lodging_write_ins").get_full_list(
            query_params={"filter": f"session_cm_id = {self.cm_id}"}
        )
        return sorted((cabins[r.unit], r.occupant_name, r.party_size, r.note, r.write_in_key) for r in rows)

    def pushes(self) -> list[Any]:
        return list(
            self.pb.collection("lodging_write_in_pushes").get_full_list(
                query_params={"filter": f"session_cm_id = {self.cm_id}"}
            )
        )

    def everything(self) -> dict[str, dict[str, Any]]:
        """Every row in every table these saves touch, record ids and timestamps included."""
        return {
            table: {row.id: vars(row) for row in self.pb.collection(table).get_full_list(batch=1000)}
            for table in TABLES
        }

    async def push(self) -> PushExecuteResponse:
        """Push the scenario, taking its side of everything."""
        preview = await self.writes.preview_push(YEAR, self.cm_id, self.scenario)
        take: dict[str, Any] = {"conflict": "scenario", "remove": "remove"}
        decisions = {b.key: take[b.cls] for b in preview.buildings if b.cls in take}
        request = PushExecuteRequest(
            year=YEAR, session_cm_id=self.cm_id, scenario=self.scenario, digest=preview.digest, decisions=decisions
        )
        return await self.writes.execute_push(request, pushed_by=STAFF)

    async def undo(self, push_id: str) -> tuple[int, int]:
        out = await self.writes.unpush(push_id, YEAR, self.cm_id)
        return out.deleted, out.restored

    async def group(self, *households: int) -> str:
        request = FriendGroupCreateRequest(
            year=YEAR, session_cm_id=self.cm_id, name="Carpool", color="#22c55e", household_cm_ids=list(households)
        )
        return (await self.groups.create_group(request, STAFF)).group_id

    async def edit_group(self, group_id: str, **edit: Any) -> FriendGroup:
        return await self.groups.update_group(group_id, FriendGroupUpdateRequest(**edit), STAFF)

    async def saved_groups(self) -> list[tuple[str, list[int]]]:
        listed = await self.groups.list_groups(YEAR, self.cm_id)
        return [(g.name, sorted(m.household_cm_id for m in g.members)) for g in listed.groups]

    @contextmanager
    def refusing(self, event: str, table: str, when: str) -> Iterator[None]:
        """While this is open, the database refuses the one write described."""
        self.scratch.sql(
            f"CREATE TRIGGER scratch_refusal BEFORE {event} ON {table} WHEN {when} "
            "BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"
        )
        try:
            yield
        finally:
            self.scratch.sql("DROP TRIGGER scratch_refusal")


def family_weekend(scratch: ScratchPocketBase) -> Weekend:
    """Three families at a family weekend, and one that cancelled.

    The Thornquists have cedar. The Birdsongs, with a baby, have fern and aspen together. The Umbers have a cabin at
    another weekend and none at this one. The Marchbanks cancelled, and their old cabin row is still there.
    """
    weekend = Weekend(scratch)

    # A form has five places for adults, and the ones a family leaves alone come through blank or as "n/a".
    thornquist = weekend.household("The Thornquist Family", "Lucinda Thornquist", "Orson Thornquist", "n/a")
    weekend.register("Barnaby Thornquist", thornquist, "2018-06-02", 8.03)
    weekend.register("Clementine Thornquist", thornquist, "2016-03-14", 10.05)
    weekend.place("cedar", household=thornquist[1])

    birdsong = weekend.household("The Birdsong Family", "Quiana Birdsong")
    weekend.register("Tariq Birdsong", birdsong, "2026-02-11", 0.06)
    weekend.register("Pilar Birdsong", birdsong, "2019-01-20", 7.07)
    weekend.place("fern", "aspen", household=birdsong[1])

    umber = weekend.household("The Umber Family", "Margaret Umber")
    weekend.register("Desmond Umber", umber, "2017-10-05", 8.1)
    Weekend(scratch).place("cedar", household=umber[1])

    marchbanks = weekend.household("The Marchbanks Family", "Kathryn Marchbanks")
    weekend.register("Walter Marchbanks", marchbanks, "2015-08-30", 11.0, status_id=CANCELLED)
    weekend.place("aspen", household=marchbanks[1])
    return weekend


def adult_weekend(scratch: ScratchPocketBase) -> Weekend:
    """Four guests at an adult weekend, each with a registration of their own, and one who cancelled.

    Two of one household share cedar, one has fern and one has no cabin yet.
    """
    weekend = Weekend(scratch, "adult")

    winterbourne = weekend.household("Theodore and Celeste Winterbourne")
    for name in ("Theodore Winterbourne", "Celeste Winterbourne"):
        weekend.place("cedar", person=weekend.register(name, winterbourne))
    weekend.place("fern", person=weekend.register("Greta Nakagawa", weekend.household("Greta Nakagawa")))
    weekend.register("Yolanda Wadsworth", weekend.household("Yolanda Wadsworth"))
    cancelled = weekend.register("Fergus Corrigan", weekend.household("Fergus Corrigan"), status_id=CANCELLED)
    weekend.place("aspen", person=cancelled)
    return weekend
