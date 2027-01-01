"""A parent's last name finds the child, on the record PocketBase's client really returns.

`persons.parent_names` is a JSON column, so the client hands over a list. Tests that built the person from
a JSON string passed while every real child had no parents and the parent surname index stayed empty.
"""

from unittest.mock import Mock

import pytest
from pocketbase.models.record import Record

from bunking.sync.bunk_request_processor.core.models import Person
from bunking.sync.bunk_request_processor.data.cache.temporal_name_cache import TemporalNameCache
from bunking.sync.bunk_request_processor.data.repositories.person_repository import PersonRepository
from bunking.sync.bunk_request_processor.resolution.resolution_pipeline import ResolutionPipeline
from bunking.sync.bunk_request_processor.resolution.strategies.exact_match import ExactMatchStrategy

YEAR = 2026
SESSION = 1000002
REQUESTER = 1000010
PILAR = 1000011


def _pilar_record(parent_names: object) -> Record:
    return Record(
        {
            "id": "pilar0000000001",
            "collectionId": "persons",
            "collectionName": "persons",
            "cm_id": PILAR,
            "first_name": "Pilar",
            "last_name": "Birdsong",
            "grade": 5,
            "year": YEAR,
            "parent_names": parent_names,
        }
    )


PARENTS = [
    {"first": "Bianca", "last": "Birdsong", "relationship": "Mother", "is_primary": True},
    {"first": "Desmond", "last": "Castellanos", "relationship": "Father", "is_primary": False},
]


def _from_cache(record: Record) -> Person | None:
    return TemporalNameCache(Mock(), year=YEAR)._map_to_person(record)


def _from_repository(record: Record) -> Person | None:
    return PersonRepository(Mock())._map_to_person(record)


@pytest.mark.parametrize("read", [_from_cache, _from_repository])
def test_a_persons_parents_are_read_from_a_real_record(read):
    person = read(_pilar_record(PARENTS))

    assert person is not None
    assert person.parents == PARENTS
    assert set(person.parent_last_names) == {"Birdsong", "Castellanos"}
    assert person.parent_names_formatted == "Mother: Bianca Birdsong, Father: Desmond Castellanos"


@pytest.mark.parametrize("read", [_from_cache, _from_repository])
@pytest.mark.parametrize("empty", [None, "", []])
def test_a_record_with_no_parents_has_none(read, empty):
    person = read(_pilar_record(empty))

    assert person is not None
    assert person.parents == []
    assert person.parent_names_formatted is None


def test_a_friend_written_with_a_parents_last_name_is_found():
    """A family writes "Pilar Castellanos"; the child is Pilar Birdsong and her father is a Castellanos."""
    cache = TemporalNameCache(Mock(), year=YEAR)
    pilar = cache._map_to_person(_pilar_record(PARENTS))
    assert pilar is not None
    cache._person_cache[PILAR] = pilar
    cache._attendees_with_sessions[PILAR] = {"session_cm_id": SESSION}
    cache._build_name_index()
    cache._build_parent_surname_index()

    people = PersonRepository(Mock(), name_cache=cache)
    attendees = Mock()
    pipeline = ResolutionPipeline(people, attendees)
    pipeline.add_strategy(ExactMatchStrategy(people, attendees))
    pipeline.set_person_sessions({REQUESTER: [SESSION], PILAR: [SESSION]})

    [result] = pipeline.batch_resolve([("Pilar Castellanos", REQUESTER, SESSION, YEAR)])

    assert result.person is not None
    assert result.person.cm_id == PILAR
