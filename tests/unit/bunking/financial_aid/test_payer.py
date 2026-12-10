"""PayerIndex: the ONE rule that turns a line's stored payer into what it means (who-pays spec §5)."""

from __future__ import annotations

import logging
from dataclasses import replace

import pytest

from bunking.financial_aid.payer import Fund, FundTerms, LineMeaning, PayerIndex

OWN = "own_aid"
NEED = "community_fund_a"
INCENTIVE = "community_fund_b"
RETIRED = "community_fund_retired"
MATCH = "camp_match_fund"
YEAR = 2026


def _terms(key: str, year: int = YEAR, **over: object) -> FundTerms:
    base = FundTerms(
        fund_key=key,
        year=year,
        side="outside",
        by_request=False,
        program_families=frozenset(),
        incentive=False,
        pays_last=False,
        aid_form_question="",
        changed_at="",
    )
    return replace(base, **over)  # type: ignore[arg-type]


def _index(extra_terms: list[FundTerms] | None = None) -> PayerIndex:
    terms = [
        _terms(OWN, side="camp", by_request=True),
        _terms(NEED, program_families=frozenset({"overnight"}), aid_form_question="fund_a_ask"),
        _terms(INCENTIVE, incentive=True, pays_last=True),
        _terms(RETIRED),
        _terms(MATCH, side="camp", by_request=False, incentive=True, program_families=frozenset({"summer"})),
        *(extra_terms or []),
    ]
    funds = {
        k: Fund(key=k, name=f"Fund {k}", archived=k == RETIRED, notes="")
        for k in (OWN, NEED, INCENTIVE, RETIRED, MATCH)
    }
    payers = {
        "own line": OWN,
        "need line": NEED,
        "incentive line": INCENTIVE,
        "marker line": "not_aid",
        "undecided line": "",
        "orphan line": "community_fund_missing",
        "retired line": RETIRED,
        "match line": MATCH,
    }
    return PayerIndex(payers, funds, {(t.fund_key, t.year): t for t in terms})


def test_a_camp_fund_by_request_counts_toward_the_budget_and_has_no_families() -> None:
    m = _index().meaning("own line", YEAR)
    assert (m.side, m.payer, m.fund is not None and m.fund.key) == ("camp", OWN, OWN)
    assert m.counts_as_aid
    assert m.counts_toward_budget
    assert m.by_request
    assert m.program_families == frozenset()
    assert not m.needs_group
    assert not m.offsets_award
    assert m.grantor_key == ""


def test_a_camp_fund_that_is_not_by_request_is_a_camp_fund() -> None:
    m = _index().meaning("match line", YEAR)
    assert m.side == "camp"
    assert not m.by_request
    assert m.camp_fund
    assert m.counts_toward_budget


def test_the_camps_own_by_request_aid_is_no_camp_fund() -> None:
    m = _index().meaning("own line", YEAR)
    assert m.side == "camp"
    assert m.by_request
    assert not m.camp_fund


def test_an_outside_fund_is_no_camp_fund() -> None:
    assert not _index().meaning("need line", YEAR).camp_fund


def test_an_outside_need_fund_offsets_the_award_and_names_its_families() -> None:
    m = _index().meaning("need line", YEAR)
    assert m.side == "outside"
    assert m.counts_as_aid
    assert not m.counts_toward_budget
    assert m.offsets_award
    assert not m.pays_last
    assert not m.incentive
    assert m.program_families == frozenset({"overnight"})
    assert not m.needs_group
    assert m.grantor_key == NEED
    assert m.aid_form_question == "fund_a_ask"


def test_an_outside_incentive_that_pays_last_does_not_offset_the_award() -> None:
    m = _index().meaning("incentive line", YEAR)
    assert m.side == "outside"
    assert m.incentive
    assert m.pays_last
    assert not m.offsets_award
    assert m.needs_group  # outside with no families, as today's rule
    assert m.grantor_key == INCENTIVE


def test_not_aid_is_never_counted_and_has_no_fund_or_terms() -> None:
    m = _index().meaning("marker line", YEAR)
    assert (m.side, m.fund, m.terms, m.payer) == ("not_aid", None, None, "not_aid")
    assert not m.counts_as_aid
    assert not m.counts_toward_budget
    assert not m.offsets_award
    assert not m.needs_group
    assert m.grantor_key == ""
    assert m.program_families == frozenset()
    assert not m.pays_last
    assert not m.incentive
    assert not m.by_request
    assert m.aid_form_question == ""


def test_undecided_covers_a_blank_payer_and_a_description_with_no_source_row() -> None:
    for key in ("undecided line", "no such description"):
        m = _index().meaning(key, YEAR)
        assert (m.side, m.fund, m.terms, m.payer) == ("undecided", None, None, "")
        assert not m.counts_as_aid
        assert not m.counts_toward_budget
        assert not m.needs_group


def test_a_payer_naming_a_missing_fund_is_undecided_and_logged_never_a_crash(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.WARNING):
        m = _index().meaning("orphan line", YEAR)
    assert m.side == "undecided"
    assert m.fund is None
    assert not m.counts_as_aid
    assert "community_fund_missing" in caplog.text


def test_a_fund_with_no_terms_by_the_year_is_undecided_and_logged(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        m = _index().meaning("need line", YEAR - 1)  # its first terms row is 2026
    assert m.side == "undecided"
    assert m.terms is None
    assert not m.counts_as_aid
    assert NEED in caplog.text


def test_meaning_uses_the_postings_season_terms() -> None:
    index = _index([_terms(NEED, 2027, incentive=True, program_families=frozenset({"day"}))])
    assert not index.meaning("need line", 2026).incentive
    later = index.meaning("need line", 2027)
    assert later.incentive
    assert later.program_families == frozenset({"day"})
    assert index.meaning("need line", 2028).incentive  # no own row: the latest earlier season's


def test_the_index_exposes_funds_and_terms() -> None:
    index = _index()
    assert set(index.funds()) == {OWN, NEED, INCENTIVE, RETIRED, MATCH}
    terms = index.fund_terms(NEED, 2030)
    assert terms is not None
    assert terms.year == YEAR
    assert index.fund_terms(NEED, 2025) is None
    assert isinstance(index.meaning("need line", YEAR), LineMeaning)


def test_an_archived_fund_still_counts_as_aid() -> None:
    m = _index().meaning("retired line", YEAR)
    assert m.fund is not None
    assert m.fund.archived
    assert m.side == "outside"
    assert m.counts_as_aid


def test_an_undecided_meaning_from_a_bad_payer_keeps_the_key() -> None:
    index = _index()
    assert index.meaning("orphan line", YEAR).payer == "community_fund_missing"
    no_terms = index.meaning("need line", YEAR - 1)
    assert no_terms.payer == NEED
    assert no_terms.side == "undecided"
    assert no_terms.fund is None
    assert no_terms.terms is None


def test_a_by_request_fund_has_no_families_even_when_its_terms_list_some() -> None:
    index = _index([_terms(OWN, 2027, side="camp", by_request=True, program_families=frozenset({"overnight"}))])
    m = index.meaning("own line", 2027)
    assert m.terms is not None
    assert m.terms == index.fund_terms(OWN, 2027)  # the season's own row, carried on the meaning
    assert m.by_request
    assert m.program_families == frozenset()  # by request: it reports under each request's program, never a list


def test_a_fund_that_is_not_by_request_says_so_and_an_undecided_line_asks_no_form_question() -> None:
    need = _index().meaning("need line", YEAR)
    assert not need.by_request
    assert need.program_families == frozenset({"overnight"})
    undecided = _index().meaning("undecided line", YEAR)
    assert (undecided.aid_form_question, undecided.by_request, undecided.pays_last) == ("", False, False)
    assert not undecided.incentive
    assert undecided.grantor_key == ""
    assert not undecided.offsets_award


def test_a_bad_payers_warning_names_the_season_it_was_read_in(caplog: pytest.LogCaptureFixture) -> None:
    index = _index()
    with caplog.at_level(logging.WARNING):
        index.meaning("orphan line", YEAR)
        index.meaning("orphan line", YEAR + 1)  # another season: its own warning, naming that season
        index.meaning("need line", YEAR - 1)
    messages = [r.getMessage() for r in caplog.records]
    assert f"aid payer 'community_fund_missing' names no fund (season {YEAR}); reading it as undecided" in messages
    assert f"aid payer 'community_fund_missing' names no fund (season {YEAR + 1}); reading it as undecided" in messages
    assert f"aid fund '{NEED}' has no terms in or before {YEAR - 1}; reading it as undecided" in messages


def test_each_bad_payer_and_year_warns_once_per_index(caplog: pytest.LogCaptureFixture) -> None:
    index = _index()
    with caplog.at_level(logging.WARNING):
        for _ in range(3):
            index.meaning("orphan line", YEAR)
            index.meaning("need line", YEAR - 1)
    assert caplog.text.count("community_fund_missing") == 1
    assert caplog.text.count(NEED) == 1
    with caplog.at_level(logging.WARNING):
        index.meaning("need line", YEAR - 2)
    assert caplog.text.count(NEED) == 2
