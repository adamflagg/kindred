"""The all-persons read walks every page, through the real SDK (which writes its own page over query_params')."""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

from bunking.sync.bunk_request_processor.data.repositories.person_repository import PersonRepository
from pocketbase import PocketBase


def test_the_all_persons_read_returns_each_person_once_across_pages() -> None:
    client = PocketBase("http://pocketbase.test")
    people = [
        {"id": f"p{i}", "cm_id": 1000001 + i, "first_name": f"Camper{i}", "last_name": "Sample", "year": 2026}
        for i in range(1200)
    ]

    def send(_path: str, req: dict[str, Any]) -> dict[str, Any]:
        page, size = req["params"]["page"], req["params"]["perPage"]
        return {
            "page": page,
            "perPage": size,
            "totalItems": len(people),
            "totalPages": -(-len(people) // size),
            "items": people[(page - 1) * size : page * size],
        }

    PersonRepository._from_factory = True
    try:
        repo = PersonRepository(client)
    finally:
        PersonRepository._from_factory = False
    with patch.object(client, "send", side_effect=send):
        found = repo.get_all_for_phonetic_matching(year=2026)

    assert [p.cm_id for p in found] == [p["cm_id"] for p in people]
