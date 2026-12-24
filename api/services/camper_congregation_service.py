"""The synagogue answer as the family typed it.

`persons.normalized_congregation` keeps one tidied name, so an answer that names
three synagogues shows only the first. The Normalize Geo sync stores the answer
it started from beside each name, one row per session with the same text.
"""

import asyncio

from api.constants.collections import NORMALIZED_MAPPINGS
from pocketbase import PocketBase


async def typed_congregation(pb: PocketBase, person_cm_id: int, year: int) -> str | None:
    rows = await asyncio.to_thread(
        pb.collection(NORMALIZED_MAPPINGS).get_full_list,
        query_params={"filter": f'person.cm_id = {person_cm_id} && year = {year} && category = "congregation"'},
    )
    answers = (getattr(row, "original_value", "") for row in rows)
    return next((answer for answer in answers if answer), None)
