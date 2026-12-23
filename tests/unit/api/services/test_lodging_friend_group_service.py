"""Weekend friend groups: a staff-authored set of HOUSEHOLDS.

kindred#1913 half 1. The object is deliberately NOT derived from anything --
no free-text parsing, no name resolution, no solver. Staff select households
and say what they mean, and `source` is the seam a later proposer would write
through without a schema change.

Two invariants this file exists to pin:

* There is NO `intent` field, anywhere in this vocabulary. kindred#1913's
  owner ruling: a friend group is "lock these households together," full
  stop -- `with` vs. `near` is a property of whatever later CONSUMES a group
  (a future solver tool), not of the group itself. `TestIntentIsGone` pins
  the absence directly, on the request models and the response row, so a
  future agent cannot silently reintroduce the column.
* A group is at HOUSEHOLD grain and needs at least two of them TO BE CREATED.
  One household is not a friend group, it is a household. The floor is a
  CREATE-time rule only, exactly as summer's is: `LockGroupActionBar` gates
  its Create button on `pendingCampers.length >= 2`, while
  `LockGroupPanel`'s `removeMemberMutation` deletes a member unconditionally
  and `getGroupValidationIssues` returns nothing at all for a group under
  two. A PATCH here may therefore take a group down to one household or to
  none -- owner ruling, 2026-08-09, "same behavior" as summer.

Fictional CampMinder ids throughout (tests/CLAUDE.md): nothing here is a real
household.
"""

import copy
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from api.schemas.lodging_friend_groups import (
    FriendGroup,
    FriendGroupCreateRequest,
    FriendGroupUpdateRequest,
)
from api.services.lodging_friend_group_service import (
    FriendGroupNotFoundError,
    LodgingFriendGroupService,
)
from api.services.lodging_roster_service import SessionNotFoundError
from bunking.pb_ids import is_pb_record_id
from tests.unit.api.services.lodging_batch_fake import GROUPS, MEMBERS, FakeBatchPocketBase

YEAR = 2026
SESSION_CM_ID = 1000001
# Fictional household CampMinder ids -- the Johnson, Garcia and Chen households
# of tests/CLAUDE.md's set, never a real family.
JOHNSON = 2000001
GARCIA = 2000002
CHEN = 2000003


def _sessions_repo(session: Any = SimpleNamespace(id="sess_1")) -> MagicMock:
    repo = MagicMock()
    repo.fetch_session = AsyncMock(return_value=session)
    return repo


def _groups_repo(**overrides: Any) -> MagicMock:
    repo = MagicMock()
    defaults: dict[str, Any] = {
        "fetch_groups": [],
        "fetch_members": [],
        "find_group": None,
        "delete_group": None,
    }
    defaults.update(overrides)
    for method, value in defaults.items():
        setattr(repo, method, AsyncMock(return_value=value))
    # A group and its members save in one PocketBase batch (kindred#2865), and
    # members are read back from what it left.
    pb = FakeBatchPocketBase(
        {
            GROUPS: [defaults["find_group"]] if defaults["find_group"] else defaults["fetch_groups"],
            MEMBERS: defaults["fetch_members"],
        }
    )
    repo.pb = pb
    repo.fetch_members = AsyncMock(
        side_effect=lambda ids: [SimpleNamespace(**row) for row in pb.rows(MEMBERS) if row["group"] in ids]
    )
    return repo


def _households(repo: MagicMock) -> list[int]:
    return sorted(row["household_cm_id"] for row in repo.pb.rows(MEMBERS))


def _service(sessions: MagicMock | None = None, groups: MagicMock | None = None) -> LodgingFriendGroupService:
    return LodgingFriendGroupService(sessions or _sessions_repo(), groups or _groups_repo())


def _create_request(**overrides: Any) -> FriendGroupCreateRequest:
    fields: dict[str, Any] = {
        "year": YEAR,
        "session_cm_id": SESSION_CM_ID,
        "name": "Johnson, Garcia",
        "color": "#22c55e",
        "household_cm_ids": [JOHNSON, GARCIA],
    }
    fields.update(overrides)
    return FriendGroupCreateRequest(**fields)


def _group_row(**overrides: Any) -> SimpleNamespace:
    fields: dict[str, Any] = {
        "id": "grp_1",
        "year": YEAR,
        "session_cm_id": SESSION_CM_ID,
        "name": "Johnson, Garcia",
        "color": "#22c55e",
        "source": "staff_manual",
        "created_by": "staff@example.com",
    }
    fields.update(overrides)
    return SimpleNamespace(**fields)


def _member_row(group: str, household_cm_id: int) -> SimpleNamespace:
    return SimpleNamespace(id=f"mem_{household_cm_id}", group=group, household_cm_id=household_cm_id, added_by="")


# --------------------------------------------------------------------- schema


class TestIntentIsGone:
    """kindred#1913 owner ruling, Part 1: "a friend group is 'lock these
    households together,' full stop." `with` vs. `near` is a property of
    whatever later consumes a group -- a future solver tool -- not of the
    group itself, so it is not a column here at all. Pinned directly on the
    models, not inferred from a missing kwarg, so a future agent cannot
    silently reintroduce the field.
    """

    def test_the_create_request_has_no_intent_field(self) -> None:
        assert "intent" not in FriendGroupCreateRequest.model_fields

    def test_the_update_request_has_no_intent_field(self) -> None:
        assert "intent" not in FriendGroupUpdateRequest.model_fields

    def test_a_group_row_has_no_intent_field(self) -> None:
        assert "intent" not in FriendGroup.model_fields


class TestCreateRequestSchema:
    def test_a_group_needs_two_households(self) -> None:
        with pytest.raises(ValidationError):
            _create_request(household_cm_ids=[JOHNSON])

    def test_household_ids_must_be_positive(self) -> None:
        # 0 is the wire value for "not this grain" on a RosterParty, so it
        # must never be stored as a member.
        with pytest.raises(ValidationError):
            _create_request(household_cm_ids=[JOHNSON, 0])

    def test_duplicate_households_collapse_but_still_need_two_distinct(self) -> None:
        with pytest.raises(ValidationError):
            _create_request(household_cm_ids=[JOHNSON, JOHNSON])

    def test_colour_must_be_a_hex_triplet(self) -> None:
        with pytest.raises(ValidationError):
            _create_request(color="green")

    def test_source_defaults_to_staff_manual(self) -> None:
        # The seam: a later proposer sends `proposed` into the same table.
        assert _create_request().source == "staff_manual"
        assert _create_request(source="proposed").source == "proposed"

    def test_session_cm_id_must_be_positive(self) -> None:
        with pytest.raises(ValidationError):
            _create_request(session_cm_id=0)


class TestUpdateRequestSchema:
    def test_every_field_is_optional(self) -> None:
        request = FriendGroupUpdateRequest()
        assert request.name is None
        assert request.color is None
        assert request.household_cm_ids is None

    def test_a_membership_edit_may_take_a_group_down_to_one(self) -> None:
        # THE FLOOR IS A CREATE-TIME RULE, NOT AN EDIT-TIME ONE. Summer's
        # `removeMemberMutation` (LockGroupPanel) deletes a member with no
        # guard whatsoever, and `getGroupValidationIssues` reports NO issue
        # for a group of fewer than two. Owner ruling 2026-08-09: same
        # behaviour here. A `min_length=2` on PATCH turned the member row's X
        # button into a 422 the moment a group was down to two.
        assert FriendGroupUpdateRequest(household_cm_ids=[JOHNSON]).household_cm_ids == [JOHNSON]

    def test_a_membership_edit_may_empty_a_group(self) -> None:
        # Removing the last member is summer's behaviour too -- it leaves an
        # empty group rather than refusing, and Dissolve is the way to get
        # rid of one.
        assert FriendGroupUpdateRequest(household_cm_ids=[]).household_cm_ids == []

    def test_a_membership_edit_still_dedupes(self) -> None:
        # Dropping the floor must not drop the dedupe: two rows for one
        # household would violate the per-group unique index in 1500000146.
        assert FriendGroupUpdateRequest(household_cm_ids=[JOHNSON, JOHNSON]).household_cm_ids == [JOHNSON]

    def test_a_membership_edit_still_rejects_non_positive_ids(self) -> None:
        # 0 is the wire value a person-grain roster party carries, so it must
        # never reach the table through the edit path either.
        with pytest.raises(ValidationError):
            FriendGroupUpdateRequest(household_cm_ids=[JOHNSON, 0])

    def test_the_floor_still_applies_on_the_create_path(self) -> None:
        # The other half of the ruling: dropping it from PATCH must not drop
        # it from POST. Pinned here, beside the PATCH tests, so a future edit
        # that "simplifies" the two validators into one is caught.
        with pytest.raises(ValidationError):
            _create_request(household_cm_ids=[JOHNSON])

    def test_renaming_to_blank_is_allowed(self) -> None:
        # Blank means "fall back to the auto-name", exactly as summer's blank
        # input does. It is not the same as omitting the field.
        assert FriendGroupUpdateRequest(name="").name == ""


# ---------------------------------------------------------------------- reads


class TestListGroups:
    @pytest.mark.asyncio
    async def test_an_unknown_weekend_is_a_404(self) -> None:
        service = _service(sessions=_sessions_repo(session=None))
        with pytest.raises(SessionNotFoundError):
            await service.list_groups(YEAR, SESSION_CM_ID)

    @pytest.mark.asyncio
    async def test_groups_carry_their_members(self) -> None:
        groups = _groups_repo(
            fetch_groups=[_group_row()],
            fetch_members=[_member_row("grp_1", JOHNSON), _member_row("grp_1", GARCIA)],
        )
        response = await _service(groups=groups).list_groups(YEAR, SESSION_CM_ID)

        assert len(response.groups) == 1
        assert [m.household_cm_id for m in response.groups[0].members] == [JOHNSON, GARCIA]

    @pytest.mark.asyncio
    async def test_a_member_of_another_group_does_not_leak_in(self) -> None:
        groups = _groups_repo(
            fetch_groups=[_group_row(), _group_row(id="grp_2", name="Chen")],
            fetch_members=[_member_row("grp_1", JOHNSON), _member_row("grp_2", CHEN)],
        )
        response = await _service(groups=groups).list_groups(YEAR, SESSION_CM_ID)

        by_id = {group.group_id: group for group in response.groups}
        assert [m.household_cm_id for m in by_id["grp_1"].members] == [JOHNSON]
        assert [m.household_cm_id for m in by_id["grp_2"].members] == [CHEN]


# --------------------------------------------------------------------- writes


class TestCreateGroup:
    @pytest.mark.asyncio
    async def test_an_unknown_weekend_is_a_404(self) -> None:
        service = _service(sessions=_sessions_repo(session=None))
        with pytest.raises(SessionNotFoundError):
            await service.create_group(_create_request(), "staff@example.com")

    @pytest.mark.asyncio
    async def test_the_row_carries_the_durable_key_beside_the_relation(self) -> None:
        # kindred#1879: the relation is for joins, session_cm_id is the key
        # that survives a year. Every neighbouring lodging table stores both.
        groups = _groups_repo()
        await _service(groups=groups).create_group(_create_request(), "staff@example.com")

        [data] = groups.pb.rows(GROUPS)
        assert data["session"] == "sess_1"
        assert data["session_cm_id"] == SESSION_CM_ID
        assert data["year"] == YEAR

    @pytest.mark.asyncio
    async def test_the_author_is_recorded(self) -> None:
        groups = _groups_repo()
        await _service(groups=groups).create_group(_create_request(), "staff@example.com")

        [data] = groups.pb.rows(GROUPS)
        assert data["created_by"] == "staff@example.com"
        assert data["source"] == "staff_manual"

    @pytest.mark.asyncio
    async def test_the_written_row_carries_no_intent_key(self) -> None:
        # See TestIntentIsGone: the schema pins the field's absence from the
        # request; this pins that the service does not smuggle one back in
        # via a stray dict key on the write.
        groups = _groups_repo()
        await _service(groups=groups).create_group(_create_request(), "staff@example.com")

        [data] = groups.pb.rows(GROUPS)
        assert "intent" not in data

    @pytest.mark.asyncio
    async def test_one_member_row_per_household(self) -> None:
        groups = _groups_repo()
        await _service(groups=groups).create_group(_create_request(), "staff@example.com")

        [group] = groups.pb.rows(GROUPS)
        stored = [(row["group"], row["household_cm_id"], row["added_by"]) for row in groups.pb.rows(MEMBERS)]
        assert stored == [(group["id"], JOHNSON, "staff@example.com"), (group["id"], GARCIA, "staff@example.com")]

    @pytest.mark.asyncio
    async def test_the_response_echoes_the_members(self) -> None:
        groups = _groups_repo()
        group = await _service(groups=groups).create_group(_create_request(), "staff@example.com")
        assert [m.household_cm_id for m in group.members] == [JOHNSON, GARCIA]
        assert [group.group_id] == list(groups.pb.tables[GROUPS])
        assert is_pb_record_id(group.group_id)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("position", [0, 1, 2])
    async def test_a_create_that_fails_anywhere_leaves_no_group_and_can_be_retried(self, position: int) -> None:
        # kindred#2865: this used to leave a real group holding some of its
        # households, and a retry made a second one.
        groups = _groups_repo()
        service = _service(groups=groups)

        groups.pb.refuse_at = (position, 500)
        with pytest.raises(HTTPException) as exc:
            await service.create_group(_create_request(), "staff@example.com")
        assert exc.value.status_code == 502
        assert groups.pb.rows(GROUPS) == []
        assert groups.pb.rows(MEMBERS) == []

        groups.pb.refuse_at = None
        await service.create_group(_create_request(), "staff@example.com")
        assert len(groups.pb.rows(GROUPS)) == 1
        assert _households(groups) == [JOHNSON, GARCIA]
        assert [len(batch) for batch in groups.pb.batches] == [3, 3]


class TestUpdateGroup:
    @pytest.mark.asyncio
    async def test_an_unknown_group_is_a_404(self) -> None:
        service = _service(groups=_groups_repo(find_group=None))
        with pytest.raises(FriendGroupNotFoundError):
            await service.update_group("grp_missing", FriendGroupUpdateRequest(name="x"), "staff@example.com")

    @pytest.mark.asyncio
    async def test_an_omitted_field_is_not_written(self) -> None:
        # PATCH semantics: recolouring must not blank the name.
        groups = _groups_repo(find_group=_group_row(), fetch_members=[_member_row("grp_1", JOHNSON)])
        await _service(groups=groups).update_group("grp_1", FriendGroupUpdateRequest(color="#3b82f6"), "s@example.com")

        assert groups.pb.sent("PATCH", GROUPS) == [("grp_1", {"color": "#3b82f6"})]

    @pytest.mark.asyncio
    async def test_membership_is_replaced_not_appended(self) -> None:
        groups = _groups_repo(
            find_group=_group_row(),
            fetch_members=[_member_row("grp_1", JOHNSON), _member_row("grp_1", GARCIA)],
        )
        await _service(groups=groups).update_group(
            "grp_1", FriendGroupUpdateRequest(household_cm_ids=[JOHNSON, CHEN]), "s@example.com"
        )

        # Garcia leaves, Chen joins, Johnson is left alone rather than churned.
        assert [record_id for record_id, _ in groups.pb.sent("DELETE", MEMBERS)] == [f"mem_{GARCIA}"]
        assert [body["household_cm_id"] for _, body in groups.pb.sent("POST", MEMBERS)] == [CHEN]
        assert _households(groups) == [JOHNSON, CHEN]

    @pytest.mark.asyncio
    async def test_an_explicit_null_means_leave_alone_not_write_null(self) -> None:
        # `model_dump(exclude_unset=True)` keys off `model_fields_set`, NOT the
        # value -- an explicit `{"name": null}` in the wire body counts as
        # "set", so without also excluding `None` values it lands in `changes`
        # and writes null over a live group name. The schema's own docstring
        # says `name=None` means "leave the name alone"; this pins the service
        # actually doing that for an EXPLICIT null, not just an omitted field.
        groups = _groups_repo(find_group=_group_row(), fetch_members=[_member_row("grp_1", JOHNSON)])
        request = FriendGroupUpdateRequest.model_validate({"name": None, "color": "#3b82f6"})
        await _service(groups=groups).update_group("grp_1", request, "s@example.com")

        assert groups.pb.sent("PATCH", GROUPS) == [("grp_1", {"color": "#3b82f6"})]

    @pytest.mark.asyncio
    async def test_a_membership_edit_does_not_touch_the_group_row(self) -> None:
        groups = _groups_repo(
            find_group=_group_row(),
            fetch_members=[_member_row("grp_1", JOHNSON), _member_row("grp_1", GARCIA)],
        )
        await _service(groups=groups).update_group(
            "grp_1", FriendGroupUpdateRequest(household_cm_ids=[JOHNSON, CHEN]), "s@example.com"
        )
        assert groups.pb.sent("PATCH", GROUPS) == []

    @pytest.mark.asyncio
    async def test_emptying_a_group_actually_deletes_the_last_member(self) -> None:
        # `[]` IS A VALUE, NOT AN ABSENCE, and this is the one place that
        # distinction is load-bearing rather than pedantic. The schema test
        # above only proves the model ACCEPTS an empty list; the service is
        # where an empty list has to survive the `is not None` gate. Spelling
        # that gate `if household_cm_ids:` -- the obvious-looking simplification
        # -- makes removing the LAST household a silent no-op: the PATCH
        # returns 200, the toast says "Group updated", and the member is still
        # there on the next refetch. Summer's `removeMemberMutation` deletes
        # unconditionally and there is no floor on this path (owner ruling,
        # 2026-08-09), so emptying a group is a legal edit that must land.
        groups = _groups_repo(find_group=_group_row(), fetch_members=[_member_row("grp_1", JOHNSON)])
        await _service(groups=groups).update_group(
            "grp_1", FriendGroupUpdateRequest(household_cm_ids=[]), "s@example.com"
        )

        assert [record_id for record_id, _ in groups.pb.sent("DELETE", MEMBERS)] == [f"mem_{JOHNSON}"]
        assert groups.pb.sent("POST", MEMBERS) == []
        assert groups.pb.rows(MEMBERS) == []

    @staticmethod
    def _johnson_and_garcia() -> MagicMock:
        return _groups_repo(
            find_group=_group_row(),
            fetch_members=[_member_row("grp_1", JOHNSON), _member_row("grp_1", GARCIA)],
        )

    @pytest.mark.asyncio
    async def test_a_rename_and_a_membership_edit_answer_with_what_was_saved(self) -> None:
        groups = self._johnson_and_garcia()
        group = await _service(groups=groups).update_group(
            "grp_1", FriendGroupUpdateRequest(name="Carpool", household_cm_ids=[JOHNSON, CHEN]), "s@example.com"
        )
        assert len(groups.pb.batches) == 1
        assert (group.name, group.color, group.created_by) == ("Carpool", "#22c55e", "staff@example.com")
        assert (group.year, group.session_cm_id) == (YEAR, SESSION_CM_ID)
        assert sorted(m.household_cm_id for m in group.members) == [JOHNSON, CHEN]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("position", [0, 1, 2])
    async def test_an_edit_that_fails_anywhere_changes_nothing_and_can_be_retried(self, position: int) -> None:
        # The rename, the household leaving and the household joining.
        groups = self._johnson_and_garcia()
        service = _service(groups=groups)
        edit = FriendGroupUpdateRequest(name="Carpool", household_cm_ids=[JOHNSON, CHEN])
        before = copy.deepcopy(groups.pb.tables)

        groups.pb.refuse_at = (position, 500)
        with pytest.raises(HTTPException) as exc:
            await service.update_group("grp_1", edit, "s@example.com")
        assert exc.value.status_code == 502
        assert groups.pb.tables == before

        groups.pb.refuse_at = None
        await service.update_group("grp_1", edit, "s@example.com")
        assert _households(groups) == [JOHNSON, CHEN]
        assert groups.pb.rows(GROUPS)[0]["name"] == "Carpool"

    @pytest.mark.asyncio
    async def test_a_household_somebody_else_just_dropped_does_not_fail_the_edit(self) -> None:
        # Two staff dropping the same household, or a double-click: gone is what
        # this edit wanted. In one batch its 404 would refuse the rename and the
        # household joining too.
        groups = self._johnson_and_garcia()
        groups.pb.before_batch = lambda: groups.pb.tables[MEMBERS].pop(f"mem_{GARCIA}", None)

        group = await _service(groups=groups).update_group(
            "grp_1", FriendGroupUpdateRequest(name="Carpool", household_cm_ids=[JOHNSON, CHEN]), "s@example.com"
        )

        assert group.name == "Carpool"
        assert _households(groups) == [JOHNSON, CHEN]

    @pytest.mark.asyncio
    async def test_every_household_already_dropped_is_still_a_success(self) -> None:
        groups = self._johnson_and_garcia()
        groups.pb.before_batch = lambda: groups.pb.tables[MEMBERS].clear()

        group = await _service(groups=groups).update_group(
            "grp_1", FriendGroupUpdateRequest(household_cm_ids=[]), "s@example.com"
        )

        assert group.members == []

    @pytest.mark.asyncio
    async def test_a_household_somebody_else_added_meanwhile_is_not_dropped(self) -> None:
        # Sending the batch again must not work out the membership afresh: this
        # edit never saw the Chens, so it never asked to remove them.
        groups = self._johnson_and_garcia()

        def another_edit_lands() -> None:
            groups.pb.tables[MEMBERS].pop(f"mem_{GARCIA}", None)
            groups.pb.tables[MEMBERS][f"mem_{CHEN}"] = vars(_member_row("grp_1", CHEN))

        groups.pb.before_batch = another_edit_lands
        await _service(groups=groups).update_group(
            "grp_1", FriendGroupUpdateRequest(household_cm_ids=[JOHNSON]), "s@example.com"
        )

        assert _households(groups) == [JOHNSON, CHEN]

    @pytest.mark.asyncio
    async def test_only_a_missing_member_is_forgiven(self) -> None:
        # The group itself dissolved in between is a real refusal.
        groups = self._johnson_and_garcia()

        def dissolved() -> None:
            groups.pb.tables[GROUPS].clear()
            groups.pb.tables[MEMBERS].clear()

        groups.pb.before_batch = dissolved
        with pytest.raises(HTTPException) as exc:
            await _service(groups=groups).update_group(
                "grp_1", FriendGroupUpdateRequest(name="Carpool"), "s@example.com"
            )
        assert exc.value.status_code == 409


class TestDeleteGroup:
    @pytest.mark.asyncio
    async def test_an_unknown_group_is_a_404(self) -> None:
        service = _service(groups=_groups_repo(find_group=None))
        with pytest.raises(FriendGroupNotFoundError):
            await service.delete_group("grp_missing")

    @pytest.mark.asyncio
    async def test_dissolving_drops_the_group_row(self) -> None:
        # Members go with it: the member relation cascades in PocketBase, so
        # this layer deletes exactly one row and does not fan out.
        groups = _groups_repo(find_group=_group_row())
        response = await _service(groups=groups).delete_group("grp_1")

        groups.delete_group.assert_awaited_once_with("grp_1")
        assert response.deleted is True
        assert response.group_id == "grp_1"
