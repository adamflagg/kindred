"""A written name gives the same child whoever else has an answer in the same run.

Everything here runs the real pipeline with its four real strategies over made-up campers: no AI, no PocketBase.
"""

from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest

from bunking.sync.bunk_request_processor.core.models import Person
from bunking.sync.bunk_request_processor.data.cache.temporal_name_cache import TemporalNameCache
from bunking.sync.bunk_request_processor.data.data_access_context import DataAccessContext
from bunking.sync.bunk_request_processor.data.repositories import AttendeeRepository, PersonRepository
from bunking.sync.bunk_request_processor.name_resolution.filters.spread_filter import SpreadFilter
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult
from bunking.sync.bunk_request_processor.resolution.resolution_pipeline import ResolutionPipeline
from bunking.sync.bunk_request_processor.resolution.strategies import (
    ExactMatchStrategy,
    FuzzyMatchStrategy,
    PhoneticMatchStrategy,
    SchoolDisambiguationStrategy,
)

YEAR = 2026
HIS, OTHER = 1000002, 1000003
TARIQ, FRIEND, NAMESAKE, VIKRAM = 1001, 1002, 1003, 1004
RESOLVES_BY_ITSELF = 0.85


class _Attendees(AttendeeRepository):
    sessions: dict[int, int]

    def bulk_get_sessions_for_persons(self, person_cm_ids: list[int], year: int) -> dict[int, int]:
        return {i: self.sessions[i] for i in person_cm_ids if i in self.sessions}


class _Camp:
    """Tariq writes the names. His session is HIS unless the test says otherwise."""

    def __init__(self, *his_sessions: int) -> None:
        self.people: list[Person] = []
        self.sessions: dict[int, list[int]] = {}
        # What PocketBase would say about anyone the run does not know: a cancelled place is still a session there.
        self.in_the_database: dict[int, int] = {}
        self.run_of: int | None = None  # a run of only this session
        self.add(TARIQ, "Tariq Castellanos", *(his_sessions or (HIS,)))

    def add(self, cm_id: int, name: str, *sessions: int, grade: int = 6, **details: Any) -> None:
        first, last = name.split(maxsplit=1)
        self.people.append(Person(cm_id=cm_id, first_name=first, last_name=last, grade=grade, age=11.0, **details))
        if sessions:
            self.sessions[cm_id] = list(sessions)

    def ask(self, name: str, *also_in_the_run: tuple[str, int, int]) -> ResolutionResult:
        """The answer to Tariq's `name`, in a run that also holds `also_in_the_run` (name, who wrote it, session)."""
        cache = TemporalNameCache(None, YEAR)
        for person in self.people:
            cache._person_cache[person.cm_id] = person
            cache._attendees_with_sessions[person.cm_id] = {}
        cache._build_name_index()

        rows = [SimpleNamespace(**{**vars(p), "birthdate": None}) for p in self.people]
        pb: Any = SimpleNamespace(
            collection=lambda table: SimpleNamespace(get_full_list=lambda **_: rows if table == "persons" else [])
        )
        persons = PersonRepository(pb, name_cache=cache)
        attendees = _Attendees(pb)
        attendees.sessions = self.in_the_database

        pipeline = ResolutionPipeline(persons, attendees)
        for strategy in (ExactMatchStrategy, FuzzyMatchStrategy, PhoneticMatchStrategy, SchoolDisambiguationStrategy):
            pipeline.add_strategy(strategy(persons, attendees))
        pipeline.set_spread_filter(SpreadFilter(grade_spread=2, age_spread_months=24))
        in_the_run = {
            who: kept
            for who, all_of_hers in self.sessions.items()
            if (kept := [s for s in all_of_hers if s == self.run_of])
        }
        pipeline.set_person_sessions(in_the_run if self.run_of else self.sessions, enrolled_sessions=self.sessions)
        return pipeline.batch_resolve([(n, who, s, YEAR) for n, who, s in [(name, TARIQ, HIS), *also_in_the_run]])[0]


def _who(result: ResolutionResult) -> int | None:
    return result.person.cm_id if result.person else None


def _fits(result: ResolutionResult) -> set[int]:
    return {p.cm_id for p in result.candidates or []}


def _answer(result: ResolutionResult) -> tuple[int | None, set[int], float]:
    return _who(result), _fits(result), round(result.confidence, 2)


class TestTheRunDoesNotDecide:
    """The code knew the session only of children with an answer in the run, or whom somebody in it named in full."""

    @pytest.mark.parametrize(
        "also_in_the_run",
        [
            [],
            [("Vikram Igwe", FRIEND, HIS)],
            [("Vikram Igwe", NAMESAKE, HIS)],
            [("Fiona Ironside", VIKRAM, HIS)],
        ],
        ids=["alone", "one Fiona asks too", "the other asks too", "somebody names one in full"],
    )
    def test_two_of_one_first_name_in_his_session_stay_two(self, also_in_the_run: list[tuple[str, int, int]]) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Fiona Lindqvist", HIS)
        camp.add(NAMESAKE, "Fiona Ironside", HIS)
        camp.add(VIKRAM, "Vikram Igwe", HIS)

        assert _answer(camp.ask("Fiona", *also_in_the_run)) == (None, {FRIEND, NAMESAKE}, 0.5)

    def test_the_only_one_in_his_session_is_found_when_she_has_no_answer_in_the_run(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Fiona Lindqvist", HIS)
        camp.add(NAMESAKE, "Fiona Ironside", OTHER)

        assert _answer(camp.ask("Fiona")) == (FRIEND, set(), RESOLVES_BY_ITSELF)

    @pytest.mark.parametrize("written", ["Maggie Umber", "Margaret Umbr"], ids=["nickname", "near spelling"])
    def test_a_near_match_in_his_session_is_as_sure_alone_as_in_a_full_run(self, written: str) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Margaret Umber", HIS)
        camp.add(VIKRAM, "Vikram Igwe", HIS)

        alone, full = camp.ask(written), camp.ask(written, ("Vikram Igwe", FRIEND, HIS))

        assert _answer(alone) == _answer(full) == (FRIEND, set(), RESOLVES_BY_ITSELF)

    def test_a_cancelled_child_sounds_the_same_whether_or_not_somebody_in_the_run_named_her(self) -> None:
        """The sound-alike step asked the database about a child the run did not know, and it also lists cancelled
        places; it did not ask about one the run did know.
        """
        camp = _Camp()
        camp.add(FRIEND, "Keiko Chukwu")
        camp.add(VIKRAM, "Vikram Igwe", HIS)
        camp.in_the_database = {FRIEND: HIS}

        alone, full = camp.ask("Koko Chooku"), camp.ask("Koko Chooku", ("Keiko Chukwu", VIKRAM, HIS))

        assert alone.method == "phonetic_match"
        assert _answer(alone) == _answer(full) == (FRIEND, set(), 0.65)

    @pytest.mark.parametrize("written", ["Koko Chooku", "Maggie Umber", "Margaret Umber"])
    def test_a_child_of_another_session_is_as_sure_in_a_run_of_one_session(self, written: str) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Keiko Chukwu", OTHER)
        camp.add(NAMESAKE, "Margaret Umber", OTHER)

        everyone = camp.ask(written)
        camp.run_of = HIS

        assert _who(everyone) is not None
        assert _answer(camp.ask(written)) == _answer(everyone)

    def test_a_run_of_one_session_still_knows_every_session(self) -> None:
        rows = {
            "camp_sessions": [SimpleNamespace(cm_id=s, session_type="main") for s in (HIS, OTHER)],
            "attendees": [
                SimpleNamespace(expand={"person": SimpleNamespace(cm_id=who), "session": SimpleNamespace(cm_id=s)})
                for who, s in ((TARIQ, HIS), (FRIEND, OTHER))
            ],
        }
        empty = SimpleNamespace(items=[], total_items=0)
        pb = Mock(
            collection=lambda table: Mock(
                get_full_list=Mock(return_value=rows.get(table, [])), get_list=Mock(return_value=empty)
            )
        )
        context = Mock(spec=DataAccessContext, pb_client=pb)
        config = {"provider": "openai", "api_key": "test-key", "model": "gpt-6-luna"}

        run = RequestOrchestrator(year=YEAR, session_cm_ids=[HIS], ai_config=config, data_context=context)

        assert run.resolution_pipeline._person_sessions == {TARIQ: [HIS]}
        assert run.resolution_pipeline._enrolled_sessions == {TARIQ: [HIS], FRIEND: [OTHER]}


class TestEverySessionOfAChildCounts:
    """A child in two sessions was looked up under the first one only."""

    def test_by_first_name(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Fiona Lindqvist", OTHER, HIS)
        camp.add(NAMESAKE, "Fiona Ironside", OTHER)

        assert _answer(camp.ask("Fiona")) == (FRIEND, set(), RESOLVES_BY_ITSELF)

    def test_by_nickname(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Margaret Umber", OTHER, HIS)

        assert _answer(camp.ask("Maggie Umber")) == (FRIEND, set(), RESOLVES_BY_ITSELF)

    def test_by_sound(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Keiko Chukwu", OTHER, HIS)

        result = camp.ask("Koko Chooku")

        assert result.method == "phonetic_match"
        assert _answer(result) == (FRIEND, set(), 0.75)

    def test_by_sound_when_two_children_fit(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Keiko Chukwu", OTHER, HIS)
        camp.add(NAMESAKE, "Kiki Chukwu", OTHER)

        result = camp.ask("Koko Chooku")

        assert result.method == "phonetic_match"
        assert _answer(result) == (FRIEND, set(), 0.75)

    def test_by_school_and_grade(self) -> None:
        camp = _Camp()
        camp.people[0].school = "Millrace Middle"
        camp.add(FRIEND, "Hugo Quillfeather", OTHER, HIS, school="Millrace Middle")
        camp.add(NAMESAKE, "Hugo Quillfeather", OTHER, school="Saltbox Middle")
        school = SchoolDisambiguationStrategy(None, None)  # type: ignore[arg-type]

        result = school.resolve(
            "Hugo Quillfeather",
            TARIQ,
            HIS,
            YEAR,
            candidates=camp.people[1:],
            attendee_info={
                TARIQ: {"session_cm_id": HIS, "session_cm_ids": [HIS], "school": "Millrace Middle", "grade": 6},
                FRIEND: {"session_cm_id": OTHER, "session_cm_ids": [OTHER, HIS]},
                NAMESAKE: {"session_cm_id": OTHER, "session_cm_ids": [OTHER]},
            },
        )

        assert _answer(result) == (FRIEND, set(), 0.9)


class TestANicknameThatFitsTwo:
    """ "Maggie" is short for Madeline and for Margaret. The first long form in the alphabet used to win."""

    def test_both_in_his_session_is_two_that_fit(self) -> None:
        camp = _Camp()
        camp.add(NAMESAKE, "Madeline Umber", HIS)
        camp.add(FRIEND, "Margaret Umber", HIS)

        assert _answer(camp.ask("Maggie Umber")) == (None, {FRIEND, NAMESAKE}, 0.5)

    @pytest.mark.parametrize(
        ("written", "one", "other"),
        [("Alex Umber", "Alexander", "Alexis"), ("Abbey Umber", "Abby", "Abigail")],
        ids=["the sound-alike step knows one of the two", "one of the two sounds alike"],
    )
    def test_the_sound_alike_step_does_not_settle_it(self, written: str, one: str, other: str) -> None:
        camp = _Camp()
        camp.add(NAMESAKE, f"{one} Umber", HIS)
        camp.add(FRIEND, f"{other} Umber", HIS)

        assert _answer(camp.ask(written)) == (None, {FRIEND, NAMESAKE}, 0.5)

    def test_the_one_in_his_session_wins(self) -> None:
        camp = _Camp()
        camp.add(NAMESAKE, "Madeline Umber", OTHER)
        camp.add(FRIEND, "Margaret Umber", HIS)

        assert _answer(camp.ask("Maggie Umber")) == (FRIEND, set(), RESOLVES_BY_ITSELF)

    def test_neither_in_his_session_is_two_that_fit(self) -> None:
        camp = _Camp()
        camp.add(NAMESAKE, "Madeline Umber", OTHER)
        camp.add(FRIEND, "Margaret Umber", OTHER)

        assert _answer(camp.ask("Maggie Umber")) == (None, {FRIEND, NAMESAKE}, 0.5)


class TestAnExactNameTwoGradesAway:
    """The grade filter took the exactly named child away, and the nickname step, which has no such filter, took a
    namesake who is just as far off.
    """

    def test_in_his_session_she_comes_back(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Teddy Winterbourne", HIS, grade=8)
        camp.add(NAMESAKE, "Theodore Winterbourne", HIS, grade=4)

        result = camp.ask("Teddy Winterbourne")

        assert result.method == "exact_match"
        assert _answer(result) == (FRIEND, set(), 0.95)

    def test_in_another_session_a_namesake_of_his_own_still_wins(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Teddy Winterbourne", OTHER, grade=8)
        camp.add(NAMESAKE, "Theodore Winterbourne", HIS, grade=6)

        assert _answer(camp.ask("Teddy Winterbourne")) == (NAMESAKE, set(), RESOLVES_BY_ITSELF)

    def test_the_filter_still_chooses_between_two_of_the_same_name(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Hugo Quillfeather", HIS, grade=6)
        camp.add(NAMESAKE, "Hugo Quillfeather", HIS, grade=8)

        assert _answer(camp.ask("Hugo Quillfeather")) == (FRIEND, set(), 0.95)

    def test_a_first_name_and_initial_is_not_an_exact_name(self) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Teddy Winterbourne", HIS, grade=8)

        assert _who(camp.ask("Teddy W")) is None


class TestAFirstNameAndInitial:
    @pytest.mark.parametrize("written", ["Vikram I", "Vikram I.", "Vikram i. "])
    def test_a_full_stop_changes_nothing(self, written: str) -> None:
        camp = _Camp()
        camp.add(VIKRAM, "Vikram Igwe", HIS)

        assert _answer(camp.ask(written)) == (VIKRAM, set(), 0.8)

    @pytest.mark.parametrize("written", ["Maggie U", "Maggie U."])
    def test_a_preferred_name_counts(self, written: str) -> None:
        camp = _Camp()
        camp.add(FRIEND, "Margaret Umber", HIS, preferred_name="Maggie")

        assert _answer(camp.ask(written)) == (FRIEND, set(), 0.8)

    @pytest.mark.parametrize("written", ["Fiona L", "Fiona L."])
    def test_an_initial_that_fits_two_is_not_settled_by_sound(self, written: str) -> None:
        """A bare "L" sounds like "Lee", and not like "Lindqvist"."""
        camp = _Camp()
        camp.add(FRIEND, "Fiona Lindqvist", HIS)
        camp.add(NAMESAKE, "Fiona Lee", HIS)

        assert _answer(camp.ask(written)) == (None, {FRIEND, NAMESAKE}, 0.5)

    def test_a_longer_ending_keeps_its_full_stop(self) -> None:
        camp = _Camp()
        camp.add(VIKRAM, "Vikram Igwe Jr.", HIS)

        assert _answer(camp.ask("Vikram Igwe Jr.")) == (VIKRAM, set(), 0.95)
