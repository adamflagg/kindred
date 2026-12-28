"""Who is on a weekend's roster and where they sleep, read back from a real PocketBase (kindred#2773).

The unit tests give the roster service rows that are already filtered and joined. Here PocketBase does both: it picks
the enrolled registrations of this weekend, joins each to its person, and joins each placement to its cabins.
"""

from __future__ import annotations

import pytest

from tests.integration.pocketbase.conftest import ScratchPocketBase

pytestmark = pytest.mark.asyncio


async def test_a_family_weekend_lists_its_households_and_their_cabins(scratch_pocketbase: ScratchPocketBase) -> None:
    from tests.integration.pocketbase.weekend import family_weekend  # here, not above: see its docstring

    weekend = family_weekend(scratch_pocketbase)
    roster = await weekend.roster()

    assert (roster.session_cm_id, roster.session_type) == (weekend.cm_id, "family")
    assert [
        (p.family_name, [a.display_name for a in p.adults], [c.display_name for c in p.children], p.unit_name)
        for p in roster.parties
    ] == [
        ("The Birdsong Family", ["Quiana Birdsong"], ["Pilar Birdsong", "Tariq Birdsong"], "fern + aspen"),
        (
            "The Thornquist Family",
            ["Lucinda Thornquist", "Orson Thornquist", "n/a"],
            ["Clementine Thornquist", "Barnaby Thornquist"],
            "cedar",
        ),
        ("The Umber Family", ["Margaret Umber"], ["Desmond Umber"], ""),
    ]
    assert {p.grain for p in roster.parties} == {"household"}
    # Beds: the Birdsongs' baby needs none, and "n/a" is nobody.
    assert [p.party_size for p in roster.parties] == [2, 4, 2]
    counts = roster.counts
    assert (counts.parties_total, counts.parties_assigned, counts.parties_unassigned) == (3, 2, 1)


async def test_an_adult_weekend_lists_each_guest_and_their_cabin(scratch_pocketbase: ScratchPocketBase) -> None:
    from tests.integration.pocketbase.weekend import adult_weekend  # here, not above: see its docstring

    weekend = adult_weekend(scratch_pocketbase)
    roster = await weekend.roster()

    assert (roster.session_cm_id, roster.session_type) == (weekend.cm_id, "adult")
    # One line per person, so two guests of one household are two, in the cabin they share.
    assert [(p.display_name, p.party_size, p.unit_name) for p in roster.parties] == [
        ("Greta Nakagawa", 1, "fern"),
        ("Yolanda Wadsworth", 1, ""),
        ("Celeste Winterbourne", 1, "cedar"),
        ("Theodore Winterbourne", 1, "cedar"),
    ]
    assert {p.grain for p in roster.parties} == {"person"}
    counts = roster.counts
    assert (counts.parties_total, counts.parties_assigned, counts.parties_unassigned) == (4, 3, 1)
