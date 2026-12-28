"""The PocketBase repository's read of when each family filled in the registration form."""

from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.services.metrics_repository import MetricsRepository


def _repo(defs: list[Any], values: list[Any]) -> tuple[MetricsRepository, dict[str, MagicMock]]:
    tables = {"custom_field_defs": MagicMock(), "person_custom_values": MagicMock()}
    tables["custom_field_defs"].get_full_list.return_value = defs
    tables["person_custom_values"].get_full_list.return_value = values
    pb = MagicMock()
    pb.collection.side_effect = tables.__getitem__
    return MetricsRepository(pb), tables


def _value(pid: int | None, stamp: str) -> Any:
    expand = {"person": SimpleNamespace(cm_id=pid)} if pid else {}
    return SimpleNamespace(last_updated=stamp, expand=expand)


@pytest.mark.asyncio
async def test_times_by_camper_from_the_registration_form_fields_only() -> None:
    repo, tables = _repo(
        [SimpleNamespace(id="fd_aid"), SimpleNamespace(id="fd_gift")],
        [_value(1001, "2025-11-12T18:05:00+00:00"), _value(1001, "2025-11-12T18:06:00+00:00"), _value(None, "x")],
    )

    times = await repo.fetch_application_times(2026)

    assert times == {1001: ["2025-11-12T18:05:00+00:00", "2025-11-12T18:06:00+00:00"]}
    questions = tables["custom_field_defs"].get_full_list.call_args.kwargs["query_params"]["filter"]
    named = 'name = "CA-Donation amount" || name = "CA-FinancialAssistanceInterest"'
    assert questions.startswith(f"cm_id = 78044 || cm_id = 28905 || (({named}) && cm_id != ")
    query = tables["person_custom_values"].get_full_list.call_args.kwargs["query_params"]
    assert "year = 2026" in query["filter"]
    assert 'field_definition = "fd_aid"' in query["filter"]
    assert 'field_definition = "fd_gift"' in query["filter"]
    # One field is about financial aid: ask for the time, never the answer
    assert "value" not in query["fields"].split(",")


@pytest.mark.asyncio
async def test_no_such_fields_reads_no_answers_at_all() -> None:
    """With no field to filter by, the query would match every custom value on file."""
    repo, tables = _repo([], [_value(1001, "2025-11-12T18:05:00+00:00")])

    assert await repo.fetch_application_times(2026) == {}
    tables["person_custom_values"].get_full_list.assert_not_called()
