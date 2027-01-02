"""Source Link Repository for managing bunk_request_sources junction table.

Handles all database operations for linking bunk_requests to their contributing
original_bunk_requests, so a merge or a split of requests can be tracked.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from api.utils.pb_filters import pb_escape
from bunking.logging_config import get_logger
from bunking.pocketbase_batch import BatchRequest

if TYPE_CHECKING:
    from pocketbase import PocketBase

    from ..pocketbase_wrapper import PocketBaseWrapper

logger = get_logger(__name__)

COLLECTION_NAME = "bunk_request_sources"
_PAGE_SIZE = 500


@dataclass(frozen=True)
class SourceLink:
    """One row: which original request (what a family or staff wrote) stands behind a bunk_request."""

    id: str
    original_request_id: str
    # Which question it answers. Empty if the row does not say.
    source_field: str = ""
    # The request's own original, and not one that a merge brought in.
    is_primary: bool = False


class SourceLinkRepository:
    """Repository for bunk_request_sources junction table access."""

    def __init__(self, pb_client: PocketBase | PocketBaseWrapper) -> None:
        """Initialize repository with PocketBase client.

        Args:
            pb_client: PocketBase client instance
        """
        self.pb = pb_client

    def add_source_link(
        self,
        bunk_request_id: str,
        original_request_id: str,
        is_primary: bool,
        source_field: str | None = None,
        parse_notes: str | None = None,
    ) -> bool:
        """Create a new junction record linking a bunk_request to an original_request.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request
            original_request_id: PocketBase ID of the original_bunk_request
            is_primary: Whether this source "owns" the request
            source_field: Optional source field name for quick access
            parse_notes: Optional AI parse notes from the original bunk_request

        Returns:
            True if created successfully, False on error (including duplicate)
        """
        try:
            data = {
                "bunk_request": bunk_request_id,
                "original_request": original_request_id,
                "is_primary": is_primary,
            }
            if source_field:
                data["source_field"] = source_field
            if parse_notes:
                data["parse_notes"] = parse_notes

            self.pb.collection(COLLECTION_NAME).create(data)
            return True

        except Exception as e:
            # Unique constraint violation is expected for duplicates
            logger.debug(f"Could not add source link {bunk_request_id} -> {original_request_id}: {e}")
            return False

    def get_links(self, bunk_request_id: str) -> list[SourceLink]:
        """Every source link of a request. Raises if they cannot be read: a merge must not go on without them."""
        rows = self.pb.collection(COLLECTION_NAME).get_full_list(
            batch=_PAGE_SIZE, query_params={"filter": f'bunk_request = "{pb_escape(bunk_request_id)}"'}
        )
        return [
            SourceLink(
                id=row.id,
                original_request_id=str(row.original_request),  # type: ignore[attr-defined]
                source_field=getattr(row, "source_field", "") or "",
                is_primary=bool(getattr(row, "is_primary", False)),
            )
            for row in rows
        ]

    def find_original(self, requester_cm_id: int, year: int, field: str) -> str | None:
        """The id of what the family or staff wrote in a field about a camper. None when there is nothing."""
        found = self.pb.collection("original_bunk_requests").get_full_list(
            query_params={
                "filter": f"requester.cm_id = {int(requester_cm_id)} && year = {int(year)}"
                f' && field = "{pb_escape(field)}"'
            }
        )
        return str(found[0].id) if found else None

    def answers_of(self, requester_cm_id: int, year: int) -> dict[str, str]:
        """What the family and staff wrote about a camper, by question. Raises when it cannot be read."""
        rows: list[Any] = self.pb.collection("original_bunk_requests").get_full_list(
            query_params={"filter": f"requester.cm_id = {int(requester_cm_id)} && year = {int(year)}"}
        )
        return {row.field: row.content or "" for row in rows}

    def mark_own(self, bunk_request_id: str, source_field: str) -> bool:
        """Make a request's link to its own answer the primary one. Returns whether it has that link."""
        own = next((link for link in self.get_links(bunk_request_id) if link.source_field == source_field), None)
        if own and not own.is_primary:
            self.pb.collection(COLLECTION_NAME).update(own.id, {"is_primary": True})
        return own is not None

    def move_links(self, from_request_id: str, to_request_id: str) -> bool:
        """Move a request's links to the one it is hidden behind, as non-primary. Returns whether it had any."""
        links = self.get_links(from_request_id)
        there = {link.original_request_id for link in self.get_links(to_request_id)} if links else set()
        for link in links:
            if link.original_request_id in there:
                self.pb.collection(COLLECTION_NAME).delete(link.id)
            else:
                self.pb.collection(COLLECTION_NAME).update(
                    link.id, {"bunk_request": to_request_id, "is_primary": False}
                )
        return bool(links)

    @staticmethod
    def new_link_write(
        bunk_request_id: str,
        original_request_id: str,
        *,
        is_primary: bool,
        source_field: str,
        parse_notes: str | None = None,
    ) -> BatchRequest:
        """Link a request to what the family or staff wrote. Builds the write; the caller sends it."""
        body: dict[str, str | bool] = {
            "bunk_request": bunk_request_id,
            "original_request": original_request_id,
            "is_primary": is_primary,
            "source_field": source_field,
        }
        if parse_notes:
            body["parse_notes"] = parse_notes
        return BatchRequest.create(COLLECTION_NAME, body)

    @staticmethod
    def move_link_writes(links: list[SourceLink], to_request_id: str, already_linked: set[str]) -> list[BatchRequest]:
        """Move a merged-away request's links to the kept one, as non-primary. Builds the writes; the caller sends them.

        A request and an original are linked at most once, so a link the kept request already has is deleted instead.
        ``already_linked`` holds the kept request's originals, and gains the ones moved here.
        """
        writes: list[BatchRequest] = []
        for link in links:
            if link.original_request_id in already_linked:
                writes.append(BatchRequest.delete(COLLECTION_NAME, link.id))
                continue
            already_linked.add(link.original_request_id)
            writes.append(
                BatchRequest.update(COLLECTION_NAME, link.id, {"bunk_request": to_request_id, "is_primary": False})
            )
        return writes
