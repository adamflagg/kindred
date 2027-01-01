"""A parent's last name finds the child, on the record PocketBase's client really returns.

`persons.parent_names` is a JSON column, so the client hands over a list. Tests that built the person from
a JSON string passed while every real child had no parents and the parent surname index stayed empty.
"""

from collections.abc import Mapping, Sequence
from unittest.mock import Mock

import pytest
from pocketbase.models.record import Record

from bunking.sync.bunk_request_processor.core.models import Person
from bunking.sync.bunk_request_processor.data.cache.temporal_name_cache import TemporalNameCache
from bunking.sync.bunk_request_processor.data.repositories.person_repository import PersonRepository
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult
from bunking.sync.bunk_request_processor.resolution.resolution_pipeline import ResolutionPipeline
from bunking.sync.bunk_request_processor.resolution.strategies.exact_match import ExactMatchStrategy
from bunking.sync.bunk_request_processor.resolution.strategies.fuzzy_match import FuzzyMatchStrategy
from bunking.sync.bunk_request_processor.resolution.strategies.phonetic_match import PhoneticMatchStrategy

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


@pytest.mark.parametrize("read", [_from_cache, _from_repository])
@pytest.mark.parametrize("empty", [None, "", []])
def test_a_record_with_no_parents_has_none(read, empty):
    person = read(_pilar_record(empty))

    assert person is not None
    assert person.parents == []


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


MARGARET = 1000012
MARGUERITE = 1000013
MAGGIE_MIRZOYAN = 1000014
ELSEWHERE = SESSION + 1
THIRD = SESSION + 2


def _maggie_castellanos(
    maggies_sessions: int | tuple[int, ...],
    others: list[Person],
    requesters_sessions: tuple[int, ...] = (SESSION,),
    *,
    all_ask: bool = False,
    written: str = "Maggie",
    parents: Sequence[Mapping[str, object]] = PARENTS,
    only_this_session: bool = False,
) -> ResolutionResult:
    """Look up "Maggie Castellanos": one Maggie has a Castellanos father, the others are given.

    `all_ask` puts a request of every child in the run, which tells the steps the children's sessions.
    `written` is another first name to do all this with, `parents` are other parents of Maggie.
    `only_this_session` is a run of the one session, which knows the others only from the season's enrollments.
    """
    cache = TemporalNameCache(Mock(), year=YEAR)
    maggie = cache._map_to_person(_pilar_record(parents))
    assert maggie is not None
    maggie.first_name = written
    sessions = {
        REQUESTER: list(requesters_sessions),
        PILAR: list(maggies_sessions) if isinstance(maggies_sessions, tuple) else [maggies_sessions],
    } | {p.cm_id: [p.session_cm_id or 0] for p in others}
    for child in (maggie, *others):
        cache._person_cache[child.cm_id] = child
        cache._attendees_with_sessions[child.cm_id] = {"session_cm_id": sessions[child.cm_id][0]}
    cache._build_name_index()
    cache._build_parent_surname_index()
    people = PersonRepository(Mock(), name_cache=cache)
    attendees = Mock()
    attendees.bulk_get_sessions_for_persons.side_effect = lambda ids, year: {i: sessions[i][0] for i in ids}
    pipeline = ResolutionPipeline(people, attendees)
    for step in (ExactMatchStrategy, FuzzyMatchStrategy, PhoneticMatchStrategy):
        pipeline.add_strategy(step(people, attendees))
    in_the_run = {who: [s for s in theirs if s == SESSION or not only_this_session] for who, theirs in sessions.items()}
    pipeline.set_person_sessions(in_the_run, (), sessions)

    asked: list[tuple[str, int, int | None, int | None]] = [(f"{written} Castellanos", REQUESTER, SESSION, YEAR)]
    if all_ask:
        asked += [("Nobody Atall", child, sessions[child][0], YEAR) for child in sessions if child != REQUESTER]
    return pipeline.batch_resolve(asked)[0]


def _castellanos(cm_id: int, first_name: str, session: int) -> Person:
    return Person(cm_id=cm_id, first_name=first_name, last_name="Castellanos", grade=5, session_cm_id=session)


def _second_maggie(session: int, first_name: str = "Maggie") -> Person:
    return Person(
        cm_id=MAGGIE_MIRZOYAN, first_name=first_name, last_name="Mirzoyan", session_cm_id=session, parent_names=PARENTS
    )


@pytest.mark.parametrize(
    ("maggies_session", "margarets_session", "found"),
    [(ELSEWHERE, SESSION, MARGARET), (ELSEWHERE, ELSEWHERE, PILAR), (SESSION, ELSEWHERE, PILAR)],
    ids=["only the nickname is in the session", "nobody is", "only the parent's child is"],
)
def test_the_child_in_the_session_is_meant_by_nickname_or_by_parent(maggies_session, margarets_session, found):
    """ "Maggie Castellanos" is Margaret Castellanos of this session, not a Maggie elsewhere with a Castellanos father."""
    result = _maggie_castellanos(maggies_session, [_castellanos(MARGARET, "Margaret", margarets_session)])

    assert result.person is not None
    assert result.person.cm_id == found


def test_a_nickname_and_a_parents_last_name_in_one_session_wait_for_a_review():
    """Both girls of the session fit the written name, so neither is taken without a look."""
    result = _maggie_castellanos(SESSION, [_castellanos(MARGARET, "Margaret", SESSION)])

    assert result.person is None
    assert {p.cm_id for p in result.candidates or []} == {MARGARET, PILAR}
    assert result.confidence < 0.8


@pytest.mark.parametrize("only_this_session", [False, True])
def test_both_in_the_requesters_other_session_wait_for_a_review_too(only_this_session):
    margaret = _castellanos(MARGARET, "Margaret", ELSEWHERE)

    result = _maggie_castellanos(
        ELSEWHERE, [margaret], requesters_sessions=(SESSION, ELSEWHERE), only_this_session=only_this_session
    )

    assert result.person is None
    assert {p.cm_id for p in result.candidates or []} == {MARGARET, PILAR}


def test_two_in_the_session_are_not_passed_over_for_a_parents_child_elsewhere():
    """Two girls of the session fit: that waits for a review, it is not declined for a Maggie of another session."""
    margarets = [_castellanos(MARGARET, "Margaret", SESSION), _castellanos(MARGUERITE, "Margaret", SESSION)]

    result = _maggie_castellanos(ELSEWHERE, margarets)

    assert result.person is None
    assert {p.cm_id for p in result.candidates or []} == {MARGARET, MARGUERITE}


def test_the_written_first_name_settles_it_between_two_children_of_such_a_parent():
    """Margaret Mirzoyan has a Castellanos father too, but the Maggie of the two is written."""
    margaret = Person(
        cm_id=MARGARET, first_name="Margaret", last_name="Mirzoyan", session_cm_id=SESSION, parent_names=PARENTS
    )

    result = _maggie_castellanos(SESSION, [margaret])

    assert result.person is not None
    assert result.person.cm_id == PILAR


@pytest.mark.parametrize("all_ask", [False, True])
def test_two_maggies_elsewhere_do_not_hide_the_child_of_the_session(all_ask):
    """Two Maggies of another session have a Castellanos father; Margaret Castellanos of this session is meant."""
    others = [_castellanos(MARGARET, "Margaret", SESSION), _second_maggie(ELSEWHERE)]

    result = _maggie_castellanos(ELSEWHERE, others, all_ask=all_ask)

    assert result.person is not None
    assert result.person.cm_id == MARGARET


@pytest.mark.parametrize("all_ask", [False, True])
def test_two_maggies_and_a_margaret_of_the_session_all_stay_on_the_list(all_ask):
    others = [_castellanos(MARGARET, "Margaret", SESSION), _second_maggie(SESSION)]

    result = _maggie_castellanos(SESSION, others, all_ask=all_ask)

    assert result.person is None
    assert {p.cm_id for p in result.candidates or []} == {MARGARET, PILAR, MAGGIE_MIRZOYAN}


@pytest.mark.parametrize("all_ask", [False, True])
@pytest.mark.parametrize(("written", "long_form"), [("Maggie", "Margaret"), ("Mike", "Michael")])
def test_two_of_the_session_are_not_passed_over_for_a_long_form_elsewhere(written, long_form, all_ask):
    others = [_castellanos(MARGARET, long_form, ELSEWHERE), _second_maggie(SESSION, written)]

    result = _maggie_castellanos(SESSION, others, all_ask=all_ask, written=written)

    assert result.person is None
    assert {p.cm_id for p in result.candidates or []} == {PILAR, MAGGIE_MIRZOYAN}


@pytest.mark.parametrize("all_ask", [False, True])
def test_the_one_maggie_of_the_session_is_meant_not_her_namesake_or_a_margaret_elsewhere(all_ask):
    others = [_castellanos(MARGARET, "Margaret", ELSEWHERE), _second_maggie(ELSEWHERE)]

    result = _maggie_castellanos(SESSION, others, all_ask=all_ask)

    assert result.person is not None
    assert result.person.cm_id == PILAR


@pytest.mark.parametrize("all_ask", [False, True])
@pytest.mark.parametrize("only_this_session", [False, True])
def test_a_child_of_the_requesters_other_session_beats_a_parents_child_of_a_session_she_is_not_in(
    only_this_session, all_ask
):
    margaret = _castellanos(MARGARET, "Margaret", ELSEWHERE)

    result = _maggie_castellanos(
        THIRD,
        [margaret],
        requesters_sessions=(SESSION, ELSEWHERE),
        all_ask=all_ask,
        only_this_session=only_this_session,
    )

    assert result.person is not None
    assert result.person.cm_id == MARGARET


@pytest.mark.parametrize("all_ask", [False, True])
@pytest.mark.parametrize("maggies_sessions", [(ELSEWHERE, THIRD), (THIRD,)], ids=["in both", "in the third"])
def test_both_fit_in_the_requesters_other_sessions_whoever_else_asks(maggies_sessions, all_ask):
    """Maggie is also in a third session of the requester, where Margaret is not: that does not settle it."""
    margaret = _castellanos(MARGARET, "Margaret", ELSEWHERE)
    sessions = (SESSION, ELSEWHERE, THIRD)

    result = _maggie_castellanos(maggies_sessions, [margaret], requesters_sessions=sessions, all_ask=all_ask)

    assert result.person is None
    assert {p.cm_id for p in result.candidates or []} == {MARGARET, PILAR}


@pytest.mark.parametrize("all_ask", [False, True])
def test_a_nickname_and_a_parent_in_the_session_beat_the_written_first_name_elsewhere(all_ask):
    """Margaret Mirzoyan of this session has a Castellanos father; the Maggie with such a father is elsewhere."""
    margaret = Person(
        cm_id=MARGARET, first_name="Margaret", last_name="Mirzoyan", session_cm_id=SESSION, parent_names=PARENTS
    )

    result = _maggie_castellanos(ELSEWHERE, [margaret], all_ask=all_ask)

    assert result.person is not None
    assert result.person.cm_id == MARGARET
    assert result.confidence < 0.8  # a nickname and a parent's name: staff look at it


@pytest.mark.parametrize("all_ask", [False, True])
@pytest.mark.parametrize("requesters_sessions", [(SESSION,), (SESSION, ELSEWHERE)], ids=["not hers", "hers too"])
def test_a_parents_name_that_only_sounds_alike_raises_no_doubt_elsewhere_either(requesters_sessions, all_ask):
    """Margaret Castellanos is of another session, and so is a Maggie whose father is a Castelanos."""
    margaret = _castellanos(MARGARET, "Margaret", ELSEWHERE)
    parents = [{"first": "Desmond", "last": "Castelanos"}]

    result = _maggie_castellanos(ELSEWHERE, [margaret], requesters_sessions, all_ask=all_ask, parents=parents)

    assert result.person is not None
    assert result.person.cm_id == MARGARET
