"""The PocketBase repository's read of the first charge of each camper's session (the SQL one's twin)."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from api.services.metrics_repository import MetricsRepository


@pytest.mark.asyncio
async def test_the_first_charge_of_each_camper_and_session() -> None:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = [
        SimpleNamespace(person_cm_id=1001, session_cm_id=101, post_date="2025-01-20 18:00:00.000Z"),
        SimpleNamespace(person_cm_id=1001, session_cm_id=101, post_date="2025-01-12 18:00:00.000Z"),
        SimpleNamespace(person_cm_id=1001, session_cm_id=102, post_date="2025-02-01 18:00:00.000Z"),
    ]

    assert await MetricsRepository(pb).fetch_first_charges(2025) == {
        (1001, 101): "2025-01-12 18:00:00.000Z",
        (1001, 102): "2025-02-01 18:00:00.000Z",
    }

    pb.collection.assert_called_once_with("financial_transactions")
    asked = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]["filter"]
    for part in ("year = 2025", "amount > 0", "person_cm_id > 0", "session_cm_id > 0", "post_date != ''"):
        assert part in asked
