"""The PocketBase repository's read of the forms that were cleared without the sync ever seeing them sent in."""

from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.services.metrics_repository import MetricsRepository


def _step(pid: int, old: str, new: str, session: int | None = 101) -> Any:
    expand = {"session": SimpleNamespace(cm_id=session)} if session else {}
    return SimpleNamespace(person_id=pid, old_status=old, new_status=new, expand=expand)


def _repo(rows: list[Any]) -> tuple[MetricsRepository, MagicMock]:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = rows
    return MetricsRepository(pb), pb


@pytest.mark.asyncio
async def test_a_form_with_any_other_status_on_record_was_sent_in() -> None:
    repo, pb = _repo(
        [
            _step(1001, "incomplete", "none"),
            _step(1001, "incomplete", "applied", session=102),
            _step(1001, "applied", "none", session=102),
            _step(1002, "incomplete", "none"),
            _step(1002, "none", "applied"),  # cleared, then sent in after all
            _step(1002, "applied", "none"),
            _step(1003, "applied", "incomplete"),  # sent in, then opened again
            _step(1003, "incomplete", "none"),
            _step(1004, "applied", "none"),
            _step(1005, "incomplete", "none", session=None),
        ]
    )

    assert await repo.fetch_cleared_forms(2026) == {(1001, 101)}
    pb.collection.assert_called_once_with("attendee_status_history")
    query = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]
    assert "year = 2026" in query["filter"]


@pytest.mark.asyncio
async def test_a_read_that_fails_is_not_read_as_nobody() -> None:
    """Without it a form nobody sent in counts as an applicant: a wrong figure that looks right."""
    repo, pb = _repo([])
    pb.collection.return_value.get_full_list.side_effect = RuntimeError("PocketBase is down")
    with pytest.raises(RuntimeError):
        await repo.fetch_cleared_forms(2026)
