"""Tests for fetch_lock_groups function in data_fetcher."""

from unittest.mock import AsyncMock, Mock, patch

import pytest
from fastapi import HTTPException
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.services.data_fetcher import fetch_lock_groups


def _mock_locked_group(group_id: str, scenario: str, session: str, year: int) -> Mock:
    """Create a mock locked_groups record."""
    group = Mock()
    group.id = group_id
    group.scenario = scenario
    group.session = session
    group.year = year
    return group


def _mock_locked_group_member(group_id: str, attendee_person_id: int, member_id: str = "mem_x") -> Mock:
    """Create a mock locked_group_members record with expanded attendee."""
    member = Mock()
    member.id = member_id
    member.group = group_id
    member.expand = {"attendee": Mock(person_id=attendee_person_id)}
    return member


def _mock_locked_group_member_orphaned(group_id: str, member_id: str = "mem_orphan") -> Mock:
    """Create a mock locked_group_members record with missing attendee expand."""
    member = Mock()
    member.id = member_id
    member.group = group_id
    member.expand = {}
    return member


@pytest.fixture
def _patch_asyncio_to_thread():
    """Patch asyncio.to_thread to run synchronously (project convention)."""
    with patch(
        "api.services.data_fetcher.asyncio.to_thread",
        new_callable=AsyncMock,
        side_effect=lambda f, *args, **kwargs: f(*args, **kwargs),
    ):
        yield


@pytest.fixture
def _patch_build_session_context():
    """Patch build_session_context to return a mock with session_pb_id_filter."""
    with patch(
        "api.services.data_fetcher.build_session_context",
        new_callable=AsyncMock,
        return_value=Mock(session_pb_id_filter='session = "sess_pb_id"'),
    ) as mock_ctx:
        yield mock_ctx


@pytest.mark.usefixtures("_patch_asyncio_to_thread", "_patch_build_session_context")
class TestFetchLockGroups:
    """Test the fetch_lock_groups function."""

    @pytest.mark.asyncio
    async def test_returns_empty_dict_when_no_groups(self):
        """Should return empty dict when no locked groups exist for scenario."""
        mock_pb = Mock()
        mock_pb.collection.return_value.get_full_list.return_value = []

        result = await fetch_lock_groups(
            scenario="scenario_123",
            session_cm_id=100,
            year=2026,
            pb_client=mock_pb,
        )

        assert result == {}

    @pytest.mark.asyncio
    async def test_returns_group_with_person_cm_ids(self):
        """Should return mapping of group ID to person CM IDs."""
        groups = [_mock_locked_group("grp_1", "scenario_123", "sess_pb_id", 2026)]
        members = [
            _mock_locked_group_member("grp_1", 1001),
            _mock_locked_group_member("grp_1", 1002),
            _mock_locked_group_member("grp_1", 1003),
        ]

        mock_pb = Mock()

        def collection_side_effect(name):
            col = Mock()
            if name == "locked_groups":
                col.get_full_list.return_value = groups
            elif name == "locked_group_members":
                col.get_full_list.return_value = members
            else:
                col.get_full_list.return_value = []
            return col

        mock_pb.collection.side_effect = collection_side_effect

        result = await fetch_lock_groups(
            scenario="scenario_123",
            session_cm_id=100,
            year=2026,
            pb_client=mock_pb,
        )

        assert result == {"grp_1": [1001, 1002, 1003]}

    @pytest.mark.asyncio
    async def test_returns_multiple_groups(self):
        """Should handle multiple lock groups correctly."""
        groups = [
            _mock_locked_group("grp_1", "scenario_123", "sess_pb_id", 2026),
            _mock_locked_group("grp_2", "scenario_123", "sess_pb_id", 2026),
        ]
        members = [
            _mock_locked_group_member("grp_1", 1001),
            _mock_locked_group_member("grp_1", 1002),
            _mock_locked_group_member("grp_2", 1003),
            _mock_locked_group_member("grp_2", 1004),
            _mock_locked_group_member("grp_2", 1005),
        ]

        mock_pb = Mock()

        def collection_side_effect(name):
            col = Mock()
            if name == "locked_groups":
                col.get_full_list.return_value = groups
            elif name == "locked_group_members":
                col.get_full_list.return_value = members
            else:
                col.get_full_list.return_value = []
            return col

        mock_pb.collection.side_effect = collection_side_effect

        result = await fetch_lock_groups(
            scenario="scenario_123",
            session_cm_id=100,
            year=2026,
            pb_client=mock_pb,
        )

        assert "grp_1" in result
        assert "grp_2" in result
        assert result["grp_1"] == [1001, 1002]
        assert result["grp_2"] == [1003, 1004, 1005]

    @pytest.mark.asyncio
    async def test_skips_orphaned_members(self):
        """Should skip members where attendee expand is missing (orphaned records)."""
        groups = [_mock_locked_group("grp_1", "scenario_123", "sess_pb_id", 2026)]
        members = [
            _mock_locked_group_member("grp_1", 1001),
            _mock_locked_group_member_orphaned("grp_1"),  # orphaned
            _mock_locked_group_member("grp_1", 1003),
        ]

        mock_pb = Mock()

        def collection_side_effect(name):
            col = Mock()
            if name == "locked_groups":
                col.get_full_list.return_value = groups
            elif name == "locked_group_members":
                col.get_full_list.return_value = members
            else:
                col.get_full_list.return_value = []
            return col

        mock_pb.collection.side_effect = collection_side_effect

        result = await fetch_lock_groups(
            scenario="scenario_123",
            session_cm_id=100,
            year=2026,
            pb_client=mock_pb,
        )

        # Only non-orphaned members included
        assert result == {"grp_1": [1001, 1003]}

    @pytest.mark.asyncio
    async def test_reads_only_members_who_are_enrolled(self):
        """A member row outlives its camper's enrolment here. The camper may still be in the solve through another
        session on the same board (they moved to its all-gender cabins), so the read itself must leave the row out.
        """
        mock_pb = Mock()
        groups, members = Mock(), Mock()
        groups.get_full_list.return_value = [
            _mock_locked_group("grp_1", "scenario_123", "sess_pb_id", 2026),
            _mock_locked_group("grp_2", "scenario_123", "sess_pb_id", 2026),
        ]
        members.get_full_list.return_value = []
        mock_pb.collection.side_effect = {"locked_groups": groups, "locked_group_members": members}.__getitem__

        await fetch_lock_groups(scenario="scenario_123", session_cm_id=100, year=2026, pb_client=mock_pb)

        assert members.get_full_list.call_args.kwargs["query_params"]["filter"] == (
            '(group = "grp_1" || group = "grp_2") && attendee.status_id = 2 && attendee.retired_at = \'\''
        )

    @pytest.mark.asyncio
    @pytest.mark.parametrize("fails", ["locked_groups", "locked_group_members"])
    async def test_a_failed_read_is_not_answered_with_no_groups(self, fails: str) -> None:
        """ "No groups" lets the solver split every friend group, so only a read that worked may say it."""
        groups, members = Mock(), Mock()
        groups.get_full_list.return_value = [_mock_locked_group("grp_1", "scenario_123", "sess_pb_id", 2026)]
        collections = {"locked_groups": groups, "locked_group_members": members}
        collections[fails].get_full_list.side_effect = ClientResponseError("Response error", status=500)
        mock_pb = Mock()
        mock_pb.collection.side_effect = collections.__getitem__

        with pytest.raises(HTTPException) as raised:
            await fetch_lock_groups(scenario="scenario_123", session_cm_id=100, year=2026, pb_client=mock_pb)

        assert raised.value.status_code == 502
        assert raised.value.detail == "Could not read this scenario's friend groups. Try again."

    @pytest.mark.asyncio
    async def test_many_groups_are_read_in_filters_pocketbase_accepts(self) -> None:
        """PocketBase refuses a filter over 3,500 characters or 200 terms, and every run would then fail for good."""
        ids = [f"grp{i:012d}" for i in range(250)]
        groups, members = Mock(), Mock()
        groups.get_full_list.return_value = [_mock_locked_group(i, "scenario_123", "sess_pb_id", 2026) for i in ids]

        def read_members(query_params: dict[str, str]) -> list[Mock]:
            asked = query_params["filter"]
            assert len(asked) <= 3500
            assert asked.count("&&") + asked.count("||") < 200
            return [_mock_locked_group_member(i, 1000 + ids.index(i)) for i in ids if i in asked]

        members.get_full_list.side_effect = read_members
        mock_pb = Mock()
        mock_pb.collection.side_effect = {"locked_groups": groups, "locked_group_members": members}.__getitem__

        result = await fetch_lock_groups(scenario="scenario_123", session_cm_id=100, year=2026, pb_client=mock_pb)

        assert result == {i: [1000 + n] for n, i in enumerate(ids)}

    @pytest.mark.asyncio
    async def test_both_reads_page_in_a_fixed_order(self) -> None:
        """Without an order a row can be skipped between two pages, and its camper leaves the group unnoticed."""
        groups, members = Mock(), Mock()
        groups.get_full_list.return_value = [_mock_locked_group("grp_1", "scenario_123", "sess_pb_id", 2026)]
        members.get_full_list.return_value = []
        mock_pb = Mock()
        mock_pb.collection.side_effect = {"locked_groups": groups, "locked_group_members": members}.__getitem__

        await fetch_lock_groups(scenario="scenario_123", session_cm_id=100, year=2026, pb_client=mock_pb)

        for read in (groups, members):
            assert read.get_full_list.call_args.kwargs["query_params"]["sort"] == "id"
