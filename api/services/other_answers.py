"""What a synagogue row reads as for someone without the Geo Data permission (owner ruling 219).

Some families wrote a sentence about themselves where a synagogue's name belongs. Without `metrics.geo` those answers
are one last row, "Other answers", with the count and without the words. An answer staff settled as a name on
Geographic Data is shown as it is.

The metrics cache is shared by everybody, so it holds the full answer and each reader's is made after it.

`pocketbase/geonames/family_answers.go` does the same for the `persons` rows the browser reads itself. Such a row is
one camper, so it says "Other answer".
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterable
from typing import TYPE_CHECKING, Any

from api.constants.collections import GEO_OVERRIDES
from api.constants.geo import GeoCategory
from api.schemas.geo import PlaceCoords
from api.schemas.metrics import (
    RegistrationMetricsResponse,
    RetentionBySynagogue,
    RetentionMetricsResponse,
    RetentionTrendsResponse,
    SynagogueBreakdown,
    SynagogueEnrollment,
)
from api.services.breakdown_calculator import calculate_percentage, safe_rate
from api.services.geo_saved_names import saves_for
from bunking.auth_middleware import AuthUser
from bunking.geo_normalizer.family_answers import OTHER_ANSWERS, is_about_family
from bunking.rbac.permissions import Permission

if TYPE_CHECKING:
    from pocketbase import PocketBase

type ShownAs = Callable[[str], str]
"""What a stored synagogue reads as: its own name, or `OTHER_ANSWERS`."""


def reads_every_answer(user: AuthUser) -> bool:
    return user.is_admin or Permission.METRICS_GEO in user.permissions


def settled_names(season: int, rows: Iterable[Any]) -> set[str]:
    """The synagogues staff made a name on Geographic Data, by the newest save about each. `rows` are oldest first.

    A spot typed by staff does too; one Auto-fill looked up chooses nothing.
    """
    settled: set[str] = set()
    for row in saves_for(season, rows):
        if row.category != GeoCategory.CONGREGATION or row.nominatim_status:
            continue
        name = row.canonical_name
        match row.override_type:
            case "merge":
                settled.discard(name)
                settled.add(row.merged_into)
            case "rejected":
                settled.discard(name)
            case _:
                settled.discard(row.raw_value)
                settled.add(name)
    return settled


async def synagogues_shown(pb: PocketBase, seasons: Iterable[int]) -> dict[int, ShownAs]:
    """For each season, what someone without the permission reads for a stored synagogue."""
    wanted = set(seasons)
    rows: list[Any] = await asyncio.to_thread(
        pb.collection(GEO_OVERRIDES).get_full_list,
        query_params={
            "filter": f'category = "congregation" && year <= {int(max(wanted) + 1)}',
            "sort": "updated",
        },
    )

    def shown_in(season: int) -> ShownAs:
        settled = settled_names(season, rows)
        return lambda name: OTHER_ANSWERS if is_about_family(name) and name not in settled else name

    return {season: shown_in(season) for season in wanted}


def _split[Row: (SynagogueBreakdown, RetentionBySynagogue, SynagogueEnrollment)](
    rows: list[Row], shown: ShownAs
) -> tuple[list[Row], list[Row]]:
    """The rows that keep their name, and the ones "Other answers" stands for."""
    named = [row for row in rows if shown(row.synagogue) != OTHER_ANSWERS]
    return named, [row for row in rows if shown(row.synagogue) == OTHER_ANSWERS]


def _any_about_family(rows: Iterable[SynagogueBreakdown | RetentionBySynagogue | SynagogueEnrollment]) -> bool:
    return any(is_about_family(row.synagogue) for row in rows)


async def registration_for(
    user: AuthUser, pb: PocketBase, page: RegistrationMetricsResponse
) -> RegistrationMetricsResponse:
    if reads_every_answer(user) or not _any_about_family(page.by_synagogue):
        return page
    named, other = _split(page.by_synagogue, (await synagogues_shown(pb, [page.year]))[page.year])
    if other:
        count = sum(row.count for row in other)
        percentage = calculate_percentage(count, page.total_enrolled)
        named.append(SynagogueBreakdown(synagogue=OTHER_ANSWERS, count=count, percentage=percentage))
    return page.model_copy(update={"by_synagogue": named})


async def retention_for(user: AuthUser, pb: PocketBase, page: RetentionMetricsResponse) -> RetentionMetricsResponse:
    if reads_every_answer(user) or not _any_about_family(page.by_synagogue):
        return page
    named, other = _split(page.by_synagogue, (await synagogues_shown(pb, [page.base_year]))[page.base_year])
    if other:
        base, returned = sum(row.base_count for row in other), sum(row.returned_count for row in other)
        named.append(
            RetentionBySynagogue(
                synagogue=OTHER_ANSWERS,
                base_count=base,
                returned_count=returned,
                retention_rate=safe_rate(returned, base),
            )
        )
    return page.model_copy(update={"by_synagogue": named})


async def trends_for(user: AuthUser, pb: PocketBase, page: RetentionTrendsResponse) -> RetentionTrendsResponse:
    seasons = page.enrollment_by_year
    if reads_every_answer(user) or not any(_any_about_family(season.by_synagogue) for season in seasons):
        return page
    shown = await synagogues_shown(pb, [season.year for season in seasons])
    out = []
    for season in seasons:
        named, other = _split(season.by_synagogue, shown[season.year])
        if other:
            named.append(SynagogueEnrollment(synagogue=OTHER_ANSWERS, count=sum(row.count for row in other)))
        out.append(season.model_copy(update={"by_synagogue": named}))
    return page.model_copy(update={"enrollment_by_year": out})


async def places_for(user: AuthUser, pb: PocketBase, year: int, found: list[PlaceCoords]) -> list[PlaceCoords]:
    """The map's spots. Auto-fill can find one for a sentence, whose name then isn't sent."""

    def is_synagogue(place: PlaceCoords) -> bool:
        return place.category == GeoCategory.CONGREGATION

    if reads_every_answer(user) or not any(is_synagogue(p) and is_about_family(p.name) for p in found):
        return found
    shown = (await synagogues_shown(pb, [year]))[year]
    return [p for p in found if not is_synagogue(p) or shown(p.name) == p.name]
