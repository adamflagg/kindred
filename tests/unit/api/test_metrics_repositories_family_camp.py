"""What both metrics repositories read for the people on a Family Camp weekend and its two prices (#3696)."""

import sqlite3
from collections.abc import Iterator
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.services.metrics_repository import FamilyRate, MetricsRepository
from api.services.metrics_sql_repository import MetricsSQLRepository


@pytest.fixture
def db() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.executescript("""
        CREATE TABLE persons (id TEXT, cm_id INTEGER, year INTEGER);
        CREATE TABLE custom_field_defs (id TEXT, cm_id INTEGER, name TEXT);
        CREATE TABLE person_custom_values (field_definition TEXT, person TEXT, year INTEGER, value TEXT);
        CREATE TABLE households (id TEXT, cm_id INTEGER, year INTEGER);
        CREATE TABLE family_camp_adults (household TEXT, year INTEGER, name TEXT, first_name TEXT, last_name TEXT);
        CREATE TABLE financial_transactions
            (year INTEGER, person_cm_id INTEGER, description TEXT, amount REAL, is_reversed INTEGER);
        CREATE TABLE camp_sessions
            (cm_id INTEGER, year INTEGER, session_type TEXT, family_rate_standard REAL, family_rate_infant REAL);
        INSERT INTO persons VALUES ('p1', 1001, 2027), ('p2', 1002, 2027), ('p1_26', 1001, 2026);
        INSERT INTO custom_field_defs VALUES ('fd', 209430, 'Total Adults-FC'),
            ('fd_other', 36528, 'Family Camp-Anything else'), ('fd_more', 36525, 'Family Camp-Additional Adults');
        INSERT INTO person_custom_values VALUES
            ('fd', 'p1', 2027, '2'), ('fd', 'p2', 2027, ''), ('fd', 'p1_26', 2026, '4'), ('fd_other', 'p2', 2027, '9'),
            ('fd_more', 'p2', 2027, 'Greta Voss (aunt)');
        INSERT INTO households VALUES ('h1', 2001, 2027), ('h2', 2002, 2027), ('h1_26', 2001, 2026);
        INSERT INTO family_camp_adults VALUES
            ('h1', 2027, 'Quiana Voss', '', ''), ('h1', 2027, '', 'Orson', 'Voss'), ('h2', 2027, '', '', ''),
            ('h1_26', 2026, 'Greta Voss', '', '');
        INSERT INTO financial_transactions VALUES
            (2027, 1001, 'Family Camp 1 - Infant', 250, 0), (2027, 1002, 'Family Camp 1 - Child', 500, 0),
            (2027, 1003, 'Family Camp 1 - Infant', 250, 1), (2027, 1004, 'Family Camp 1 - Infant', -250, 0),
            (2026, 1005, 'Family Camp 1 - Infant', 250, 0), (2027, 0, 'Family Camp 1 - Infant', 250, 0);
        INSERT INTO camp_sessions VALUES
            (4001, 2027, 'family', 500, 250), (4002, 2027, 'family', 500, 0), (4003, 2027, 'family', 0, 0),
            (4001, 2026, 'family', 450, 200), (1001, 2027, 'main', 0, 0);
    """)
    yield conn
    conn.close()


@pytest.mark.asyncio
class TestTheSqlRepository:
    async def test_total_adults_as_typed_by_person(self, db: sqlite3.Connection) -> None:
        assert await MetricsSQLRepository(db).fetch_total_adults_answers(2027) == {1001: "2"}

    async def test_the_more_adults_a_form_names_by_person(self, db: sqlite3.Connection) -> None:
        assert await MetricsSQLRepository(db).fetch_additional_adults_answers(2027) == {1002: "Greta Voss (aunt)"}

    @pytest.mark.parametrize(
        ("total_adults", "more_adults"),
        [("How many grown-ups?", "Anyone else?"), ("Family Camp-Additional Adults", "Total Adults-FC")],
        ids=["both reworded", "each named as the other was"],
    )
    async def test_a_renamed_question_keeps_its_answers(
        self, db: sqlite3.Connection, total_adults: str, more_adults: str
    ) -> None:
        """CampMinder's admins can reword a question at any time (#3710); its number stays."""
        db.execute("UPDATE custom_field_defs SET name = ? WHERE id = 'fd'", (total_adults,))
        db.execute("UPDATE custom_field_defs SET name = ? WHERE id = 'fd_more'", (more_adults,))
        repo = MetricsSQLRepository(db)

        assert await repo.fetch_total_adults_answers(2027) == {1001: "2"}
        assert await repo.fetch_additional_adults_answers(2027) == {1002: "Greta Voss (aunt)"}

    async def test_a_question_made_again_is_found_by_its_name(self, db: sqlite3.Connection) -> None:
        db.execute("UPDATE custom_field_defs SET cm_id = 900001 WHERE id = 'fd'")

        assert await MetricsSQLRepository(db).fetch_total_adults_answers(2027) == {1001: "2"}

    async def test_adults_on_file_by_household(self, db: sqlite3.Connection) -> None:
        """The name is in one column or, in some seasons, split over two."""
        names = await MetricsSQLRepository(db).fetch_family_camp_adult_names(2027)

        assert names == {2001: ["Quiana Voss", "Orson Voss"], 2002: [""]}

    async def test_who_was_billed_as_an_infant(self, db: sqlite3.Connection) -> None:
        """A live charge naming a person: not a reversed one, nor a credit."""
        assert await MetricsSQLRepository(db).fetch_billed_infants(2027) == {1001}

    async def test_a_weekends_two_prices(self, db: sqlite3.Connection) -> None:
        """A 0 is PocketBase's blank number, so it is no price."""
        assert await MetricsSQLRepository(db).fetch_family_rates(2027) == {
            4001: FamilyRate(Decimal(500), Decimal(250)),
            4002: FamilyRate(Decimal(500), None),
        }


def _pb(**tables: list[Any]) -> tuple[MetricsRepository, dict[str, MagicMock]]:
    mocks = {name: MagicMock() for name in tables}
    for name, rows in tables.items():
        mocks[name].get_full_list.return_value = rows
    pb = MagicMock()
    pb.collection.side_effect = mocks.__getitem__
    return MetricsRepository(pb), mocks


def _asked(table: MagicMock) -> dict[str, str]:
    query: dict[str, str] = table.get_full_list.call_args.kwargs["query_params"]
    return query


@pytest.mark.asyncio
class TestThePocketBaseRepository:
    async def test_total_adults_as_typed_by_person(self) -> None:
        repo, tables = _pb(
            custom_field_defs=[SimpleNamespace(id="fd")],
            person_custom_values=[
                SimpleNamespace(value="2", expand={"person": SimpleNamespace(cm_id=1001)}),
                SimpleNamespace(value="3", expand={}),
            ],
        )

        assert await repo.fetch_total_adults_answers(2027) == {1001: "2"}
        # The number first, and the name only for a question whose number is new (#3710)
        assert _asked(tables["custom_field_defs"])["filter"] == (
            'cm_id = 209430 || ((name = "Total Adults-FC")'
            " && cm_id != 78044 && cm_id != 28905 && cm_id != 209430 && cm_id != 36525)"
        )
        for part in ("year = 2027", 'field_definition = "fd"', "value != ''"):
            assert part in _asked(tables["person_custom_values"])["filter"]

    async def test_the_more_adults_a_form_names_by_person(self) -> None:
        repo, tables = _pb(
            custom_field_defs=[SimpleNamespace(id="fd_more")],
            person_custom_values=[SimpleNamespace(value="Greta Voss", expand={"person": SimpleNamespace(cm_id=1002)})],
        )

        assert await repo.fetch_additional_adults_answers(2027) == {1002: "Greta Voss"}
        asked = _asked(tables["custom_field_defs"])["filter"]
        assert asked.startswith('cm_id = 36525 || ((name = "Family Camp-Additional Adults") && ')

    async def test_with_no_such_field_no_answer_is_read(self) -> None:
        """With no field to filter by, the query would match every custom value on file."""
        repo, tables = _pb(custom_field_defs=[], person_custom_values=[])

        assert await repo.fetch_total_adults_answers(2027) == {}
        tables["person_custom_values"].get_full_list.assert_not_called()

    async def test_adults_on_file_by_household(self) -> None:
        home = {"household": SimpleNamespace(cm_id=2001)}
        repo, tables = _pb(
            family_camp_adults=[
                SimpleNamespace(name="Quiana Voss", first_name="", last_name="", expand=home),
                SimpleNamespace(name="", first_name="Orson", last_name="Voss", expand=home),
                SimpleNamespace(name="Nobody", first_name="", last_name="", expand={}),
            ]
        )

        assert await repo.fetch_family_camp_adult_names(2027) == {2001: ["Quiana Voss", "Orson Voss"]}
        assert _asked(tables["family_camp_adults"])["filter"] == "year = 2027"

    async def test_who_was_billed_as_an_infant(self) -> None:
        repo, tables = _pb(financial_transactions=[SimpleNamespace(person_cm_id=1001)])

        assert await repo.fetch_billed_infants(2027) == {1001}
        for part in ("year = 2027", "amount > 0", "is_reversed = false", "person_cm_id > 0", '"%- Infant"'):
            assert part in _asked(tables["financial_transactions"])["filter"]

    async def test_a_weekends_two_prices(self) -> None:
        repo, tables = _pb(
            camp_sessions=[
                SimpleNamespace(cm_id=4001, family_rate_standard=500, family_rate_infant=250),
                SimpleNamespace(cm_id=4002, family_rate_standard=500, family_rate_infant=0),
                SimpleNamespace(cm_id=4003, family_rate_standard=0, family_rate_infant=0),
            ]
        )

        assert await repo.fetch_family_rates(2027) == {
            4001: FamilyRate(Decimal(500), Decimal(250)),
            4002: FamilyRate(Decimal(500), None),
        }
        assert _asked(tables["camp_sessions"])["filter"] == 'year = 2027 && session_type = "family"'
