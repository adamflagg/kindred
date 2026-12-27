"""Today's This week (spec 2026-10-10 §8): this week against the same days of last week, and the latest six events
the caller may see. Development's feed names funders, never families (§9.4). Fictional only."""

from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any, ClassVar

import pytest

from api.constants.collections import AID_GRANTORS
from api.schemas.financial_aid_grants import GrantsResponse
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_cancellations import CancelEvent
from api.services.financial_aid_decisions_service import FinancialAidDecisionsService
from api.services.financial_aid_development_service import FinancialAidDevelopmentService
from api.services.financial_aid_today_week import TodayWeekService
from bunking.financial_aid.change_replay import LogRow
from bunking.financial_aid.decisions.rounds import DecisionEvent, EventKind
from tests.unit.api.services.decisions_fakes import (
    T0,
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    seed_line,
    seed_request,
)
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, went
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.reports_fakes import FakeReportsStore

NOW = datetime(2031, 4, 16, 18, tzinfo=UTC)  # Wednesday 2031-04-16, camp time 11:00


def _at(month: int, day: int, hour: int = 17) -> datetime:
    return datetime(2031, month, day, hour, tzinfo=UTC)


class _Store(FakeDecisionsStore):
    def __init__(self) -> None:
        super().__init__()
        self.camper_names = {1000011: ("Emma", "Johnson"), 1000012: ("Liam", "Garcia")}

    async def fetch_names(self, year: int, household_cm_ids: Any, person_cm_ids: Any) -> Any:
        names = {1000001: "Johnson", 1000002: "Garcia", 1000003: "Chen"}
        campers = {1000011: "Emma Johnson", 1000012: "Liam Garcia"}
        return (
            {h: names[h] for h in household_cm_ids if h in names},
            {p: campers[p] for p in person_cm_ids if p in campers},
        )

    async def fetch_decision_events(self, year: int) -> list[DecisionEvent]:
        return list(self.events)  # the fixtures' requests are the fake's season, not 2031

    async def fetch_requests(self, year: int, application_id: str | None = None) -> list[Any]:
        return list(self.requests.values())


class _Grants:
    def __init__(self, register: list[Any]) -> None:
        self.register = register

    async def read_with_rows(self, year: int) -> tuple[GrantsResponse, list[Any]]:
        empty = GrantsResponse(year=year, grants=[], needs_camper=[], unmapped=[], waiting=[], expected=[])
        return empty, self.register

    async def fund_names(self) -> dict[str, str]:
        """Every fund's name by key, archived and camp-side ones included: a feed item names the fund it was."""
        return {"regional_fund": "Regional Fund"}


def _event(
    store: FakeDecisionsStore, request_id: str, kind: EventKind, created: datetime, amount: str | None = "1500"
) -> None:
    store.events.append(
        DecisionEvent(
            id=f"evt{len(store.events):012d}",
            request_id=request_id,
            round=1,
            kind=kind,
            created=created,
            amount=Decimal(amount) if amount else None,
            effective_on=created.date() if kind in ("post", "match_post") else None,  # a real tick is dated (#3156)
        )
    )


def _headline(store: FakeDecisionsStore, grants: _Grants, now: datetime = NOW) -> Any:
    """The development headline's own Awards count (`awards_by_day`) over the same season: the camper of every request
    attended, so only the headline's other filters decide what is an award (#3156)."""

    async def rows(year: int) -> list[Any]:
        # build_register keeps a line's recorded_on as the camp day of its recorded_at; these fixtures set only the latter
        return [
            replace(r, recorded_on=r.recorded_at.astimezone(CAMP_TZ).date().isoformat())
            if r.recorded_at is not None
            else r
            for r in grants.register
        ]

    attended = [went(1000011, 1000001, year=2031), went(1000012, 1000002, year=2031)]
    development = FakeDevelopmentStore(registrations=attended)
    return FinancialAidDevelopmentService(
        store, FakeRules(approved()), rows, development, FakeReportsStore(), clock=lambda: now
    ).awards_by_day


def _service(store: FakeDecisionsStore, grants: _Grants) -> TodayWeekService:
    return TodayWeekService(
        store=store, grants=grants, pricing=FakeRules(approved()), awards=_headline(store, grants), clock=lambda: NOW
    )


def _register() -> list[Any]:
    this_week = replace(grant_row("reqjohnson00001", "800"), recorded_at=_at(4, 15))
    return [this_week]


@pytest.fixture
def store_with_posts() -> tuple[_Store, _Grants]:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqgarcia000001", household=1000002, person=1000012)
    for day in (14, 15, 16):  # Mon-Wed this week
        _event(store, "reqjohnson00001" if day != 15 else "reqgarcia000001", "post", _at(4, day))
    for day in (7, 8):  # Mon, Tue last week
        _event(store, "reqjohnson00001", "post", _at(4, day))
    _event(store, "reqgarcia000001", "post", _at(4, 10))  # last Thursday: excluded
    _event(store, "reqgarcia000001", "accept", _at(4, 15, 20))
    store.change_log.append(
        LogRow(
            id="log000000000001",
            entity=AID_GRANTORS,
            entity_id="grt000000000001",
            before={"name": "Regional Fund"},
            after={"name": "Regional Fund"},
            created=_at(4, 16, 15),
        )
    )
    return store, _Grants(_register())


@pytest.fixture
def store_with_old_post() -> tuple[_Store, _Grants]:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    # Monday; CampMinder posted it that day, so the Waiting line counts it overdue from Tue 2031-04-15 (S2)
    _posted_on(store, "reqjohnson00001", _at(3, 31), date(2031, 3, 31))
    return store, _Grants([])


@pytest.mark.asyncio
async def test_offers_posted_this_week_against_the_same_days_last_week(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    week = await _service(*store_with_posts).read(2031, casework=True, finance=False, development=False)
    posted = next(f for f in week.registrar or [] if f.key == "posted")
    assert (posted.value, posted.previous) == (3, 2)
    assert week.week_of == date(2031, 4, 14)


@pytest.mark.asyncio
async def test_the_comparison_leaves_out_days_after_the_same_weekday_last_week(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    store, grants = store_with_posts
    week = await _service(store, grants).read(2031, casework=True, finance=True, development=False)
    posted = next(f for f in week.registrar or [] if f.key == "posted")
    assert posted.previous == 2  # Mon 7 and Tue 8: last Thursday the 10th is past the same weekday
    answered = next(f for f in week.registrar or [] if f.key == "answered")
    assert (answered.value, answered.previous) == (1, 0)
    avg = next(f for f in week.finance or [] if f.key == "avg")
    assert (avg.value, avg.previous) == (1500, 1500)
    helped = next(f for f in week.finance or [] if f.key == "helped")
    assert helped.value == 2


@pytest.mark.asyncio
async def test_the_feed_is_newest_first_and_capped_at_six(store_with_posts: tuple[_Store, _Grants]) -> None:
    week = await _service(*store_with_posts).read(2031, casework=True, finance=False, development=False)
    assert len(week.feed) <= 6
    assert [f.at for f in week.feed] == sorted((f.at for f in week.feed), reverse=True)


@pytest.mark.asyncio
async def test_development_feed_names_no_family(store_with_posts: tuple[_Store, _Grants]) -> None:
    week = await _service(*store_with_posts).read(2031, casework=False, finance=False, development=True)
    # The field's own name contains "household"; its value is pinned to None above, so scan around the key.
    body = week.model_dump_json().replace('"household_cm_id":null', "")
    assert week.feed
    assert all(f.household_cm_id is None for f in week.feed)
    assert all(f.kind in {"grant", "funder"} for f in week.feed)
    for leak in ("household", "Johnson", "Garcia", "1000001", "reqjohnson"):
        assert leak not in body
    assert week.registrar is None
    assert week.finance is None
    assert {f.key for f in week.development or []} == {"outside_in", "awards", "funders_edited"}


@pytest.mark.asyncio
async def test_an_offer_unanswered_for_fourteen_days_appears_once_as_overdue(
    store_with_old_post: tuple[_Store, _Grants],
) -> None:
    week = await _service(*store_with_old_post).read(2031, casework=True, finance=False, development=False)
    assert [f.kind for f in week.feed].count("overdue") == 1


@pytest.mark.asyncio
async def test_a_caller_with_no_section_gets_an_empty_feed(store_with_posts: tuple[_Store, _Grants]) -> None:
    week = await _service(*store_with_posts).read(2031, casework=False, finance=False, development=False)
    assert week.feed == []


@pytest.mark.asyncio
async def test_a_feed_item_with_no_household_links_nowhere(store_with_old_post: tuple[_Store, _Grants]) -> None:
    store, grants = store_with_old_post
    _event(store, "reqmissing00001", "accept", _at(4, 15))  # its request is not in the season
    week = await _service(store, grants).read(2031, casework=True, finance=False, development=False)
    orphan = next(f for f in week.feed if f.kind == "accepted")
    assert orphan.household_cm_id is None
    assert orphan.href_kind == "none"


# --- Final review ---------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_finance_week_figures_leave_posted_in_cm_to_the_today_read(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """Posted in CM is counted from the budget's own rows in the Today read (TodayResponse.posted_this_week)."""
    week = await _service(*store_with_posts).read(2031, casework=True, finance=True, development=False)
    assert [f.key for f in week.finance or []] == ["approved", "avg", "helped"]


@pytest.mark.asyncio
async def test_an_overdue_item_is_stamped_the_day_the_line_goes_overdue() -> None:
    """The line is overdue past 14 days (`> 14`), so the item is stamped on the CampMinder post day + 15 days, not
    + 14, at camp midnight, the moment the line's day count passes 14 (final check S2: the line's clock)."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _posted_on(store, "reqjohnson00001", _at(3, 31), date(2031, 3, 31))
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=False, development=False)
    overdue = next(f for f in week.feed if f.kind == "overdue")
    assert overdue.at == datetime(2031, 4, 15, 7, tzinfo=UTC)  # 00:00 camp time (PDT)


@pytest.mark.asyncio
async def test_an_overdue_item_says_it_has_a_day_and_no_hour() -> None:
    """Going overdue has a day but no hour, so the card must not read its camp midnight as a time. Something that
    really happened at camp midnight that same day keeps its time: the item says which it is, never the clock."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqgarcia000001", household=1000002, person=1000012)
    _posted_on(store, "reqjohnson00001", _at(4, 1), date(2031, 4, 1))  # overdue from Wed 4/16, today
    _event(store, "reqgarcia000001", "accept", datetime(2031, 4, 16, 7, tzinfo=UTC))  # 00:00 camp time (PDT)
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=False, development=False)
    at_midnight = datetime(2031, 4, 16, 7, tzinfo=UTC)
    assert {f.kind: (f.at, f.day_only) for f in week.feed} == {
        "overdue": (at_midnight, True),
        "accepted": (at_midnight, False),
    }


@pytest.mark.asyncio
async def test_an_overdue_item_later_than_now_is_not_shown() -> None:
    """CampMinder posted it Apr 2: the line counts it overdue from Apr 17, tomorrow."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _posted_on(store, "reqjohnson00001", _at(4, 2), date(2031, 4, 2))
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=False, development=False)
    assert [f for f in week.feed if f.kind == "overdue"] == []


@pytest.mark.asyncio
async def test_developments_awards_count_outside_grants_with_camp_posts() -> None:
    """Ruling 15: development cares about all awards, the camp's and outside grants. Final check S1: as the headline
    counts them, so an outside grant on a session the camp has not posted is an award of its own."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqgarcia000001", household=1000002, person=1000012)
    _event(store, "reqgarcia000001", "post", _at(4, 14))
    grants = _Grants([replace(grant_row("reqjohnson00001", "800"), recorded_at=_at(4, 15))])
    week = await _service(store, grants).read(2031, casework=False, finance=False, development=True)
    awards = next(f for f in week.development or [] if f.key == "awards")
    assert (awards.value, awards.previous) == (2, 0)
    assert "outside grants" in awards.title


@pytest.mark.asyncio
async def test_a_reversed_grant_is_no_award() -> None:
    """A line CampMinder reversed is no money given. (A line the register marks `counts=False` is not a filter of the
    headline's, so it is none of the card's either: #3156.)"""
    live = replace(grant_row("reqjohnson00001", "800"), recorded_at=_at(4, 15))
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    week = await _service(store, _Grants([live])).read(2031, casework=False, finance=False, development=True)
    assert next(f for f in week.development or [] if f.key == "awards").value == 1
    gone = _Grants([replace(live, is_reversed=True)])
    week = await _service(store, gone).read(2031, casework=False, finance=False, development=True)
    assert next(f for f in week.development or [] if f.key == "awards").value == 0


@pytest.mark.asyncio
async def test_finances_families_helped_says_it_is_season_to_date(store_with_posts: tuple[_Store, _Grants]) -> None:
    week = await _service(*store_with_posts).read(2031, casework=False, finance=True, development=False)
    assert next(f for f in week.finance or [] if f.key == "helped").label == "Families helped so far"


# --- Visual fix wave (2026-10-11): the feed names households as the grid does, and links only the name -----------


class _Labels:
    """The household page's labeler: each household's adults' label, and the adults' surnames (family_label)."""

    SURNAMES: ClassVar[dict[str, str]] = {
        "Pat Johnson & Alex Garcia": "Johnson & Garcia",
        "Liam & Olivia Becker": "Becker",
        "Olivia & Wei Chen": "Chen",
    }

    def __init__(self, labels: dict[int, str]) -> None:
        self.labels = labels
        self.asked: list[frozenset[int]] = []

    async def __call__(self, year: int, households: Any) -> dict[int, Any]:
        from api.services.financial_aid_household_page import HouseholdLabel

        self.asked.append(frozenset(households))
        return {
            h: HouseholdLabel(self.labels[h], "", self.SURNAMES.get(self.labels[h], ""))
            for h in households
            if h in self.labels
        }


class _Drafts:
    def __init__(self, version: Any) -> None:
        self.version = version

    async def load(self, year: int, version: int | None = None) -> Any:
        return self.version


def _labelled(store: FakeDecisionsStore, grants: _Grants, **kw: Any) -> TodayWeekService:
    labels = _Labels(
        {1000001: "Pat Johnson & Alex Garcia", 1000002: "Liam & Olivia Becker", 1000003: "Olivia & Wei Chen"}
    )
    return TodayWeekService(
        store=store,
        grants=grants,
        pricing=FakeRules(approved()),
        awards=_headline(store, grants),
        labels=labels,
        clock=lambda: NOW,
        **kw,
    )


@pytest.mark.asyncio
async def test_the_feed_names_a_household_by_surname_and_marks_the_name_to_link(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """Owner ruling 19 (1a, 2026-10-11): feed names are last names only, so a line fits one line. A camper request's
    item reads the camper's surname (CampMinder's last name); a household-level (Family Camp) request's the adults'
    surnames, a shared one once. The item says which words are the name, so only the name is the link. The label is
    read only for the household-level items. (Chips and to-dos keep ruling 18's full names.)"""
    store, grants = store_with_posts
    seed_request(store, "reqchenfc000001", household=1000003, person=0)
    _event(store, "reqchenfc000001", "accept", _at(4, 16, 16))
    service = _labelled(store, grants)
    week = await service.read(2031, casework=True, finance=False, development=False)
    accepted = {f.household_cm_id: f for f in week.feed if f.kind == "accepted"}
    assert (accepted[1000002].words, accepted[1000002].name) == ("Garcia accepted", "Garcia")
    assert (accepted[1000003].words, accepted[1000003].name) == ("Chen accepted", "Chen")
    posted = next(f for f in week.feed if f.kind == "posted" and f.household_cm_id == 1000001)
    assert (posted.words, posted.name) == ("Johnson · R1 $1,500", "Johnson")
    assert all("household" not in f.words for f in week.feed)
    assert service._labels.asked == [frozenset({1000003})]  # type: ignore[union-attr]


@pytest.mark.asyncio
async def test_a_family_camp_item_with_two_surnames_names_both(store_with_posts: tuple[_Store, _Grants]) -> None:
    """Ruling 19 (1a): adults with different surnames read "Johnson & Garcia", as the household chip's short name
    (family_label) joins them."""
    store, grants = store_with_posts
    seed_request(store, "reqjohnfc000001", household=1000001, person=0)
    _event(store, "reqjohnfc000001", "accept", _at(4, 16, 16))
    week = await _labelled(store, grants).read(2031, casework=True, finance=False, development=False)
    fc = next(f for f in week.feed if f.kind == "accepted" and f.household_cm_id == 1000001)
    assert (fc.words, fc.name) == ("Johnson & Garcia accepted", "Johnson & Garcia")


@pytest.mark.asyncio
async def test_every_family_line_is_short_and_leads_with_the_name(store_with_posts: tuple[_Store, _Grants]) -> None:
    """Ruling 19 (1a): shorter words, one line, as the mock: "Hart · R1 $1,200", not "Samuel Hart · R1 posted ·
    $1,200". The name still leads every family line (ruling W2). The grant line has its own test (six items cap the feed)."""
    store, grants = store_with_posts
    _event(store, "reqgarcia000001", "approve", _at(4, 16, 17), amount="1200")
    seed_request(store, "reqoldpost00001", household=1000002, person=1000012)
    _posted_on(store, "reqoldpost00001", _at(4, 1, 18), date(2031, 4, 1))  # overdue from Wed 4/16, camp midnight
    week = await _labelled(store, grants).read(2031, casework=True, finance=True, development=False)
    words = {f.kind: f.words for f in week.feed}
    assert words["approved"] == "Garcia · R1 approved $1,200"
    assert words["overdue"] == "Garcia waiting 14+ days"
    family = [f for f in week.feed if f.household_cm_id is not None]
    assert family
    assert all(f.words.startswith(f.name) for f in family)


@pytest.mark.asyncio
async def test_a_grant_line_leads_with_the_name_and_says_unmatched_not_a_funder(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """Audit N4 / ruling W2: the name leads the line, so what a narrow column cuts is never the name. Audit R25:
    a grant no funder claims says "Unmatched", since "A funder" reads like a real funder's name. Development's
    funder lines are unchanged by ruling 19."""
    store, grants = store_with_posts
    week = await _labelled(store, grants).read(2031, casework=True, finance=False, development=False)
    grant = next(f for f in week.feed if f.kind == "grant")
    assert (grant.words, grant.name) == ("Johnson · Regional Fund grant", "Johnson")
    grants.register = [replace(grants.register[0], grantor_key="")]
    week = await _labelled(store, grants).read(2031, casework=True, finance=False, development=True)
    assert next(f for f in week.feed if f.kind == "grant").words == "Johnson · Unmatched grant"
    dev = await _labelled(store, grants).read(2031, casework=False, finance=False, development=True)
    assert next(f for f in dev.feed if f.kind == "grant").words == "Unmatched grant · $800 posted"


@pytest.mark.asyncio
async def test_the_feed_shows_this_week_only_and_nothing_in_the_future(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """Ruling W6 (audit N5): Monday 00:00 camp time through now, newest first. Last week's items, and a grant
    recorded after now (a future-dated row), never appear; a quiet week is an empty feed."""
    store, grants = store_with_posts
    grants.register = [
        replace(grants.register[0], recorded_at=_at(4, 13)),  # last Sunday
        replace(grants.register[0], recorded_at=datetime(2031, 4, 14, 7, 30, tzinfo=UTC)),  # Mon 00:30 camp time
        replace(grants.register[0], recorded_at=_at(4, 20)),  # next Sunday: future
    ]
    week = await _labelled(store, grants).read(2031, casework=True, finance=True, development=False)
    start = datetime(2031, 4, 14, 7, tzinfo=UTC)  # Monday 00:00 camp time
    assert week.feed
    assert all(start <= f.at <= NOW for f in week.feed)
    assert [f.at for f in week.feed if f.kind == "grant"] == [datetime(2031, 4, 14, 7, 30, tzinfo=UTC)]
    quiet = _Store()
    seed_request(quiet, "reqjohnson00001", household=1000001)
    _event(quiet, "reqjohnson00001", "post", _at(4, 8))  # last week only
    empty = await _labelled(quiet, _Grants([])).read(2031, casework=True, finance=True, development=True)
    assert empty.feed == []


@pytest.mark.asyncio
async def test_development_grant_lines_link_nothing_and_funder_edits_link_the_funder(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """The mock: development's grant lines are plain; a funder edit bolds and links the funder's name."""
    week = await _labelled(*store_with_posts).read(2031, casework=False, finance=False, development=True)
    grant = next(f for f in week.feed if f.kind == "grant")
    assert (grant.words, grant.name) == ("Regional Fund grant · $800 posted", "")
    edit = next(f for f in week.feed if f.kind == "funder")
    assert (edit.words, edit.name, edit.href_kind) == ("Regional Fund updated", "Regional Fund", "funders")


@pytest.mark.asyncio
async def test_finances_feed_says_when_a_rules_section_was_saved_as_a_draft(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """Audit F21 (spec §8.1, ✎): a rules section edited this week is a finance feed item naming the section."""
    from bunking.financial_aid.rules.lifecycle import SectionStatus
    from tests.unit.api.services.decisions_fakes import approved

    version = approved()
    status = {
        **version.section_status,
        "round3": SectionStatus(state="draft", edited_by="finance", edited_at=_at(4, 15, 18)),
        "tiers": SectionStatus(state="draft", edited_by="finance", edited_at=_at(4, 1)),  # last month: not this week
    }
    store, grants = store_with_posts
    service = _labelled(store, grants, rules=_Drafts(version.model_copy(update={"section_status": status})))
    week = await service.read(2031, casework=True, finance=True, development=False)
    sections = [f for f in week.feed if f.kind == "section"]
    assert [(f.words, f.name, f.href_kind) for f in sections] == [
        ("Who can ask, and how much section saved as a draft", "Who can ask, and how much", "rules")
    ]
    registrar = await service.read(2031, casework=True, finance=False, development=False)
    assert [f for f in registrar.feed if f.kind == "section"] == []


@pytest.mark.asyncio
async def test_you_approved_says_how_many_requests_it_counts(store_with_posts: tuple[_Store, _Grants]) -> None:
    """Audit F19 (spec §7.2: You approved $ "with {n} req")."""
    store, grants = store_with_posts
    quiet = await _labelled(store, grants).read(2031, casework=False, finance=True, development=False)
    assert next(f for f in quiet.finance or [] if f.key == "approved").note == ""  # "0 req" says nothing
    _event(store, "reqjohnson00001", "approve", _at(4, 15), amount="1200")
    _event(store, "reqgarcia000001", "approve", _at(4, 16), amount="800")
    week = await _labelled(store, grants).read(2031, casework=False, finance=True, development=False)
    approved_figure = next(f for f in week.finance or [] if f.key == "approved")
    assert (approved_figure.value, approved_figure.note) == (2000, "2 req")


# --- Final check (2026-10-11) ------------------------------------------------------------------------------------
# S1: development's Awards counts as the headline counts (each camper and session once, camp aid and outside grants
# together, ruling 15): the week's figure is how many awards the season gained in it.
# S2: the waiting-14+-days item runs on the Waiting on the family line's own clock and population: the CampMinder post
# day, live requests, rounds not clawed back. An undated post (the reproduced load) is no item.


def _posted_on(
    store: FakeDecisionsStore,
    request_id: str,
    created: datetime,
    effective_on: date | None,
    *,
    round_: int = 1,
    lock_source: str = "tick",
) -> None:
    store.events.append(
        DecisionEvent(
            id=f"evt{len(store.events):012d}",
            request_id=request_id,
            round=round_,
            kind="post",
            created=created,
            amount=Decimal(1500),
            effective_on=effective_on,
            lock_source=lock_source,
            rules_version=1,
            snapshot={"pool": "camp_pool", "counts_toward_budget": True},
        )
    )


def _priced(store: FakeDecisionsStore, now: datetime, grants: _Grants | None = None) -> TodayWeekService:
    grants = grants or _Grants([])
    return TodayWeekService(
        store=store,
        grants=grants,
        pricing=FakeRules(approved()),
        awards=_headline(store, grants, now),
        clock=lambda: now,
    )


def _awards(week: Any) -> tuple[float, float]:
    figure = next(f for f in week.development or [] if f.key == "awards")
    return figure.value, figure.previous


@pytest.mark.asyncio
async def test_s1_a_camp_post_and_an_outside_grant_on_one_session_are_one_award() -> None:
    """The headline: "The camp's aid plus a grant on the same session is one award". A camper posted and granted on
    the same session in the same week is one award, never two."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _event(store, "reqjohnson00001", "post", _at(4, 15))
    grants = _Grants([replace(grant_row("reqjohnson00001", "800"), recorded_at=_at(4, 16, 15))])
    week = await _service(store, grants).read(2031, casework=False, finance=False, development=True)
    assert _awards(week) == (1, 0)


@pytest.mark.asyncio
async def test_s1_a_later_round_on_a_session_already_awarded_is_no_new_award() -> None:
    """Round 2 posted this week on a session whose Round 1 posted last week: the season's awards did not grow."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _event(store, "reqjohnson00001", "post", _at(4, 8))
    store.events.append(replace(store.events[-1], id="evtround200001", round=2, created=_at(4, 15)))
    week = await _service(store, _Grants([])).read(2031, casework=False, finance=False, development=True)
    assert _awards(week) == (0, 1)


@pytest.mark.asyncio
async def test_s1_a_post_undone_and_ticked_again_is_one_award() -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _event(store, "reqjohnson00001", "post", _at(4, 14))
    _event(store, "reqjohnson00001", "unpost", _at(4, 14, 20), amount=None)
    _event(store, "reqjohnson00001", "post", _at(4, 15))
    week = await _service(store, _Grants([])).read(2031, casework=False, finance=False, development=True)
    assert _awards(week) == (1, 0)


@pytest.mark.asyncio
async def test_s1_two_sessions_are_two_awards_and_a_camp_only_grant_is_not_an_outside_one() -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqjohnson00002", household=1000001, session=1000102)
    _event(store, "reqjohnson00001", "post", _at(4, 14))
    _event(store, "reqjohnson00002", "post", _at(4, 15))
    camp = replace(
        grant_row("reqjohnson00001", "800", side="camp"),
        person_cm_id=1000099,
        recorded_at=_at(4, 15),
    )
    week = await _service(store, _Grants([camp])).read(2031, casework=False, finance=False, development=True)
    assert _awards(week) == (2, 0)


@pytest.mark.asyncio
async def test_s1_this_week_and_last_week_count_alike() -> None:
    """Johnson's session first posted Tue 4/8 (last week) and Garcia's Thu 4/10, past last week's Monday-to-Wednesday
    comparison; this week's later round and a grant on Johnson's session add no award."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqgarcia000001", household=1000002, person=1000012)
    _event(store, "reqjohnson00001", "post", _at(4, 8))
    _event(store, "reqgarcia000001", "post", _at(4, 10))
    store.events.append(replace(store.events[0], id="evtround200001", round=2, created=_at(4, 15)))
    grants = _Grants([replace(grant_row("reqjohnson00001", "800"), recorded_at=_at(4, 15))])
    week = await _service(store, grants).read(2031, casework=False, finance=False, development=True)
    assert _awards(week) == (0, 1)
    assert "each camper and session once" in next(f for f in week.development or [] if f.key == "awards").title


MAR24 = datetime(2027, 3, 24, 19, tzinfo=UTC)  # Wednesday, camp time 12:00 (PDT); the week began Mon 2027-03-22


@pytest.mark.asyncio
async def test_s2_a_back_dated_tick_goes_overdue_on_the_campminder_post_day_plus_fifteen() -> None:
    """Ticked Mon 3/22 for a post CampMinder made Mon 3/8: the Waiting line counts it overdue from Tue 3/23 (15 days
    after the post day), so the item is stamped then, at camp midnight, not 15 days after the tick."""
    store = FakeDecisionsStore()
    seed_request(store, "reqjohnson00001", household=1000001)
    _posted_on(store, "reqjohnson00001", datetime(2027, 3, 22, 18, tzinfo=UTC), date(2027, 3, 8))
    week = await _priced(store, MAR24).read(YEAR, casework=True, finance=False, development=False)
    overdue = [f for f in week.feed if f.kind == "overdue"]
    assert [f.at for f in overdue] == [datetime(2027, 3, 23, 7, tzinfo=UTC)]
    assert overdue[0].household_cm_id == 1000001


@pytest.mark.asyncio
async def test_s2_a_load_with_no_post_dates_never_floods_the_feed() -> None:
    """The 2026 reproduced load writes no effective_on: the Waiting line shows those families undated and not
    overdue, so the feed says nothing about them either."""
    store = FakeDecisionsStore()
    for n in range(4):
        rid = f"reqloaded0000{n}"
        seed_request(store, rid, household=1000001 + n, person=1000011 + n)
        _posted_on(store, rid, datetime(2027, 3, 8, 18, tzinfo=UTC), None, lock_source="reproduced")
    week = await _priced(store, MAR24).read(YEAR, casework=True, finance=False, development=False)
    assert [f for f in week.feed if f.kind == "overdue"] == []


@pytest.mark.asyncio
async def test_s2_a_cancelled_request_waits_on_no_one() -> None:
    store = FakeDecisionsStore()
    seed_request(store, "reqjohnson00001", household=1000001)
    _posted_on(store, "reqjohnson00001", datetime(2027, 3, 8, 18, tzinfo=UTC), date(2027, 3, 8))
    store.cancel_events.append(
        CancelEvent("can000000000001", "reqjohnson00001", "cancel", T0, reason="not_known", in_kindred=True)
    )
    week = await _priced(store, MAR24).read(YEAR, casework=True, finance=False, development=False)
    assert [f for f in week.feed if f.kind == "overdue"] == []


@pytest.mark.asyncio
async def test_s2_a_round_campminder_reversed_waits_on_no_one() -> None:
    """A withdrawn request whose CampMinder money was reversed (D54's claw-back) is not waiting on the family."""
    store = FakeDecisionsStore()
    seed_request(store, "reqjohnson00001", household=1000001, status="withdrawn")
    _posted_on(store, "reqjohnson00001", datetime(2027, 3, 8, 18, tzinfo=UTC), date(2027, 3, 8))
    seed_line(
        store,
        9001,
        "1500",
        posted=datetime(2027, 3, 8, 18, tzinfo=UTC),
        reversed_at=datetime(2027, 3, 12, 18, tzinfo=UTC),
    )
    store.synced_at = datetime(2027, 3, 13, 18, tzinfo=UTC)
    week = await _priced(store, MAR24).read(YEAR, casework=True, finance=False, development=False)
    assert [f for f in week.feed if f.kind == "overdue"] == []


@pytest.mark.asyncio
async def test_s2_the_item_appears_once_per_request_as_the_line_counts_it() -> None:
    """Two rounds waiting on one request are one family waiting: the line counts requests (over_14_days)."""
    store = FakeDecisionsStore()
    seed_request(store, "reqjohnson00001", household=1000001)
    _posted_on(store, "reqjohnson00001", datetime(2027, 3, 8, 18, tzinfo=UTC), date(2027, 3, 8))
    _posted_on(store, "reqjohnson00001", datetime(2027, 3, 8, 19, tzinfo=UTC), date(2027, 3, 8), round_=2)
    week = await _priced(store, MAR24).read(YEAR, casework=True, finance=False, development=False)
    assert [f.kind for f in week.feed].count("overdue") == 1


@pytest.mark.asyncio
async def test_s2_development_feed_names_no_household() -> None:
    """Development's feed names no family (§9.4), though its Awards now read the priced season (#3156)."""
    store = FakeDecisionsStore()
    seed_request(store, "reqjohnson00001", household=1000001)
    _posted_on(store, "reqjohnson00001", datetime(2027, 3, 8, 18, tzinfo=UTC), date(2027, 3, 8))
    week = await _priced(store, MAR24).read(YEAR, casework=False, finance=False, development=True)
    assert all(f.household_cm_id is None for f in week.feed)


# --- An undone tick is not this week's news (owner, 2026-10-14) ---------------------------------------------------


@pytest.mark.asyncio
async def test_a_posted_or_accepted_tick_that_was_undone_drops_out_of_the_feed_and_the_figures() -> None:
    """A Posted ticked by mistake, undone and ticked again shows once: the undone post and accept are dropped from
    the feed and from the week's counts, and the re-tick stands (owner: "id prefer they be dropped")."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _event(store, "reqjohnson00001", "post", _at(4, 14, 16), "400")
    _event(store, "reqjohnson00001", "accept", _at(4, 14, 17))
    _event(store, "reqjohnson00001", "unaccept", _at(4, 14, 18))
    _event(store, "reqjohnson00001", "unpost", _at(4, 14, 19))
    _event(store, "reqjohnson00001", "post", _at(4, 14, 20), "400")
    _event(store, "reqjohnson00001", "accept", _at(4, 14, 21))
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    kinds = [f.kind for f in week.feed if f.kind in ("posted", "accepted")]
    assert sorted(kinds) == ["accepted", "posted"]
    assert next(f for f in week.registrar or [] if f.key == "posted").value == 1
    assert next(f for f in week.registrar or [] if f.key == "answered").value == 1
    assert next(f for f in week.finance or [] if f.key == "avg").value == 400


@pytest.mark.asyncio
async def test_an_undone_post_with_no_re_tick_leaves_nothing_in_the_feed() -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _event(store, "reqjohnson00001", "post", _at(4, 15, 16), "400")
    _event(store, "reqjohnson00001", "unpost", _at(4, 15, 17))
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    assert [f for f in week.feed if f.kind == "posted"] == []
    assert next(f for f in week.registrar or [] if f.key == "posted").value == 0
    assert next(f for f in week.finance or [] if f.key == "helped").value == 0


# --- Families helped so far counts households whose posting still stands (owner, 2026-12-07) -------------------------


def _helped(week: Any) -> Any:
    return next(f for f in week.finance or [] if f.key == "helped")


@pytest.mark.asyncio
async def test_families_helped_drops_a_household_whose_post_was_unposted_later() -> None:
    """Posted last week, unposted this week: it was helped as of last Wednesday and is not now, so the figure
    follows the label ("so far" is a count of families whose award stands), not every post that ever happened."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqgarcia000001", household=1000002, person=1000012)
    _event(store, "reqjohnson00001", "post", _at(4, 7))
    _event(store, "reqgarcia000001", "post", _at(4, 8))
    _event(store, "reqjohnson00001", "unpost", _at(4, 15))
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    helped = _helped(week)
    assert (helped.value, helped.previous) == (1, 2)


@pytest.mark.asyncio
async def test_families_helped_counts_a_household_posted_again_after_an_unpost() -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _event(store, "reqjohnson00001", "post", _at(4, 7))
    _event(store, "reqjohnson00001", "unpost", _at(4, 8))
    _event(store, "reqjohnson00001", "post", _at(4, 15))
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    helped = _helped(week)
    assert (helped.value, helped.previous) == (1, 0)


@pytest.mark.asyncio
async def test_families_helped_counts_a_household_once_while_any_of_its_rounds_stands() -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqjohnson00002", household=1000001, person=1000012)
    _event(store, "reqjohnson00001", "post", _at(4, 14))
    _event(store, "reqjohnson00002", "post", _at(4, 15))
    _event(store, "reqjohnson00001", "unpost", _at(4, 16, 10))
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    assert _helped(week).value == 1


@pytest.mark.asyncio
async def test_families_helped_drops_a_household_whose_money_campminder_took_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A cancelled request whose posted money CampMinder reversed is no longer helped, from the day it came back
    (the season's reversed_on, D54), so last week's figure still counts it."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    seed_request(store, "reqgarcia000001", household=1000002, person=1000012)
    _event(store, "reqjohnson00001", "post", _at(4, 7))
    _event(store, "reqgarcia000001", "post", _at(4, 8))

    async def season(self: FinancialAidDecisionsService, year: int) -> Any:
        return SimpleNamespace(priced={}, reversed_on={"reqjohnson00001": date(2031, 4, 15)})

    monkeypatch.setattr(FinancialAidDecisionsService, "season", season)
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    helped = _helped(week)
    assert (helped.value, helped.previous) == (1, 2)


@pytest.mark.asyncio
async def test_a_late_matchs_posted_tick_counts_as_an_offer_posted_unless_undone(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """Spec A v2: a late match ticked Posted is an offer posted this week, as a Round's tick is; one undone is not."""
    store, grants = store_with_posts
    _event(store, "reqjohnson00001", "match_post", _at(4, 16, 18), amount="500")
    week = await _service(store, grants).read(2031, casework=True, finance=False, development=False)
    assert next(f for f in week.registrar or [] if f.key == "posted").value == 4
    _event(store, "reqjohnson00001", "match_unpost", _at(4, 16, 19), amount=None)
    week = await _service(store, grants).read(2031, casework=True, finance=False, development=False)
    assert next(f for f in week.registrar or [] if f.key == "posted").value == 3


@pytest.mark.asyncio
async def test_an_unpost_of_round_1_takes_back_its_late_matchs_tick_too(
    store_with_posts: tuple[_Store, _Grants],
) -> None:
    """As the fold reads it (rounds._latest_undo): undoing Round 1's Posted tick clears a late match posted on it, so
    the match's tick is no offer posted either. The unpost takes back Johnson's Round 1 ticks and the match with them;
    Garcia's alone stands."""
    store, grants = store_with_posts
    _event(store, "reqjohnson00001", "match_post", _at(4, 16, 18), amount="500")
    _event(store, "reqjohnson00001", "unpost", _at(4, 16, 19), amount=None)
    week = await _service(store, grants).read(2031, casework=True, finance=False, development=False)
    assert next(f for f in week.registrar or [] if f.key == "posted").value == 1


# --- A match CampMinder posted is no offer (big push 130) ----------------------------------------------------------

_MATCH_ONLY = {"round": 1, "decided": "500", "result": None, "match": "500", "match_fund": "riverbend_match"}
_CONVERTED = {"round": 1, "match": "500", "match_fund": "riverbend_match", "regular_open": True}


def _match_post(store: FakeDecisionsStore, request_id: str, created: datetime, snapshot: dict[str, Any]) -> None:
    """The nightly match job's own post: CampMinder posted the camp's match, and staff offered nothing."""
    _event(store, request_id, "post", created, amount="500")
    store.events[-1] = replace(store.events[-1], snapshot=snapshot, lock_source="campminder_added")


def _week_figures(week: Any) -> dict[str, tuple[float, float]]:
    return {f.key: (f.value, f.previous) for f in [*(week.registrar or []), *(week.finance or [])]}


@pytest.mark.asyncio
async def test_a_match_campminder_posted_on_its_own_is_no_offer_this_week_or_last() -> None:
    """Nobody offered the family anything, so Offers posted, Queue cleared, Avg award and the feed leave it out, in
    both windows. Families helped keeps it: the money stands."""
    store = _Store()
    for request_id, household, person in (
        ("reqmatch0000001", 1000001, 1000011),
        ("reqmatch0000002", 1000002, 1000012),
        ("reqoffer0000001", 1000003, 1000013),
    ):
        seed_request(store, request_id, household=household, person=person)
    _match_post(store, "reqmatch0000001", _at(4, 7), _MATCH_ONLY)
    _match_post(store, "reqmatch0000002", _at(4, 15), _MATCH_ONLY)
    _event(store, "reqoffer0000001", "post", _at(4, 15, 18), amount="1500")
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    figures = _week_figures(week)
    assert (figures["posted"], figures["cleared"]) == ((1, 0), (1, 0))
    assert figures["avg"] == (1500, 0)
    assert figures["helped"] == (3, 1)
    assert [f.words for f in week.feed if f.kind == "posted"] == ["Chen · R1 $1,500"]


@pytest.mark.asyncio
async def test_a_form_taking_over_a_match_is_no_new_offer_and_the_real_round_1_counts_once() -> None:
    """The nightly conversion undoes the match-only post and writes the match lock on the form's request. Neither is an
    offer; the family stays helped; staff's own Round 1 later that week is the one offer."""
    store = _Store()
    seed_request(store, "reqmatch0000001", household=1000001, person=1000011)
    seed_request(store, "reqform00000001", household=1000001, person=1000011)
    _match_post(store, "reqmatch0000001", _at(4, 7), _MATCH_ONLY)
    _event(store, "reqmatch0000001", "unpost", _at(4, 14), amount=None)
    _match_post(store, "reqform00000001", _at(4, 14), _CONVERTED)
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    figures = _week_figures(week)
    assert (figures["posted"], figures["cleared"], figures["avg"]) == ((0, 0), (0, 0), (0, 0))
    assert figures["helped"] == (1, 1)
    assert [f for f in week.feed if f.kind == "posted"] == []
    _event(store, "reqform00000001", "post", _at(4, 15), amount="1500")
    store.events[-1] = replace(store.events[-1], snapshot={"result": {"r1": "1000"}, "match": "500"})
    week = await _service(store, _Grants([])).read(2031, casework=True, finance=True, development=False)
    figures = _week_figures(week)
    assert (figures["posted"], figures["cleared"], figures["avg"]) == ((1, 0), (1, 0), (1500, 0))
    assert [f.words for f in week.feed if f.kind == "posted"] == ["Johnson · R1 $1,500"]


# --- Outside grants in counts a grant posted to the whole household (big push 231) ---------------------------------


def _household_grant(amount: str, recorded: datetime, **over: Any) -> Any:
    """An outside line CampMinder posted to a household whose camper nobody has named: the register counts it for no
    request, but it is money in, and Awards counts it."""
    row = replace(grant_row("reqjohnson00001", amount), recorded_at=recorded, counts=False, requests=())
    return replace(row, person_cm_id=0, session_cm_id=0, **over)


def _outside_in(week: Any) -> tuple[float, float]:
    figure = next(f for f in week.development or [] if f.key == "outside_in")
    return figure.value, figure.previous


@pytest.mark.asyncio
async def test_a_grant_posted_to_the_household_is_in_outside_grants_in_and_developments_feed() -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    grants = _Grants([_household_grant("800", _at(4, 15)), _household_grant("300", _at(4, 8))])
    week = await _service(store, grants).read(2031, casework=False, finance=False, development=True)
    assert _outside_in(week) == (800, 300)
    assert [f.words for f in week.feed if f.kind == "grant"] == ["Regional Fund grant · $800 posted"]


@pytest.mark.asyncio
async def test_an_undecided_reversed_or_withdrawn_line_is_no_outside_grant_in() -> None:
    """Only a live outside line CampMinder posted joins: not a line nobody has decided who pays (it isn't outside yet),
    not a reversed one, and not a commitment that no longer counts (its camper cancelled)."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    grants = _Grants(
        [
            _household_grant("800", _at(4, 15), side="undecided"),
            _household_grant("700", _at(4, 15), is_reversed=True),
            _household_grant("600", _at(4, 15), kind="commitment"),
        ]
    )
    week = await _service(store, grants).read(2031, casework=False, finance=False, development=True)
    assert _outside_in(week) == (0, 0)
    assert [f for f in week.feed if f.kind == "grant"] == []


@pytest.mark.asyncio
async def test_an_open_commitment_still_counts_in_outside_grants_in() -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    open_one = replace(grant_row("reqjohnson00001", "900"), kind="commitment", recorded_at=_at(4, 15))
    week = await _service(store, _Grants([open_one])).read(2031, casework=False, finance=False, development=True)
    assert _outside_in(week) == (900, 0)


@pytest.mark.asyncio
async def test_a_household_line_that_may_post_an_open_commitment_is_counted_once() -> None:
    """A fund promised one camper $800, then CampMinder posted that fund's $800 to the household. Until staff place the
    line the commitment still counts, so the line waits: one grant, never both. A second line is a grant of its own."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    promised = replace(
        grant_row("reqjohnson00001", "800", transaction_cm_id=0),
        kind="commitment",
        commitment_id="grant0000000001",
        recorded_on="2031-04-14",
        recorded_at=_at(4, 14),
    )
    posting = _household_grant("800", _at(4, 15), recorded_on="2031-04-15")
    second = _household_grant("300", _at(4, 15), recorded_on="2031-04-15", transaction_cm_id=9002)

    async def read(*rows: Any) -> Any:
        return await _service(store, _Grants(list(rows))).read(2031, casework=False, finance=False, development=True)

    week = await read(posting, promised)
    assert _outside_in(week) == (800, 0)
    assert len([f for f in week.feed if f.kind == "grant"]) == 1
    assert _outside_in(await read(second, posting, promised)) == (1100, 0)


@pytest.mark.parametrize(
    ("line", "commitment"),
    [
        ({"household_cm_id": 1000002}, {}),  # another family's line
        ({"grantor_key": "other_fund"}, {}),  # another fund's
        ({"recorded_on": "2031-04-13"}, {}),  # posted before the promise: a different grant
        ({}, {"program_family": "family_camp"}),  # a household program's promise is met by its own program's line
    ],
)
@pytest.mark.asyncio
async def test_a_household_line_that_cannot_post_the_commitment_counts_beside_it(
    line: dict[str, Any], commitment: dict[str, Any]
) -> None:
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    promised = replace(
        grant_row("reqjohnson00001", "900", transaction_cm_id=0),
        **{"kind": "commitment", "recorded_on": "2031-04-14", "recorded_at": _at(4, 14), **commitment},
    )
    posting = _household_grant("800", _at(4, 15), **{"recorded_on": "2031-04-15", **line})
    week = await _service(store, _Grants([posting, promised])).read(
        2031, casework=False, finance=False, development=True
    )
    assert _outside_in(week) == (1700, 0)


@pytest.mark.asyncio
async def test_a_household_line_counts_when_the_promise_no_longer_does() -> None:
    """The promised camper cancelled, so the commitment counts nowhere and holds no line back."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    promised = replace(
        grant_row("reqjohnson00001", "800", transaction_cm_id=0),
        kind="commitment",
        recorded_on="2031-04-14",
        recorded_at=_at(4, 14),
        counts=False,
    )
    posting = _household_grant("800", _at(4, 15), recorded_on="2031-04-15")
    week = await _service(store, _Grants([posting, promised])).read(
        2031, casework=False, finance=False, development=True
    )
    assert _outside_in(week) == (800, 0)


@pytest.mark.asyncio
async def test_a_household_grant_stays_out_of_the_registrars_feed_and_grants_entered() -> None:
    """The registrar's Grants entered counts grants on a camper, and the family feed lists the same ones."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    grants = _Grants([_household_grant("800", _at(4, 15))])
    week = await _service(store, grants).read(2031, casework=True, finance=False, development=True)
    assert _week_figures(week)["grants"] == (0, 0)
    assert [f for f in week.feed if f.kind == "grant"] == []
    assert _outside_in(week) == (800, 0)


@pytest.mark.asyncio
async def test_the_feed_reads_money_in_whole_dollars() -> None:
    """Owner 2026-12-24: Camperships shows whole dollars. The lock and the grant keep their cents."""
    store = _Store()
    seed_request(store, "reqjohnson00001", household=1000001)
    _event(store, "reqjohnson00001", "post", _at(4, 15), amount="864.72")
    grants = _Grants([replace(row, amount=row.amount + Decimal("0.72")) for row in _register()])
    service = _service(store, grants)
    week = await service.read(2031, casework=True, finance=True, development=False)
    assert [f.words for f in week.feed if f.kind == "posted"] == ["Johnson · R1 $865"]
    dev = await service.read(2031, casework=False, finance=False, development=True)
    assert [f.words for f in dev.feed if f.kind == "grant"] == ["Regional Fund grant · $801 posted"]
