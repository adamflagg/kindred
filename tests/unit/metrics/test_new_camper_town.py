"""A camper who signed up today, before the nightly Normalize Geo: every Analytics answer that names towns has them
under the name the nightly will give, so no town is two rows for a day (Retention, Trends, Registration, the lists)."""

from __future__ import annotations

import sqlite3
from unittest.mock import MagicMock

import pytest

from api.services.drilldown_service import DrilldownService
from api.services.metrics_repository import MetricsRepository
from api.services.metrics_sql_repository import MetricsSQLRepository
from api.services.registration_service import RegistrationService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService


@pytest.fixture
def summer(sql_db: sqlite3.Connection) -> MetricsSQLRepository:
    """Summer 2025: Emma was named last night in Denver, CO. Liam (Denver) and Olivia (Dublin, Ireland) are new today."""
    sql_db.execute("UPDATE persons SET address_city = 'Denver', address_state = 'CO', normalized_city = 'Denver, CO'")
    sql_db.execute("UPDATE persons SET normalized_city = '' WHERE id = 'per_liam'")
    sql_db.execute(
        "UPDATE persons SET address_city = 'Dublin', address_state = '', normalized_city = '',"
        " primary_childhood_household = 'hh_2003' WHERE id = 'per_olivia'"
    )
    sql_db.execute("UPDATE households SET billing_city = 'Dublin', billing_country = 'IE' WHERE id = 'hh_2003'")
    sql_db.commit()
    return MetricsSQLRepository(conn=sql_db)


@pytest.mark.asyncio
async def test_registration_counts_one_denver_and_says_dublin_is_abroad(summer: MetricsSQLRepository) -> None:
    result = await RegistrationService(summer).calculate_registration(2025)

    assert {(c.city, c.count, c.abroad) for c in result.by_city} == {("Denver, CO", 2, False), ("Dublin", 1, True)}


@pytest.mark.asyncio
async def test_retention_does_too(summer: MetricsSQLRepository) -> None:
    result = await RetentionService(summer).calculate_retention(2025, 2026)

    assert {(c.city, c.base_count, c.abroad) for c in result.by_city} == {
        ("Denver, CO", 2, False),
        ("Dublin", 1, True),
    }


@pytest.mark.asyncio
async def test_trends_do_too(summer: MetricsSQLRepository) -> None:
    result = await RetentionTrendsService(summer).calculate_retention_trends(2025, 2)

    year = next(y for y in result.enrollment_by_year if y.year == 2025)
    assert {(c.city, c.count, c.abroad) for c in year.by_city} == {("Denver, CO", 2, False), ("Dublin", 1, True)}


@pytest.mark.asyncio
async def test_the_list_behind_the_town_holds_them_all(summer: MetricsSQLRepository) -> None:
    rows = await DrilldownService(summer).get_attendees_for_breakdown(2025, "city", "Denver, CO")

    assert {(r.first_name, r.city, r.state) for r in rows} == {("Emma", "Denver", "CO"), ("Liam", "Denver", "CO")}


@pytest.mark.asyncio
async def test_the_name_this_season_gave_the_same_address_wins(
    summer: MetricsSQLRepository, sql_db: sqlite3.Connection
) -> None:
    """Staff merged Denver into another name. Another season's name for it is not this one's."""
    sql_db.executemany(
        "INSERT INTO normalized_mappings VALUES (?,?,?,?,?,?,?)",
        [
            ("m1", 2025, "city", "Denver", "Greater Denver, CO", "CO", "US"),
            ("m2", 2024, "city", "Denver", "Old Denver, CO", "CO", "US"),
            ("m3", 2025, "school", "Denver", "Denver School", "CO", "US"),
        ],
    )
    sql_db.commit()

    assert (await summer.fetch_persons(2025))[1002].normalized_city == "Greater Denver, CO"


@pytest.mark.asyncio
async def test_a_season_all_named_reads_no_names(summer: MetricsSQLRepository, sql_db: sqlite3.Connection) -> None:
    sql_db.execute("UPDATE persons SET normalized_city = 'Denver, CO'")
    sql_db.commit()
    asked: list[str] = []
    sql_db.set_trace_callback(asked.append)
    await summer.fetch_persons(2025)
    sql_db.set_trace_callback(None)

    assert asked
    assert not any("normalized_mappings" in sql for sql in asked)


@pytest.mark.asyncio
async def test_the_pocketbase_repository_names_them_the_same() -> None:
    from types import SimpleNamespace

    tables = {
        "persons": [
            SimpleNamespace(
                cm_id=1, address_city="Denver", address_state="CO", normalized_city="", age=9, household="h1"
            ),
            SimpleNamespace(
                cm_id=2, address_city="Dublin", address_state="", normalized_city="", age=9, household="h2"
            ),
        ],
        "households": [
            SimpleNamespace(id="h1", billing_city="Denver", billing_country="US"),
            SimpleNamespace(id="h2", billing_city="Dublin", billing_country="IE"),
        ],
        "normalized_mappings": [
            SimpleNamespace(
                original_value="Denver", address_state="CO", address_country="US", normalized_value="Greater Denver, CO"
            )
        ],
    }
    pb = MagicMock()
    pb.collection.side_effect = lambda name: MagicMock(get_full_list=MagicMock(return_value=tables[name]))

    persons = await MetricsRepository(pb).fetch_persons(2025)

    assert (persons[1].normalized_city, persons[1].address_country) == ("Greater Denver, CO", "US")
    assert (persons[2].normalized_city, persons[2].address_country) == ("Dublin", "IE")
