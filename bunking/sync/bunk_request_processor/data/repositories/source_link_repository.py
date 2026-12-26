"""Source Link Repository for managing bunk_request_sources junction table.

Handles all database operations for linking bunk_requests to their contributing
original_bunk_requests. Enables:
- Cross-run deduplication (Field B matches existing Field A)
- Partial invalidation (when source changes, find affected requests)
- Merge/split tracking (multi-source requests)
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING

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

    def get_sources_for_request(self, bunk_request_id: str) -> list[str]:
        """Get all original_request IDs linked to a bunk_request.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request

        Returns:
            List of original_request IDs
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={"filter": f'bunk_request = "{pb_escape(bunk_request_id)}"', "perPage": 100}
            )
            return [str(item.original_request) for item in result.items]  # type: ignore[attr-defined]

        except Exception as e:
            logger.warning(f"Error getting sources for request {bunk_request_id}: {e}")
            return []

    def get_source_links_with_fields(self, bunk_request_id: str) -> list[dict[str, object]]:
        """Get all source links for a request with their source_field values.

        Used by split endpoint to match absorbed requests by source_field when
        source links have been transferred to the kept request during merge.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request

        Returns:
            List of dicts with original_request_id, source_field, is_primary
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={"filter": f'bunk_request = "{pb_escape(bunk_request_id)}"', "perPage": 100}
            )
            return [
                {
                    "original_request_id": str(item.original_request),  # type: ignore[attr-defined]
                    "source_field": getattr(item, "source_field", None),
                    "is_primary": getattr(item, "is_primary", False),
                }
                for item in result.items
            ]
        except Exception as e:
            logger.warning(f"Error getting source links with fields for {bunk_request_id}: {e}")
            return []

    def get_requests_for_source(self, original_request_id: str) -> list[str]:
        """Get all bunk_request IDs linked to an original_request.

        This is crucial for partial invalidation - when an original_bunk_request
        changes, we need to find all bunk_requests that depend on it.

        Args:
            original_request_id: PocketBase ID of the original_bunk_request

        Returns:
            List of bunk_request IDs
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={"filter": f'original_request = "{pb_escape(original_request_id)}"', "perPage": 100}
            )
            return [str(item.bunk_request) for item in result.items]  # type: ignore[attr-defined]

        except Exception as e:
            logger.warning(f"Error getting requests for source {original_request_id}: {e}")
            return []

    def remove_source_link(
        self,
        bunk_request_id: str,
        original_request_id: str,
    ) -> bool:
        """Remove a specific source link.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request
            original_request_id: PocketBase ID of the original_bunk_request

        Returns:
            True if deleted, False if not found or error
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={
                    "filter": f'bunk_request = "{pb_escape(bunk_request_id)}" && original_request = "{pb_escape(original_request_id)}"',
                    "perPage": 1,
                }
            )

            if not result.items:
                return False

            self.pb.collection(COLLECTION_NAME).delete(result.items[0].id)
            return True

        except Exception as e:
            logger.warning(f"Error removing source link: {e}")
            return False

    def remove_all_links_for_request(self, bunk_request_id: str) -> int:
        """Remove all source links for a bunk_request.

        Used when deleting a bunk_request - must clean up junction table.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request

        Returns:
            Number of links deleted
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={"filter": f'bunk_request = "{pb_escape(bunk_request_id)}"', "perPage": 100}
            )

            deleted = 0
            for item in result.items:
                try:
                    self.pb.collection(COLLECTION_NAME).delete(item.id)
                    deleted += 1
                except Exception as e:
                    logger.warning(f"Error deleting link {item.id}: {e}")

            return deleted

        except Exception as e:
            logger.warning(f"Error removing all links for request {bunk_request_id}: {e}")
            return 0

    def get_primary_source(self, bunk_request_id: str) -> str | None:
        """Get the primary source for a bunk_request.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request

        Returns:
            Original_request ID of the primary source, or None if not found
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={
                    "filter": f'bunk_request = "{pb_escape(bunk_request_id)}" && is_primary = true',
                    "perPage": 1,
                }
            )

            if result.items:
                return str(result.items[0].original_request)  # type: ignore[attr-defined]

        except Exception as e:
            logger.warning(f"Error getting primary source for {bunk_request_id}: {e}")

        return None

    def transfer_primary_status(
        self,
        bunk_request_id: str,
        new_primary_original_id: str,
    ) -> bool:
        """Transfer primary status from one source to another.

        Used when merging requests - the new source becomes primary.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request
            new_primary_original_id: Original_request ID to make primary

        Returns:
            True if transfer succeeded, False otherwise
        """
        try:
            # Find and update the old primary (set is_primary=false)
            old_primary_result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={
                    "filter": f'bunk_request = "{pb_escape(bunk_request_id)}" && is_primary = true',
                    "perPage": 1,
                }
            )

            if old_primary_result.items:
                self.pb.collection(COLLECTION_NAME).update(old_primary_result.items[0].id, {"is_primary": False})

            # Find and update the new primary (set is_primary=true)
            new_primary_result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={
                    "filter": f'bunk_request = "{pb_escape(bunk_request_id)}" && original_request = "{pb_escape(new_primary_original_id)}"',
                    "perPage": 1,
                }
            )

            if new_primary_result.items:
                self.pb.collection(COLLECTION_NAME).update(new_primary_result.items[0].id, {"is_primary": True})
                return True

            logger.warning(f"New primary source {new_primary_original_id} not found for {bunk_request_id}")
            return False

        except Exception as e:
            logger.warning(f"Error transferring primary status: {e}")
            return False

    def get_source_field_for_link(
        self,
        bunk_request_id: str,
        original_request_id: str,
    ) -> str | None:
        """Get the source_field for a specific source link.

        Args:
            bunk_request_id: PocketBase ID of the bunk_request
            original_request_id: PocketBase ID of the original_bunk_request

        Returns:
            The source_field value, or None if not found
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={
                    "filter": f'bunk_request = "{pb_escape(bunk_request_id)}" && original_request = "{pb_escape(original_request_id)}"',
                    "perPage": 1,
                }
            )

            if result.items:
                return getattr(result.items[0], "source_field", None)

        except Exception as e:
            logger.warning(f"Error getting source_field for link: {e}")

        return None

    def count_sources_for_request(self, bunk_request_id: str) -> int:
        """Count how many sources are linked to a request.

        Useful for determining if a request is merged (count > 1).

        Args:
            bunk_request_id: PocketBase ID of the bunk_request

        Returns:
            Number of linked sources
        """
        try:
            result = self.pb.collection(COLLECTION_NAME).get_list(
                query_params={"filter": f'bunk_request = "{pb_escape(bunk_request_id)}"', "perPage": 1}
            )
            return result.total_items

        except Exception as e:
            logger.warning(f"Error counting sources for {bunk_request_id}: {e}")
            return 0

    def is_single_source(self, bunk_request_id: str) -> bool:
        """Check if a request has only one source (should be deleted on change).

        Args:
            bunk_request_id: PocketBase ID of the bunk_request

        Returns:
            True if request has exactly one source
        """
        return self.count_sources_for_request(bunk_request_id) == 1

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

    def add_source_links_batch(
        self,
        links: list[dict[str, str | bool]],
    ) -> int:
        """Add multiple source links in batch.

        Optimization for initial sync - avoid N individual API calls.
        Note: Each link still requires an API call, but this method provides
        consistent error handling and counting.

        Args:
            links: List of dicts with keys: bunk_request_id, original_request_id, is_primary

        Returns:
            Number of links successfully created
        """
        created = 0
        for link in links:
            if self.add_source_link(
                bunk_request_id=str(link["bunk_request_id"]),
                original_request_id=str(link["original_request_id"]),
                is_primary=bool(link.get("is_primary", False)),
                source_field=str(link.get("source_field")) if link.get("source_field") else None,
            ):
                created += 1
        return created

    def get_sources_for_requests_batch(
        self,
        bunk_request_ids: list[str],
    ) -> dict[str, list[str]]:
        """Get sources for multiple requests at once.

        Optimization for partial invalidation checks.

        Args:
            bunk_request_ids: List of bunk_request IDs to look up

        Returns:
            Dict mapping bunk_request_id to list of original_request_ids
        """
        if not bunk_request_ids:
            return {}

        try:
            # Build OR filter for all request IDs
            id_conditions = [f'bunk_request = "{pb_escape(rid)}"' for rid in bunk_request_ids]
            filter_str = "(" + " || ".join(id_conditions) + ")"

            result = self.pb.collection(COLLECTION_NAME).get_list(query_params={"filter": filter_str, "perPage": 500})

            # Group by bunk_request
            sources_map: dict[str, list[str]] = defaultdict(list)
            for item in result.items:
                bunk_req_id = str(item.bunk_request)  # type: ignore[attr-defined]
                orig_req_id = str(item.original_request)  # type: ignore[attr-defined]
                sources_map[bunk_req_id].append(orig_req_id)

            return dict(sources_map)

        except Exception as e:
            logger.warning(f"Error getting sources batch: {e}")
            return {}
