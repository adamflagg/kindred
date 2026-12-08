"""The legacy who-pays rule: what the PR 1 backfill decides from funder_type, counts_as_aid and grantor_key."""

from bunking.financial_aid.payer import NOT_AID, OWN_AID_KEY, UNDECIDED, payer_from_legacy


def test_camp_that_counts_is_own_aid() -> None:
    assert payer_from_legacy("camp", True, "") == OWN_AID_KEY == "own_aid"


def test_camp_marker_is_not_aid() -> None:
    assert payer_from_legacy("camp", False, "") == NOT_AID == "not_aid"


def test_outside_with_grantor_is_that_grantor() -> None:
    assert payer_from_legacy("outside", True, "community_fund_a") == "community_fund_a"


def test_incentive_funder_type_is_its_grantor() -> None:
    assert payer_from_legacy("incentive", True, "community_fund_b") == "community_fund_b"


def test_outside_without_grantor_stops() -> None:
    assert payer_from_legacy("outside", True, "") is None
    assert payer_from_legacy("incentive", True, "") is None


def test_unknown_is_undecided() -> None:
    assert payer_from_legacy("unknown", True, "") == UNDECIDED == ""
    assert payer_from_legacy("unknown", False, "community_fund_a") == ""


def test_outside_that_does_not_count_is_not_aid() -> None:
    assert payer_from_legacy("outside", False, "community_fund_a") == NOT_AID
    assert payer_from_legacy("incentive", False, "") == NOT_AID


def test_reserved_or_camp_side_grantor_stops() -> None:
    assert payer_from_legacy("outside", True, "not_aid") is None
    assert payer_from_legacy("outside", True, "own_aid") is None


def test_funder_type_with_no_rule_stops() -> None:
    assert payer_from_legacy("mystery", True, "community_fund_a") is None
