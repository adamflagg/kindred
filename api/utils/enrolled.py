"""Who is a camper in a session, for reads that start from cabin assignments.

CampMinder's `bunk_assignments` hold everyone who sleeps in a cabin, counselors included, and a counselor's grade is
stored as 0. A read that means campers asks here instead of guessing from the grade: 0 is also kindergarten.
"""

from __future__ import annotations

from typing import Any

from api.constants.collections import ATTENDEES
from api.constants.filters import ACTIVE_ENROLLED_FILTER
from api.constants.paging import PB_PAGE_SIZE
from api.utils.cancelled import RUNNING_SIGN_UPS_FILTER
from api.utils.retired import LIVE_FILTER


def enrolled_person_cm_ids(pb_client: Any, session_relation_filter: str, year: int) -> set[int]:
    """The CampMinder ids enrolled in any of these sessions this year (`session_relation_filter` as attendees read it)."""
    rows = pb_client.collection(ATTENDEES).get_full_list(
        batch=PB_PAGE_SIZE,
        query_params={
            "filter": f"({session_relation_filter}) && year = {year} && {ACTIVE_ENROLLED_FILTER} && {LIVE_FILTER}"
            f" && {RUNNING_SIGN_UPS_FILTER}",
            "fields": "id,person_id",
            "sort": "id",
        },
    )
    return {int(person_id) for row in rows if (person_id := getattr(row, "person_id", None))}
