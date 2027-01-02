"""/api/lodging endpoint contract.

The router builds its own bare FastAPI app rather than importing api.main —
importing api.main from a test poisons auth for the whole xdist run and
produces spurious 401s elsewhere in the suite.
"""

import json
from collections.abc import Generator
from typing import Any, ClassVar
from unittest.mock import AsyncMock, MagicMock, call, patch

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]
from pydantic import BaseModel

from api.schemas.lodging import (
    AttributionCandidate,
    AttributionOccupant,
    AvailabilityWriteRequest,
    PlacementCopyRequest,
    PlacementDeleteRequest,
    PlacementWriteRequest,
    PushExecuteRequest,
    PushExecuteResponse,
    PushPreviewResponse,
    RosterCounts,
    ScenarioCompareCounts,
    ScenarioCompareResponse,
    SessionAttributionCabinNames,
    SessionAttributionCabinNamesResponse,
    SessionAttributionConflictRow,
    SessionAttributionConflictsResponse,
    SlotMergeRequest,
    SpaceSwapRequest,
    UnpushResponse,
    WeekendRosterResponse,
    WriteInDeleteRequest,
)
from api.services.lodging_roster_service import SessionNotFoundError
from api.services.lodging_rules import push_digest
from api.services.lodging_write_service import (
    AlreadyUnpushedError,
    PushDecisionsIncompleteError,
    PushDigestStaleError,
    PushNotFoundError,
    UnpushDriftError,
)
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import Permission

# `preview_push` on an empty live/draft board (the `_write_client` fixture's
# generic PB mock, which answers every non-session read with `[]`) hashes to
# this deterministically -- computed the same way the service does rather
# than pinned as a magic string, so a change to `push_digest`'s algorithm
# does not silently desync this fixture from what the router actually checks.
_EMPTY_PUSH_DIGEST = push_digest([])


class _NoRequestBody(BaseModel):
    """`POST /push/{push_id}/unpush` takes no body -- push id is a path
    param, year/session_cm_id are query params. Named explicitly rather than
    reusing an unrelated schema so `WRITE_MODELS` keeps meaning what it says:
    the body sent in the table above must be a subset of this model's
    fields, and this model has none."""


def _rec(**kwargs: Any) -> MagicMock:
    record = MagicMock()
    for key, value in kwargs.items():
        setattr(record, key, value)
    return record


def _build_app(user: AuthUser, mock_pb: MagicMock) -> FastAPI:
    with patch("api.routers.lodging.pb", mock_pb):
        from api.routers.lodging import router

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: user
    return app


ADMIN = AuthUser(
    username="TestAdmin",
    email="test@example.com",
    display_name="Test Admin",
    groups=["admin"],
    is_admin=True,
)


_EMPTY_ROSTER = WeekendRosterResponse(
    year=2026,
    session_cm_id=1000001,
    session_name="Family Camp 1",
    parties=[],
    units=[],
    counts=RosterCounts(),
)


def _plain_user() -> AuthUser:
    user = AuthUser(
        username="TestStaff",
        email="staff@example.com",
        display_name="Test Staff",
        groups=[],
        is_admin=False,
    )
    user.permissions = set()
    return user


def _manage_user() -> AuthUser:
    """Bunking staff: holds bunking.manage, is not an admin.

    This is the whole point of the draft split -- the people who do this job
    place families without being admins, and the admin-only record of truth is
    never written from a UI.
    """
    user = AuthUser(
        username="TestBunkingStaff",
        email="bunking@example.com",
        display_name="Test Bunking Staff",
        groups=[],
        is_admin=False,
    )
    user.permissions = {Permission.BUNKING_MANAGE}
    return user


def _medical_reads(**kwargs: Any) -> list[Any]:
    """Two narrow reads: the household by cm_id, then its medical row."""
    query_filter = kwargs.get("query_params", {}).get("filter", "")
    if "cm_id = 2000001" in query_filter:
        return [_rec(id="hh_1", cm_id=2000001)]
    if 'household = "hh_1"' in query_filter:
        return [
            _rec(
                id="med_1",
                household="hh_1",
                cpap_info="Uses a CPAP nightly",
                physician_info="",
                special_needs_info="",
                allergy_info="",
                dietary_info="",
                additional_info="",
                bathroom_explain="",
                accommodation_explain="",
            )
        ]
    return []


@pytest.fixture(autouse=True)
def _reset_lodging_cache() -> Generator[None]:
    """`lodging_cache` is a process-wide singleton (kindred#1963): the router
    builds a real `LodgingRepository` per request even in these router tests
    (`_build_app` only patches the PocketBase client, not the repository
    layer), so a value one test's mock warms would otherwise survive into the
    next test's assertions for the same year. Mirrors
    tests/unit/api/services/test_lodging_repository.py's fixture of the same
    name.
    """
    from api.dependencies import lodging_cache

    lodging_cache.invalidate_all()
    yield
    lodging_cache.invalidate_all()


@pytest.fixture
def mock_pb() -> MagicMock:
    client = MagicMock()
    client.collection.return_value.get_full_list.return_value = []
    return client


@pytest.fixture
def admin_client(mock_pb: MagicMock) -> Generator[tuple[TestClient, MagicMock]]:
    with patch("api.routers.lodging.pb", mock_pb):
        yield TestClient(_build_app(ADMIN, mock_pb)), mock_pb


class TestSessionsEndpoint:
    def test_returns_family_and_adult_sessions(self, admin_client: tuple[TestClient, MagicMock]) -> None:
        client, mock_pb = admin_client
        mock_pb.collection.return_value.get_full_list.return_value = [
            _rec(
                id="sess_1",
                cm_id=1000001,
                name="Family Camp 1",
                session_type="family",
                start_date="2026-09-04",
                end_date="2026-09-07",
                sort_order=1,
            ),
        ]

        response = client.get("/api/lodging/sessions", params={"year": 2026})

        assert response.status_code == 200
        body = response.json()
        assert body["year"] == 2026
        assert body["sessions"][0]["session_cm_id"] == 1000001
        assert body["sessions"][0]["session_type"] == "family"

    def test_rejects_an_out_of_range_year(self, admin_client: tuple[TestClient, MagicMock]) -> None:
        client, _ = admin_client
        assert client.get("/api/lodging/sessions", params={"year": 1899}).status_code == 422


class TestRosterEndpoint:
    def test_unknown_session_is_404_not_500(self, admin_client: tuple[TestClient, MagicMock]) -> None:
        client, mock_pb = admin_client
        mock_pb.collection.return_value.get_full_list.return_value = []

        response = client.get("/api/lodging/roster", params={"year": 2026, "session_cm_id": 9999999})

        assert response.status_code == 404
        assert response.json()["detail"] == "This weekend was not found for year 2026."

    def test_returns_the_roster_shape(self, admin_client: tuple[TestClient, MagicMock]) -> None:
        client, mock_pb = admin_client

        def get_full_list(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return [
                    _rec(
                        id="sess_1",
                        cm_id=1000001,
                        name="Family Camp 1",
                        session_type="family",
                        start_date="",
                        end_date="",
                        sort_order=1,
                    )
                ]
            return []

        mock_pb.collection.return_value.get_full_list.side_effect = get_full_list

        response = client.get("/api/lodging/roster", params={"year": 2026, "session_cm_id": 1000001})

        assert response.status_code == 200
        body = response.json()
        assert body["session_cm_id"] == 1000001
        assert body["session_name"] == "Family Camp 1"
        assert body["parties"] == []
        assert body["units"] == []
        assert body["counts"]["parties_total"] == 0


class TestPrivateNotesNeedBunkingManage:
    """`/roster` is open, but the notes inside it are not (owner ruling,
    2026-12-24). What leaves the server is pinned in test_lodging_private_notes.py;
    this pins the wiring.
    """

    @staticmethod
    def _include_private_notes_for(user: AuthUser, mock_pb: MagicMock) -> bool:
        app = _build_app(user, mock_pb)
        with patch("api.routers.lodging.LodgingRosterService") as service_cls:
            service_cls.return_value.build_roster = AsyncMock(return_value=_EMPTY_ROSTER)
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get("/api/lodging/roster", params={"year": 2026, "session_cm_id": 1000001})
            assert response.status_code == 200
            return bool(service_cls.return_value.build_roster.await_args.kwargs["include_private_notes"])

    def test_a_caller_holding_nothing_does_not_get_them(self, mock_pb: MagicMock) -> None:
        assert self._include_private_notes_for(_plain_user(), mock_pb) is False

    def test_a_caller_holding_bunking_manage_does(self, mock_pb: MagicMock) -> None:
        assert self._include_private_notes_for(_manage_user(), mock_pb) is True

    def test_an_admin_does(self, mock_pb: MagicMock) -> None:
        """Admin passes every permission check on this router, exactly as
        `require_permission` lets it through."""
        assert self._include_private_notes_for(ADMIN, mock_pb) is True


class TestScenarioParameter:
    """The optional scenario, end to end through the router.

    Asserts on the FILTERS the endpoint issues rather than on its payload: the
    thing that can silently break is the parameter not reaching the reads at
    all, which an empty-fixture payload assertion would happily pass.
    """

    @staticmethod
    def _capture(mock_pb: MagicMock) -> list[str]:
        seen: list[str] = []

        def record(**kwargs: Any) -> list[Any]:
            seen.append(kwargs.get("query_params", {}).get("filter", ""))
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return [
                    _rec(
                        id="sess_1",
                        cm_id=1000001,
                        name="Family Camp 1",
                        session_type="family",
                        start_date="",
                        end_date="",
                        sort_order=1,
                    )
                ]
            return []

        mock_pb.collection.return_value.get_full_list.side_effect = record
        return seen

    def test_roster_without_a_scenario_reads_no_scenario_rows(self, admin_client: tuple[TestClient, MagicMock]) -> None:
        client, mock_pb = admin_client
        seen = self._capture(mock_pb)

        response = client.get("/api/lodging/roster", params={"year": 2026, "session_cm_id": 1000001})

        assert response.status_code == 200
        assert not [f for f in seen if "scenario = " in f and 'scenario = ""' not in f], (
            f"production mode read a scenario: {seen}"
        )

    def test_roster_with_a_scenario_filters_the_draft_by_it(self, admin_client: tuple[TestClient, MagicMock]) -> None:
        client, mock_pb = admin_client
        seen = self._capture(mock_pb)

        response = client.get(
            "/api/lodging/roster",
            params={"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"},
        )

        assert response.status_code == 200
        assert [f for f in seen if 'scenario = "scn_1"' in f], f"the scenario never reached a read: {seen}"

    def test_summary_accepts_a_scenario(self, admin_client: tuple[TestClient, MagicMock]) -> None:
        """The lander and the roster must be able to agree under a scenario,
        which they cannot do if only one of them takes the parameter."""
        client, mock_pb = admin_client
        mock_pb.collection.return_value.get_full_list.return_value = []

        response = client.get("/api/lodging/summary", params={"year": 2026, "scenario": "scn_1"})

        assert response.status_code == 200


class TestHouseholdJourneyEndpoint:
    """GET /api/lodging/households/{id}/journey (kindred#2073).

    A READ, so it is open to any authenticated user exactly as `/roster` is.
    It carries names, ages and grades -- the same fields the roster payload
    already publishes for the current weekend -- and no narrative, so it is
    not one of the reads behind `bunking.manage`.
    """

    def test_a_plain_authenticated_user_can_read_it(self, mock_pb: MagicMock) -> None:
        """Deliberately NOT `bunking.manage`-gated, and deliberately asserted
        with the same user the medical endpoint 403s: the two endpoints sit on
        the same path prefix, and a copy-paste of the wrong dependency would
        otherwise be invisible.
        """
        mock_pb.collection.return_value.get_full_list.return_value = []

        with patch("api.routers.lodging.pb", mock_pb):
            client = TestClient(_build_app(_plain_user(), mock_pb))
            response = client.get("/api/lodging/households/2000001/journey")

        assert response.status_code == 200
        assert response.json() == {"household_cm_id": 2000001, "family_name": "", "years": []}

    def test_it_takes_no_year_because_the_window_is_discovered(self, mock_pb: MagicMock) -> None:
        """The sweep spans every year the household has a trace in, so there
        is no year to pass. A `?year=` parameter would imply the caller
        chooses the window, which is the misunderstanding that produces a
        journey truncated to one season.
        """
        seen: list[str] = []

        def record_filters(**kwargs: Any) -> list[Any]:
            seen.append(kwargs.get("query_params", {}).get("filter", ""))
            return []

        mock_pb.collection.return_value.get_full_list.side_effect = record_filters

        with patch("api.routers.lodging.pb", mock_pb):
            TestClient(_build_app(ADMIN, mock_pb)).get("/api/lodging/households/2000001/journey")

        assert seen, "the endpoint issued no reads"
        assert all("year =" not in f for f in seen), f"a year predicate reached the journey reads: {seen}"

    def test_it_never_carries_medical_narrative(self, mock_pb: MagicMock) -> None:
        """Narrative containment, restated at the newest endpoint on this prefix.

        `family_camp_medical` must not be read here at all -- not filtered
        out downstream, not read and discarded.
        """
        collections: list[str] = []

        def _collection(name: str) -> MagicMock:
            collections.append(name)
            col = MagicMock()
            col.get_full_list.return_value = []
            return col

        mock_pb.collection.side_effect = _collection

        with patch("api.routers.lodging.pb", mock_pb):
            response = TestClient(_build_app(ADMIN, mock_pb)).get("/api/lodging/households/2000001/journey")

        assert response.status_code == 200
        assert "family_camp_medical" not in collections


def _person_narrative_reads(**kwargs: Any) -> list[Any]:
    """One narrow read: the person's allowlisted narrative for the year."""
    query_filter = kwargs.get("query_params", {}).get("filter", "")
    if "person.cm_id = 3000001" in query_filter:
        return [
            _rec(id="v1", value="  Recovering from foot surgery. Close to the dining hall, please.  "),
            _rec(id="v2", value=""),
        ]
    return []


class TestPersonNeedNarrativeEndpoint:
    """GET /api/lodging/persons/{id}/needs: an adult guest's own
    Accommodation-Explain, the person-grain twin of the household medical
    read. The household row is the wrong source for a guest (another
    weekend's, or another person's, answer), so this reads the person."""

    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            response = TestClient(_build_app(_plain_user(), mock_pb)).get(
                "/api/lodging/persons/3000001/needs", params={"year": 2026}
            )

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_user_with_the_permission_gets_the_guests_own_words(self, mock_pb: MagicMock) -> None:
        mock_pb.collection.return_value.get_full_list.side_effect = _person_narrative_reads

        with patch("api.routers.lodging.pb", mock_pb):
            response = TestClient(_build_app(_manage_user(), mock_pb)).get(
                "/api/lodging/persons/3000001/needs", params={"year": 2026}
            )

        assert response.status_code == 200
        assert response.json() == {
            "person_cm_id": 3000001,
            "year": 2026,
            "accommodation_explain": "Recovering from foot surgery. Close to the dining hall, please.",
        }

    def test_a_person_with_nothing_on_file_gets_an_empty_narrative(self, mock_pb: MagicMock) -> None:
        mock_pb.collection.return_value.get_full_list.return_value = []

        with patch("api.routers.lodging.pb", mock_pb):
            response = TestClient(_build_app(_manage_user(), mock_pb)).get(
                "/api/lodging/persons/3000002/needs", params={"year": 2026}
            )

        assert response.status_code == 200
        assert response.json()["accommodation_explain"] == ""

    def test_it_never_reads_the_household_medical_row(self, mock_pb: MagicMock) -> None:
        collections: list[str] = []

        def _collection(name: str) -> MagicMock:
            collections.append(name)
            col = MagicMock()
            col.get_full_list.side_effect = _person_narrative_reads
            return col

        mock_pb.collection.side_effect = _collection

        with patch("api.routers.lodging.pb", mock_pb):
            response = TestClient(_build_app(_manage_user(), mock_pb)).get(
                "/api/lodging/persons/3000001/needs", params={"year": 2026}
            )

        assert response.status_code == 200
        assert collections == ["person_custom_values"]


class TestMedicalEndpointIsPermissionGated:
    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_plain_user(), mock_pb)
            client = TestClient(app)

            response = client.get("/api/lodging/households/2000001/medical", params={"year": 2026})

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_user_with_the_permission_gets_the_narrative(self, mock_pb: MagicMock) -> None:
        mock_pb.collection.return_value.get_full_list.side_effect = _medical_reads

        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_manage_user(), mock_pb)
            client = TestClient(app)
            response = client.get("/api/lodging/households/2000001/medical", params={"year": 2026})

        assert response.status_code == 200
        body = response.json()
        assert body["household_cm_id"] == 2000001
        assert body["cpap_info"] == "Uses a CPAP nightly"

    def test_the_medical_read_is_not_logged(self, mock_pb: MagicMock) -> None:
        """RBAC is the control, and there is no access log behind it.

        One existed, recording the caller by `username` so the log store
        would not inherit an email address. The ruling is that it should not
        exist at all: `bunking.manage` decides who may read this (kindred#2312
        retargeted the gate from the now-removed `lodging.phi`), and a log
        line is not a second gate.

        kindred#1889 is what made it actively wrong rather than merely
        unused. With the reveal button gone the panel fetches on mount, so
        "medical reveal" fired on every panel open -- including households with
        nothing on file -- and could no longer tell a deliberate read from a
        click.

        This asserts the router has no logging surface AT ALL rather than
        that one call did not happen, which is what makes it hold against a
        re-add under a different event name. Patching `get_logger` would not:
        the binding it replaced was module-level, so by the time a test can
        patch anything the module is already imported and the patch is inert.
        """
        mock_pb.collection.return_value.get_full_list.side_effect = _medical_reads

        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_manage_user(), mock_pb)
            response = TestClient(app).get("/api/lodging/households/2000001/medical", params={"year": 2026})
            import api.routers.lodging as lodging_module

        assert response.status_code == 200
        assert not hasattr(lodging_module, "logger")

    def test_medical_read_does_not_load_the_whole_year(self, mock_pb: MagicMock) -> None:
        """One household in, one household's narrative out.

        Loading every family's medical row to answer one is a disclosure
        problem before it is a performance one.
        """
        seen: list[str] = []

        def record_filters(**kwargs: Any) -> list[Any]:
            seen.append(kwargs.get("query_params", {}).get("filter", ""))
            return _medical_reads(**kwargs)

        mock_pb.collection.return_value.get_full_list.side_effect = record_filters

        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_manage_user(), mock_pb)
            TestClient(app).get("/api/lodging/households/2000001/medical", params={"year": 2026})

        assert seen, "the endpoint issued no reads"
        assert all(f != "year = 2026" for f in seen), f"an unanchored whole-year read reached the medical path: {seen}"

    def test_roster_payload_never_carries_medical_narrative(self, mock_pb: MagicMock) -> None:
        """Belt and braces over the schema-level boundary test.

        The household is deliberately given an enrolled child AND a medical
        row: with no attendee the roster would be empty and the assertion
        would hold without proving anything.

        Since kindred#1889 the roster path does not read the medical
        collection at all, so this passes structurally rather than by the
        service choosing not to serialise what it fetched. Kept anyway, and
        deliberately: it is the end-to-end net that catches a future read
        being reintroduced upstream of the schema, which the schema-level
        boundary test cannot see.
        """
        narrative = "Uses a CPAP nightly and needs an outlet"

        def get_full_list(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return [
                    _rec(
                        id="sess_1",
                        cm_id=1000001,
                        name="Family Camp 1",
                        session_type="family",
                        start_date="",
                        end_date="",
                        sort_order=1,
                    )
                ]
            if "status_id = 2" in query_filter:
                return [
                    _rec(
                        person_id=1000001,
                        expand={
                            "person": _rec(
                                cm_id=1000001,
                                first_name="Noah",
                                last_name="Smith",
                                preferred_name="",
                                age=12,
                                grade=7,
                                household="hh_1",
                            )
                        },
                    )
                ]
            if query_filter == "year = 2026":
                return [
                    _rec(id="hh_1", cm_id=2000001, mailing_title="The Smith Family", greeting=""),
                    _rec(
                        id="med_1",
                        household="hh_1",
                        cpap_info=narrative,
                        physician_info="",
                        special_needs_info="",
                        allergy_info="",
                        dietary_info="",
                        additional_info="",
                        bathroom_explain="",
                        accommodation_explain="",
                    ),
                ]
            return []

        mock_pb.collection.return_value.get_full_list.side_effect = get_full_list

        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(ADMIN, mock_pb)
            response = TestClient(app).get("/api/lodging/roster", params={"year": 2026, "session_cm_id": 1000001})

        assert response.status_code == 200
        body = response.json()
        # The party exists, so the absence below is about a real roster.
        assert len(body["parties"]) == 1
        assert "has_medical_narrative" not in body["parties"][0]["flags"]
        assert narrative not in response.text


# --------------------------------------------------------------------- writes

# Every write endpoint: (verb, route TEMPLATE, request path, minimal valid body).
# The template and the request path differ wherever a path parameter is
# involved, and both are needed -- the template is what the router declares, the
# path is what a client actually calls.
#
# Driven as a table so the auth contract below cannot silently miss an endpoint
# added later: a write route absent from this table is a route nobody asserted a
# permission on, and the coverage test fails on exactly that.
WRITE_ENDPOINTS: list[tuple[str, str, str, dict[str, Any]]] = [
    (
        "POST",
        "/api/lodging/placements",
        "/api/lodging/placements",
        {
            "year": 2026,
            "session_cm_id": 1000001,
            "scenario": "scn_1",
            "household_cm_id": 2000001,
            "unit_ids": ["u1"],
        },
    ),
    (
        "DELETE",
        "/api/lodging/placements",
        "/api/lodging/placements",
        {"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1", "household_cm_id": 2000001},
    ),
    (
        "POST",
        "/api/lodging/swap",
        "/api/lodging/swap",
        {"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1", "unit_id": "u1", "with_unit_id": "u2"},
    ),
    (
        "PUT",
        "/api/lodging/availability",
        "/api/lodging/availability",
        {
            "year": 2026,
            "session_cm_id": 1000001,
            "unit_id": "u1",
            "family_available": False,
            # REQUIRED on the occupancy half since kindred#2583 step 6: the
            # occupant's name is the row's address under Design B, so a
            # write-in without one is unaddressable and 422s. Without this the
            # row would refuse before the permission gate ever ran, and the
            # auth contract would look covered for a write that never happened
            # -- the exact failure the shape guard below was written for.
            "occupant_name": "Olivia Chen",
            "reason": "Burst pipe",
        },
    ),
    (
        "DELETE",
        "/api/lodging/write-ins",
        "/api/lodging/write-ins",
        {"year": 2026, "session_cm_id": 1000001, "unit_id": "u1", "occupant_name": "Olivia Chen"},
    ),
    (
        "POST",
        "/api/lodging/placements/copy",
        "/api/lodging/placements/copy",
        {"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"},
    ),
    (
        "PUT",
        "/api/lodging/merge",
        "/api/lodging/merge",
        {
            "year": 2026,
            "session_cm_id": 1000001,
            "scenario": "scn_1",
            "unit_id": "u1",
            "combined": True,
        },
    ),
    (
        "POST",
        "/api/lodging/push",
        "/api/lodging/push",
        {
            "year": 2026,
            "session_cm_id": 1000001,
            "scenario": "scn_1",
            # Matches what `_write_client`'s generic PB mock actually produces
            # for this weekend (an empty live/draft board), so the digest
            # check inside `execute_push` passes rather than refusing every
            # generic run in this file as stale.
            "digest": _EMPTY_PUSH_DIGEST,
            "decisions": {},
        },
    ),
    (
        "POST",
        "/api/lodging/push/{push_id}/unpush",
        "/api/lodging/push/push10000000000/unpush?year=2026&session_cm_id=1000001",
        {},
    ),
]

# The request model each row above posts against. Only used by the shape guard
# below, which is the half of this table nothing else asserts.
WRITE_MODELS: dict[tuple[str, str], type[BaseModel]] = {
    ("POST", "/api/lodging/placements"): PlacementWriteRequest,
    ("DELETE", "/api/lodging/placements"): PlacementDeleteRequest,
    ("POST", "/api/lodging/swap"): SpaceSwapRequest,
    ("PUT", "/api/lodging/availability"): AvailabilityWriteRequest,
    ("DELETE", "/api/lodging/write-ins"): WriteInDeleteRequest,
    ("POST", "/api/lodging/placements/copy"): PlacementCopyRequest,
    ("PUT", "/api/lodging/merge"): SlotMergeRequest,
    ("POST", "/api/lodging/push"): PushExecuteRequest,
    ("POST", "/api/lodging/push/{push_id}/unpush"): _NoRequestBody,
}


def _is_session_lookup(query_filter: str) -> bool:
    """Is this read `fetch_session`, or one of the lodging reads?

    `session_type` is the discriminator, and it has to be: every lodging read
    now carries `session_cm_id = 1000001` (kindred#2042), and the obvious
    `"cm_id = 1000001" in query_filter` test matches that as a SUBSTRING --
    handing a draft lookup the camp_sessions record and turning every create
    into an update of the weekend itself.
    """
    return "session_type" in query_filter and "cm_id = 1000001" in query_filter


def _session_lookup(**kwargs: Any) -> list[Any]:
    """Resolve the weekend; everything else reads empty, so writes create."""
    query_filter = kwargs.get("query_params", {}).get("filter", "")
    if _is_session_lookup(query_filter):
        return [
            _rec(
                id="sess_1",
                cm_id=1000001,
                name="Family Camp 1",
                session_type="family",
                start_date="",
                end_date="",
                sort_order=1,
            )
        ]
    return []


def _board_reads(**kwargs: Any) -> list[Any]:
    """`_session_lookup`, plus the two cabins and the one placement a swap needs to have anything to do."""
    query = kwargs.get("query_params", {})
    if query.get("filter") == "year = 2026" and query.get("expand") == "area":
        return [_rec(id=uid, name=uid, parent_unit="", is_container=False) for uid in ("u1", "u2")]
    if 'scenario = "scn_1"' in query.get("filter", "") and query.get("expand") == "units":
        return [_rec(id="draft000000001", units=["u1"])]
    return _session_lookup(**kwargs)


def _write_client(user: AuthUser, mock_pb: MagicMock) -> TestClient:
    mock_pb.collection.return_value.get_full_list.side_effect = _board_reads
    mock_pb.http_client.request.return_value = httpx.Response(200, json=[{"status": 200, "body": {}}])
    mock_pb.collection.return_value.create.return_value = _rec(id="new_1")
    mock_pb.collection.return_value.update.return_value = _rec(id="existing_1")
    # An EMPTY scenario, which is what the copy endpoint requires. Left as a
    # bare MagicMock this reads as 1 -- MagicMock implements __int__ -- and
    # every copy would refuse with a 409 for a scenario holding nothing.
    mock_pb.collection.return_value.get_list.return_value = _rec(total_items=0)
    # find_push_event uses get_one, not get_full_list -- an untouched-changes
    # ledger row, not yet unpushed, so unpush's generic run is a trivial
    # replay of nothing rather than a 404 (no row) or a 409 (already
    # unpushed) that no other row in this table would produce.
    #
    # year/session_cm_id MUST match the table row's own query params
    # (2026/1000001) -- `unpush` now refuses a push id whose ledger row names
    # a DIFFERENT weekend (kindred#2477 final review, Important #5) with the
    # same PushNotFoundError -> 404 a missing row produces, and a bare
    # MagicMock's auto-vivified `.year`/`.session_cm_id` never equal the real
    # ints, which read as exactly that mismatch.
    mock_pb.collection.return_value.get_one.return_value = _rec(
        id="push10000000000", year=2026, session_cm_id=1000001, changes=[], unpushed_at=""
    )
    return TestClient(_build_app(user, mock_pb))


class TestWriteEndpointsRequireBunkingManage:
    """The fetchWithAuth-shaped auth contract.

    The frontend reaches these through `fetchWithAuth` from `useApiWithAuth()`,
    which attaches the PocketBase JWT from localStorage -- a raw `fetch` would
    silently 401. These assert the other half: that the endpoint actually
    checks, rather than trusting the collection rules underneath. Both layers
    are wanted, because the API writes to PocketBase with its own credentials
    and the collection rule never sees the caller.
    """

    @pytest.mark.parametrize(("verb", "path", "body"), [(v, p, b) for v, _, p, b in WRITE_ENDPOINTS])
    def test_a_user_without_the_permission_is_refused(
        self, mock_pb: MagicMock, verb: str, path: str, body: dict[str, Any]
    ) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_plain_user(), mock_pb)
            response = client.request(verb, path, json=body)

        assert response.status_code == 403, f"{verb} {path} did not refuse a user without bunking.manage"
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    @pytest.mark.parametrize(("verb", "path", "body"), [(v, p, b) for v, _, p, b in WRITE_ENDPOINTS])
    def test_bunking_staff_are_allowed(self, mock_pb: MagicMock, verb: str, path: str, body: dict[str, Any]) -> None:
        """Non-admin staff place families. That is the whole draft split."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.request(verb, path, json=body)

        assert response.status_code < 400, f"{verb} {path} refused bunking staff: {response.text}"

    def test_every_write_route_is_covered_by_the_table_above(self, mock_pb: MagicMock) -> None:
        """A new write endpoint must not be able to ship ungated.

        Without this, adding a POST route and forgetting `require_permission`
        passes every test in this file -- the table is only as good as its
        completeness, so the completeness is asserted rather than assumed.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            from api.routers.lodging import router

        declared = {(verb, template) for verb, template, _, _ in WRITE_ENDPOINTS}
        # getattr for both: `routes` is typed as list[BaseRoute], which declares
        # neither `path` nor `methods` -- those live on the APIRoute subclass,
        # and a Mount or WebSocketRoute would have one without the other.
        actual = {
            (method, str(getattr(route, "path", "")))
            for route in router.routes
            for method in getattr(route, "methods", set())
            if method in {"POST", "PUT", "PATCH", "DELETE"}
        }
        assert actual == declared, f"write routes not covered by the auth-contract table: {actual ^ declared}"

    @pytest.mark.parametrize(("verb", "template", "body"), [(v, t, b) for v, t, _, b in WRITE_ENDPOINTS])
    def test_every_table_body_names_only_fields_its_model_declares(
        self, verb: str, template: str, body: dict[str, Any]
    ) -> None:
        """A stale key here degrades the request instead of failing it.

        Pydantic IGNORES unknown keys, so a field deleted from a model lingers
        in this table silently. That is not theoretical: the availability row
        carried `scenario` and `state` after 1500000135 removed both, and
        because the leftovers dropped rather than 422'd, `family_available`
        stayed at its `None` default -- turning the row into a CLEAR-the-
        override no-op. `test_bunking_staff_are_allowed` still passed, because
        a no-op answers 200, so the permission gate looked covered for a write
        that never happened.
        """
        declared = set(WRITE_MODELS[(verb, template)].model_fields)
        assert set(body) <= declared, (
            f"{verb} {template} sends fields its model does not declare: {set(body) - declared}"
        )


class TestSwapWrites:
    BODY: ClassVar[dict[str, Any]] = {
        "year": 2026,
        "session_cm_id": 1000001,
        "scenario": "scn_1",
        "unit_id": "u1",
        "with_unit_id": "u2",
    }

    def test_the_two_spaces_are_saved_in_one_batch(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post("/api/lodging/swap", json=self.BODY)

        assert (response.status_code, response.json()) == (200, {"moved": 1})
        (sent,) = mock_pb.http_client.request.call_args_list
        assert sent.args[0] == "POST"
        assert sent.args[1].endswith("/api/batch")
        assert json.loads(sent.kwargs["content"]) == {
            "requests": [
                {
                    "method": "PATCH",
                    "url": "/api/collections/lodging_assignments_draft/records/draft000000001",
                    "body": {"units": ["u2"], "source": "staff_manual", "staff_touched": True},
                }
            ]
        }

    def test_a_refusal_says_why(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post("/api/lodging/swap", json={**self.BODY, "with_unit_id": "gone"})

        assert response.status_code == 409
        assert "Reload the board" in response.json()["detail"]
        mock_pb.http_client.request.assert_not_called()

    def test_an_unknown_weekend_is_a_404(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post("/api/lodging/swap", json={**self.BODY, "session_cm_id": 1000009})

        assert response.status_code == 404
        assert response.json()["detail"] == "This weekend was not found for year 2026."


class TestPlacementWrites:
    def test_a_new_placement_creates_a_draft_row(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1"],
                },
            )

        assert response.status_code == 200
        mock_pb.collection.assert_any_call("lodging_assignments_draft")
        payload = mock_pb.collection.return_value.create.call_args[0][0]
        assert payload["scenario"] == "scn_1"
        assert payload["household_cm_id"] == 2000001
        assert payload["units"] == ["u1"]
        # session_cm_id is REQUIRED on the draft (1500000124's rule, carried
        # onto the twin): a row without it cannot survive its session being
        # recreated in a later year.
        assert payload["session_cm_id"] == 1000001
        assert payload["session"] == "sess_1"

    def test_an_existing_placement_is_updated_not_duplicated(self, mock_pb: MagicMock) -> None:
        """The draft's unique index would reject the second row anyway; this
        asserts we never ask it to."""

        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'scenario = "scn_1"' in query_filter:
                return [_rec(id="draft_1")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u2"],
                },
            )

        assert response.status_code == 200
        assert mock_pb.collection.return_value.create.call_count == 0
        assert mock_pb.collection.return_value.update.call_args[0][0] == "draft_1"

    def test_a_placement_with_no_target_is_refused(self, mock_pb: MagicMock) -> None:
        """kindred#1974 retired the tombstone: unplacing is the DELETE.

        With no fall-through to the mirror, a row naming no unit renders
        exactly as no row at all does, so accepting one would be a second
        spelling of a state that already has one. 422 at the edge keeps the
        write layer total -- a row exists iff the party is placed.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": [],
                },
            )

        assert response.status_code == 422
        mock_pb.collection.return_value.create.assert_not_called()

    def test_deleting_a_placement_unplaces_the_party(self, mock_pb: MagicMock) -> None:
        """DELETE removes the row, and under replace semantics that IS the
        unplaced state -- there is nothing underneath for it to fall back to."""

        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'scenario = "scn_1"' in query_filter:
                return [_rec(id="draft_1")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            response = client.request(
                "DELETE",
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                },
            )

        assert response.status_code == 200
        mock_pb.collection.return_value.delete.assert_called_once_with("draft_1")

    def test_a_placement_delete_race_is_not_an_error(self, mock_pb: MagicMock) -> None:
        """The row is found, then vanishes before the delete lands.

        Two staff clearing the same placement, or a double-click: the find
        above sees the row, but by the time the delete reaches PocketBase
        another caller has already removed it and PB answers 404. Left alone
        that is a bare ClientResponseError into the catch-all handler in
        api/main.py -- a 500 for a clear the board is entitled to make. This
        is idempotent for the same reason the no-row case already is: a 404
        here means the same thing "the row was never there" does.
        """

        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'scenario = "scn_1"' in query_filter:
                return [_rec(id="draft_1")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            mock_pb.collection.return_value.delete.side_effect = ClientResponseError(
                "not found", status=404, data={}, url="", is_abort=False, original_error=None
            )
            response = client.request(
                "DELETE",
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                },
            )

        assert response.status_code == 200, response.text
        assert response.json()["deleted"] is False
        # The id IS known here -- the find above returned it -- so it is
        # reported. Only the row-never-existed case has no id to give, and that
        # case must stay distinguishable from this one.
        assert response.json()["record_id"] == "draft_1"

    def test_a_placement_delete_failure_that_is_not_a_race_still_errors(self, mock_pb: MagicMock) -> None:
        """Only "already gone" is swallowed. A 403 or a 500 from PocketBase is
        a real failure and must not be reported to the board as a clean no-op."""

        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'scenario = "scn_1"' in query_filter:
                return [_rec(id="draft_1")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            mock_pb.collection.return_value.delete.side_effect = ClientResponseError(
                "forbidden", status=403, data={}, url="", is_abort=False, original_error=None
            )
            response = client.request(
                "DELETE",
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                },
            )

        # Pinned, not `>= 400`: a 500 would also satisfy that, and a 500 is the
        # precise outcome the idempotency change is supposed to rule out.
        assert response.status_code == 403

    def test_a_write_without_a_scenario_is_refused(self, mock_pb: MagicMock) -> None:
        """No scenario is the read-only CampMinder mirror, for everyone.

        Summer encodes the same rule -- ScenarioContext's isProductionMode
        disables every drop target. Accepting a scenario-less write here would
        be the one path around it.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1"],
                },
            )

        assert response.status_code == 422

    def test_a_placement_naming_neither_grain_is_refused(self, mock_pb: MagicMock) -> None:
        """Exactly one grain, or the row keys on nothing and the unique index
        cannot dedupe it."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements",
                json={"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1", "unit_ids": ["u1"]},
            )

        assert response.status_code == 422

    def test_a_placement_naming_both_grains_is_refused(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "person_cm_id": 1000001,
                    "unit_ids": ["u1"],
                },
            )

        assert response.status_code == 422

    def test_a_placement_naming_the_same_unit_twice_is_refused(self, mock_pb: MagicMock) -> None:
        """Distinct from the completeness rule removed in #1903 (see the
        deleted MergeWriteRequest._members_are_distinct, kindred history).

        `["u1", "u1"]` is a two-member placement to Pydantic and a one-member
        placement to a PocketBase relation field, which may collapse the
        duplicate on save. Post-collapse, `unit_ids` is the only way to build
        a multi-room slot, so a silently-collapsed duplicate does not just
        shrink the set -- it turns a merged-slot request into a plain one and
        still returns 200.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1", "u1"],
                },
            )

        assert response.status_code == 422

    def test_a_placement_over_the_unit_cap_is_refused(self, mock_pb: MagicMock) -> None:
        """21 units exceeds the field's own maxSelect of 20
        (1500000134_lodging_units_relation.js). Refusing here names the cap
        instead of surfacing a PocketBase validation error -- and on the
        update path that PocketBase error is unguarded and would otherwise
        escape as a 500 (lodging_write_service.py)."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": [f"u{i}" for i in range(21)],
                },
            )

        assert response.status_code == 422

    def test_losing_the_upsert_race_updates_instead_of_500ing(self, mock_pb: MagicMock) -> None:
        """Two staff dragging the same family at the same moment.

        Both find no draft row, both create, and the partial unique index
        rejects the loser. Left alone that is a bare ClientResponseError into
        the catch-all handler in api/main.py -- a 500 for a placement the board
        is entitled to make. The row the winner just wrote is exactly what this
        call wanted to write, so the loser adopts it and updates.
        """
        reads: list[list[Any]] = [[], [_rec(id="draft_raced")]]

        def staged(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return _session_lookup(**kwargs)
            return reads.pop(0) if reads else []

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = staged
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "unique constraint", status=400, data={}, url="", is_abort=False, original_error=None
            )
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1"],
                },
            )

        assert response.status_code == 200, response.text
        mock_pb.collection.return_value.update.assert_called_once()
        assert mock_pb.collection.return_value.update.call_args[0][0] == "draft_raced"

    def test_a_create_failure_that_is_not_a_race_still_errors(self, mock_pb: MagicMock) -> None:
        """The retry is for a lost race, not a blanket swallow.

        If the re-read still finds no row, the create failed for some other
        reason and the caller must hear about it with the upstream status
        rather than a 200 reporting a placement that does not exist.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "boom", status=400, data={}, url="", is_abort=False, original_error=None
            )
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1"],
                },
            )

        assert response.status_code == 400
        mock_pb.collection.return_value.update.assert_not_called()

    def test_a_failed_re_read_after_a_lost_placement_race_keeps_its_status(self, mock_pb: MagicMock) -> None:
        """The recovery races too.

        The create loses the race, and then the re-read that decides whether it
        raced fails on its own -- PocketBase refuses it, or goes down between
        the two calls. That call is inside the except block, so leaving it
        unwrapped puts a bare ClientResponseError into the catch-all handler in
        api/main.py: a 500, which is the precise outcome this whole guard
        exists to remove. The retry's own failures go through pb_error_to_http
        exactly as the create's do.
        """
        reads: list[list[Any]] = [[]]

        def staged(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return _session_lookup(**kwargs)
            if reads:
                return reads.pop(0)
            raise ClientResponseError("forbidden", status=403, data={}, url="", is_abort=False, original_error=None)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = staged
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "unique constraint", status=400, data={}, url="", is_abort=False, original_error=None
            )
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1"],
                },
            )

        # Pinned, not `>= 400`: a 500 would also satisfy that, and a 500 is the
        # exact thing this guard rules out.
        assert response.status_code == 403

    def test_a_failed_update_after_a_lost_placement_race_keeps_its_status(self, mock_pb: MagicMock) -> None:
        """The winner's row is found, then the update onto it fails.

        The narrowest window of the three: the create lost, the re-read found
        the winner's row, and the update failed anyway -- the winner deleted it
        again, or PocketBase refused. Unwrapped that is the same bare 500.
        """
        reads: list[list[Any]] = [[], [_rec(id="draft_raced")]]

        def staged(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return _session_lookup(**kwargs)
            return reads.pop(0) if reads else []

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = staged
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "unique constraint", status=400, data={}, url="", is_abort=False, original_error=None
            )
            mock_pb.collection.return_value.update.side_effect = ClientResponseError(
                "forbidden", status=403, data={}, url="", is_abort=False, original_error=None
            )
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1"],
                },
            )

        assert response.status_code == 403

    def test_an_unknown_weekend_is_404_not_500(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = lambda **_: []
            response = client.post(
                "/api/lodging/placements",
                json={
                    "year": 2026,
                    "session_cm_id": 9999999,
                    "scenario": "scn_1",
                    "household_cm_id": 2000001,
                    "unit_ids": ["u1"],
                },
            )

        assert response.status_code == 404


class TestCopyFromMirror:
    """POST /placements/copy — the seed step replace semantics create.

    A scenario now starts EMPTY (kindred#1974), so this is what makes a new
    one usable. Summer seeds the same way, inside `POST /api/scenarios`; that
    endpoint copies `bunk_assignments` and returns zero rows for a weekend
    session, which is why this exists separately rather than being reused.
    """

    @staticmethod
    def _mirror_reads(**kwargs: Any) -> list[Any]:
        """The synced placements, and nothing else.

        KEYED ON `expand`, not on the filter alone, and it has to be: the seed
        also reads `lodging_write_ins` (kindred#2382 PR 3) and that read's
        filter is byte-identical to `fetch_assignments`' -- same weekend, same
        year. One `mock_pb.collection.return_value` serves every collection
        here, so a filter-only match would hand a placement row back as a
        write-in and the seed would copy it into the draft occupancy table.
        `expand: "units"` is what only the placement read asks for.

        `_mirror_write_in_reads` below is the same trick from the other side,
        for the test that exercises the write-in half.
        """
        params = kwargs.get("query_params", {})
        query_filter = params.get("filter", "")
        if "session_cm_id = 1000001" in query_filter and params.get("expand") == "units":
            return [
                _rec(
                    id="assign_1",
                    household_cm_id=2000001,
                    person_cm_id=0,
                    units=["u1"],
                    source="campminder_sync",
                    expand={"units": [_rec(id="u1", code="ridge-a", name="Ridge A")]},
                )
            ]
        return _session_lookup(**kwargs)

    @staticmethod
    def _mirror_write_in_reads(**kwargs: Any) -> list[Any]:
        """One LIVE write-in and no placements -- the mirror image of the above.

        Fictional occupant: a production write-in names a real family or a real
        staff member.
        """
        params = kwargs.get("query_params", {})
        query_filter = params.get("filter", "")
        if "session_cm_id = 1000001" in query_filter and params.get("expand") != "units":
            return [_rec(id="wi_1", unit="u1", occupant_name="Olivia Chen", note="Paper registration")]
        return _session_lookup(**kwargs)

    def test_copying_seeds_the_scenario_from_the_synced_placements(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = self._mirror_reads
            response = client.post(
                "/api/lodging/placements/copy",
                json={"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"},
            )

        assert response.status_code == 200, response.text
        assert response.json() == {"copied": 1, "skipped": 0}
        mock_pb.collection.assert_any_call("lodging_assignments_draft")
        payload = mock_pb.collection.return_value.create.call_args[0][0]
        assert payload["scenario"] == "scn_1"
        assert payload["units"] == ["u1"]
        assert payload["household_cm_id"] == 2000001

    def test_the_seed_also_carries_the_live_boards_write_ins_into_the_scenario(self, mock_pb: MagicMock) -> None:
        """Owner ruling, 2026-08-16, asserted at the endpoint rather than only in the service.

        A scenario's write-ins REPLACE the live ones on read (kindred#2382),
        so a scenario seeded without them shows every written-into cabin as
        OPEN -- and kindred#2247's placement gate reads exactly that, so it
        would offer a room the live board records as occupied. The split
        creates that failure mode; this copy closes it.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = self._mirror_write_in_reads
            response = client.post(
                "/api/lodging/placements/copy",
                json={"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"},
            )

        assert response.status_code == 200, response.text
        mock_pb.collection.assert_any_call("lodging_write_ins_draft")
        payload = mock_pb.collection.return_value.create.call_args[0][0]
        assert payload["scenario"] == "scn_1"
        assert payload["unit"] == "u1"
        assert payload["occupant_name"] == "Olivia Chen"
        assert payload["note"] == "Paper registration"
        assert payload["session_cm_id"] == 1000001
        assert payload["year"] == 2026

    def test_copying_into_a_worked_scenario_is_a_409(self, mock_pb: MagicMock) -> None:
        """Refused, not merged: a second copy would overwrite the placements
        staff made and re-place every party they unplaced, since unplacing is
        now the absence of a row."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = self._mirror_reads
            mock_pb.collection.return_value.get_list.return_value = _rec(total_items=4)
            response = client.post(
                "/api/lodging/placements/copy",
                json={"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"},
            )

        assert response.status_code == 409
        mock_pb.collection.return_value.create.assert_not_called()

    def test_losing_the_seeding_race_is_a_409_not_a_400(self, mock_pb: MagicMock) -> None:
        """Two staff seeding at once, or one double-click.

        Both read an empty scenario, both start creating, and the draft's
        unique index rejects the loser. Left alone `pb_error_to_http` answers
        400 — a different status for the same "somebody already seeded this"
        the up-front check answers with a 409.
        """
        counts: list[Any] = [_rec(total_items=0), _rec(total_items=5)]

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = self._mirror_reads
            mock_pb.collection.return_value.get_list.side_effect = lambda *a, **k: counts.pop(0) if counts else counts
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "unique constraint", status=400, data={}, url="", is_abort=False, original_error=None
            )
            response = client.post(
                "/api/lodging/placements/copy",
                json={"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"},
            )

        assert response.status_code == 409, response.text

    def test_copying_without_a_scenario_is_refused(self, mock_pb: MagicMock) -> None:
        """The same rule every other write obeys: no scenario, no write."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.post(
                "/api/lodging/placements/copy",
                json={"year": 2026, "session_cm_id": 1000001, "scenario": ""},
            )

        assert response.status_code == 422

    def test_copying_into_an_unknown_weekend_is_404_not_500(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = lambda **_: []
            response = client.post(
                "/api/lodging/placements/copy",
                json={"year": 2026, "session_cm_id": 9999999, "scenario": "scn_1"},
            )

        assert response.status_code == 404


class TestAvailabilityWrites:
    def test_writing_somebody_in_creates_a_weekend_scoped_occupancy_row(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": False,
                    "occupant_name": "Olivia Chen",
                    "reason": "Burst pipe",
                },
            )

        assert response.status_code == 200
        # THE OCCUPANCY TABLE since kindred#2382. `family_available = false`
        # was never a role value -- it was a write-in sharing the role
        # column's boolean -- so it moved to a table of its own, where the ROW
        # is the fact and no column restates it.
        mock_pb.collection.assert_any_call("lodging_write_ins")
        payload = mock_pb.collection.return_value.create.call_args[0][0]
        assert payload["unit"] == "u1"
        assert "family_available" not in payload
        # The reason is display text and lives in the `note` COLUMN; the API
        # field is `reason`. See AvailabilityWriteRequest.
        assert payload["note"] == "Burst pipe"
        # THE LIVE BOARD, because the body named no scenario. That table has no
        # scenario column at all -- the live board is a scope in its own right
        # rather than the absence of one, so blank is a real answer here and
        # not a missing value.
        assert "scenario" not in payload
        assert "state" not in payload

    def test_a_rename_whose_previous_occupant_is_gone_is_a_409(self, mock_pb: MagicMock) -> None:
        """kindred#2583 step 4. `previous_occupant_name` is a compare-and-swap,
        and a failed swap is a CONFLICT rather than a create.

        The generic mock answers every non-session read with `[]`, so the row
        this edit was opened against is not there -- which is exactly the
        state a second staff member removing it produces. A create here would
        be the two-rows-from-one-rename failure the field exists to prevent,
        and once step 8 narrows the index it would SUCCEED, silently.

        409 rather than 404: the request is well formed and the weekend
        resolves; what has moved is the row underneath it, which is the same
        reading `/placements/copy` and `unpush` already give a 409.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": False,
                    "occupant_name": "Olivia Reyes",
                    "previous_occupant_name": "Olivia Chen",
                    "reason": "",
                },
            )

        assert response.status_code == 409
        # The message IS the client's whole conflict handling -- a toast
        # telling staff the row moved and to reopen the card. There is no
        # merge dialog and no retry flow, deliberately (owner, 2026-08-29).
        assert "Olivia Chen" in response.json()["detail"]
        mock_pb.collection.return_value.create.assert_not_called()

    def test_a_release_may_not_carry_a_previous_occupant(self, mock_pb: MagicMock) -> None:
        """422 at the model, not a silently ignored field: `lodging_availability`
        has no occupant column to resolve a swap against."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": True,
                    "occupant_name": "",
                    "previous_occupant_name": "Olivia Chen",
                    "reason": "",
                },
            )

        assert response.status_code == 422

    def test_writing_somebody_in_from_a_scenario_creates_a_draft_occupancy_row(self, mock_pb: MagicMock) -> None:
        """kindred#2382 PR 4: the write follows the board staff are looking at.

        PR 3 made a scenario's write-ins REPLACE the live ones on read. With no
        scenario on the write, a write-in recorded inside a scenario landed
        live and that scenario's own read replaced it away -- so the staff
        member did not see it on the board they had just made it on.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "unit_id": "u1",
                    "family_available": False,
                    "occupant_name": "Emma Johnson",
                },
            )

        assert response.status_code == 200
        mock_pb.collection.assert_any_call("lodging_write_ins_draft")
        payload = mock_pb.collection.return_value.create.call_args[0][0]
        assert payload["scenario"] == "scn_1"
        assert payload["unit"] == "u1"
        assert payload["occupant_name"] == "Emma Johnson"
        assert "family_available" not in payload

    def test_a_release_from_a_scenario_is_still_a_weekend_fact(self, mock_pb: MagicMock) -> None:
        """The ROLE half ignores `scenario`, and that is the owner's ruling.

        staff<->family role is "a known 'were moving staff to X for weekend
        Y'", not a modelling choice, so `lodging_availability` has no scenario
        column and a release made from inside a plan still writes the weekend.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "unit_id": "u1",
                    "family_available": True,
                    "reason": "Director away",
                },
            )

        assert response.status_code == 200
        mock_pb.collection.assert_any_call("lodging_availability")
        payload = mock_pb.collection.return_value.create.call_args[0][0]
        assert payload["family_available"] is True
        assert "scenario" not in payload

    def test_a_non_boolean_availability_is_refused(self, mock_pb: MagicMock) -> None:
        """The three-value enum is gone, so the edge validation is the bool.

        This replaces the old unknown-state check. `state` used to be pinned to
        the migration's select list here so a bad value failed at the edge with
        a 422 rather than at save time in production; the column is a bool now
        and the same argument applies to it.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": "reserved_for_the_dog",
                },
            )

        assert response.status_code == 422

    def test_a_write_is_accepted_with_no_scenario_at_all(self, mock_pb: MagicMock) -> None:
        """The endpoint was UNCALLABLE, and this is the test that says so.

        `AvailabilityWriteRequest` extended `ScenarioWriteRequest`, where
        `scenario` is `min_length=1`, so a body without one was a 422 -- and
        the live board, which is where staff evaluate, had no id to supply.
        That is a large part of why the table still holds zero rows. The field
        is back since kindred#2382 PR 4, OPTIONAL, and this test is what stops
        it being tightened again.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={"year": 2026, "session_cm_id": 1000001, "unit_id": "u1", "family_available": True},
            )

        assert response.status_code == 200, response.text

    def test_clearing_the_override_deletes_the_row_in_both_tables(self, mock_pb: MagicMock) -> None:
        """Back to whatever the unit's ROLE says, which is not the same as
        writing an override that happens to agree with it.

        TWO tables since kindred#2382 -- the staff<->family role in
        `lodging_availability`, the occupancy in `lodging_write_ins` -- so a
        clear has to reach both or it silently does nothing to whichever fact
        it missed. This fixture hands every collection the same row, so the two
        deletes name the same id; what is pinned here is that BOTH tables are
        addressed and BOTH are cleared."""

        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'unit = "u1"' in query_filter:
                return [_rec(id="avail_1")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": None,
                },
            )

        assert response.status_code == 200
        mock_pb.collection.assert_any_call("lodging_write_ins")
        mock_pb.collection.assert_any_call("lodging_availability")
        assert mock_pb.collection.return_value.delete.call_args_list == [call("avail_1"), call("avail_1")]

    def test_an_availability_delete_race_is_not_an_error(self, mock_pb: MagicMock) -> None:
        """The override is found, then vanishes before the delete lands.

        Same race as the placement clear above, on `idx_lodging_avail_unique`
        instead of the draft's index: the find sees the row, but another
        caller removes it before this delete reaches PocketBase, which answers
        404. Left alone that is a bare ClientResponseError into the catch-all
        handler in api/main.py -- a 500 for a release the board is entitled to
        make. A 404 here means the same thing the no-row case already does.
        """

        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'unit = "u1"' in query_filter:
                return [_rec(id="avail_1")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            mock_pb.collection.return_value.delete.side_effect = ClientResponseError(
                "not found", status=404, data={}, url="", is_abort=False, original_error=None
            )
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": None,
                },
            )

        assert response.status_code == 200, response.text
        assert response.json()["deleted"] is False
        # Same as the placement clear above: the find returned the id, so the
        # response carries it rather than reading like the no-row case.
        assert response.json()["record_id"] == "avail_1"

    def test_an_availability_delete_failure_that_is_not_a_race_still_errors(self, mock_pb: MagicMock) -> None:
        """Only "already gone" is swallowed. A 403 or a 500 from PocketBase is
        a real failure and must not be reported to the board as a clean no-op."""

        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'unit = "u1"' in query_filter:
                return [_rec(id="avail_1")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            mock_pb.collection.return_value.delete.side_effect = ClientResponseError(
                "forbidden", status=403, data={}, url="", is_abort=False, original_error=None
            )
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": None,
                },
            )

        # Pinned, not `>= 400`: a 500 would also satisfy that, and a 500 is the
        # precise outcome the idempotency change is supposed to rule out.
        assert response.status_code == 403

    def test_losing_the_availability_upsert_race_updates_instead_of_500ing(self, mock_pb: MagicMock) -> None:
        """Two staff writing into the same unit for one weekend at the same
        moment.

        `idx_lodging_write_in_unique` is UNIQUE on (session_cm_id, year, unit),
        as 1500000161 declared it -- exactly the race `place_party` guards on
        the draft's own partial unique index. Both staff find no row, both
        create, and the index rejects the loser. Left alone that is a bare
        ClientResponseError into the catch-all handler in api/main.py -- a 500
        for a write-in the board is entitled to make. The row the winner just
        wrote is exactly what this call wanted to write, so the loser adopts it
        and updates.

        THREE staged reads, not two, since kindred#2382 split the table:
        `set_availability` looks up BOTH facts -- the role row and the
        occupancy row -- before it writes either, and only the THIRD read is
        the recovery's own re-read. Staged two-deep this test went vacuous
        rather than red: the winner's row was consumed as `existing_write_in`,
        the upsert took its plain update branch, and the create that has to
        lose the race never ran. Measured -- deleting the whole recovery block
        from `_upsert_row` left it green. `create.assert_called_once()` below
        is what stops that happening silently a second time.
        """
        reads: list[list[Any]] = [[], [], [_rec(id="write_in_raced")]]

        def staged(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return _session_lookup(**kwargs)
            return reads.pop(0) if reads else []

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = staged
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "unique constraint", status=400, data={}, url="", is_abort=False, original_error=None
            )
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": False,
                    "occupant_name": "Olivia Chen",
                    "reason": "Burst pipe",
                },
            )

        assert response.status_code == 200, response.text
        # The race really happened: the create ran, lost, and the recovery
        # adopted the winner. Without this the test passes on the ordinary
        # "row already there, update it" path, which guards nothing.
        mock_pb.collection.return_value.create.assert_called_once()
        mock_pb.collection.return_value.update.assert_called_once()
        assert mock_pb.collection.return_value.update.call_args[0][0] == "write_in_raced"

    def test_an_availability_create_failure_that_is_not_a_race_still_errors(self, mock_pb: MagicMock) -> None:
        """The retry is for a lost race, not a blanket swallow.

        If the re-read still finds no row, the create failed for some other
        reason and the caller must hear about it with the upstream status
        rather than a 200 reporting a reservation that does not exist.
        """
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "boom", status=400, data={}, url="", is_abort=False, original_error=None
            )
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": False,
                    "occupant_name": "Olivia Chen",
                    "reason": "Burst pipe",
                },
            )

        assert response.status_code == 400
        mock_pb.collection.return_value.update.assert_not_called()

    def test_a_failed_re_read_after_a_lost_availability_race_keeps_its_status(self, mock_pb: MagicMock) -> None:
        """The recovery races too, exactly as the placement upsert's does.

        The create loses to `idx_lodging_avail_unique`, then the re-read that
        decides whether it raced fails on its own. That call lives inside the
        except block, so unwrapped it is a bare ClientResponseError into the
        catch-all handler in api/main.py -- a 500, the outcome this guard is
        for.
        """
        # TWO empty reads, not one: `set_availability` looks up BOTH facts --
        # the role row and the occupancy row -- before it writes either
        # (kindred#2382). The next read is the recovery's own re-read, and that
        # is the one this test makes fail.
        reads: list[list[Any]] = [[], []]

        def staged(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return _session_lookup(**kwargs)
            if reads:
                return reads.pop(0)
            raise ClientResponseError("forbidden", status=403, data={}, url="", is_abort=False, original_error=None)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = staged
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "unique constraint", status=400, data={}, url="", is_abort=False, original_error=None
            )
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": False,
                    "occupant_name": "Olivia Chen",
                    "reason": "Burst pipe",
                },
            )

        # Pinned, not `>= 400`: a 500 would also satisfy that, and a 500 is the
        # exact thing this guard rules out.
        assert response.status_code == 403

    def test_a_failed_update_after_a_lost_availability_race_keeps_its_status(self, mock_pb: MagicMock) -> None:
        """The winner's row is found, then the update onto it fails.

        Three staged reads for the reason the test above spells out: the role
        lookup, the occupancy lookup, then the recovery's re-read.
        """
        reads: list[list[Any]] = [[], [], [_rec(id="write_in_raced")]]

        def staged(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if _is_session_lookup(query_filter):
                return _session_lookup(**kwargs)
            return reads.pop(0) if reads else []

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = staged
            mock_pb.collection.return_value.create.side_effect = ClientResponseError(
                "unique constraint", status=400, data={}, url="", is_abort=False, original_error=None
            )
            mock_pb.collection.return_value.update.side_effect = ClientResponseError(
                "forbidden", status=403, data={}, url="", is_abort=False, original_error=None
            )
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": False,
                    "occupant_name": "Olivia Chen",
                    "reason": "Burst pipe",
                },
            )

        assert response.status_code == 403
        # Same guard as the sibling above: the recovery path must actually
        # have been walked, not skipped by a lookup that answered too early.
        mock_pb.collection.return_value.create.assert_called_once()


class TestTheRowAddressedWriteInDelete:
    """`DELETE /api/lodging/write-ins` (kindred#2583 step 7).

    "Take Chen out of the shared cabin and leave Johnson where she is." The verb that
    exists today -- `family_available: null` -- clears the whole unit, which
    is right when a cabin holds one occupant and unacceptably broad when it
    holds two.

    A body-carrying DELETE on the collection, following
    `DELETE /api/lodging/placements`: the row is identified by values the
    client already has (weekend, year, scenario, unit, occupant) and none of
    them is a resource id it holds.

    ⚠️ OQ-8. The spec marks this "verify against staff expectation before
    building". It is the recommended shape and stays cheap to revise while
    the feature is dark behind the unique index.
    """

    def test_the_addressed_row_is_deleted(self, mock_pb: MagicMock) -> None:
        def reads(**kwargs: Any) -> list[Any]:
            query_filter = kwargs.get("query_params", {}).get("filter", "")
            if 'occupant_name = "Olivia Chen"' in query_filter:
                return [_rec(id="wi_chen")]
            return _session_lookup(**kwargs)

        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = reads
            response = client.request(
                "DELETE",
                "/api/lodging/write-ins",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "occupant_name": "Olivia Chen",
                },
            )

        assert response.status_code == 200, response.text
        mock_pb.collection.assert_any_call("lodging_write_ins")
        mock_pb.collection.return_value.delete.assert_called_once_with("wi_chen")
        assert response.json() == {"record_id": "wi_chen", "deleted": True}

    def test_the_role_row_is_not_touched(self, mock_pb: MagicMock) -> None:
        """Removing one occupant says nothing about the cabin's staff<->family
        role. Only `family_available: null` clears both."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.request(
                "DELETE",
                "/api/lodging/write-ins",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "occupant_name": "Olivia Chen",
                },
            )

        assert response.status_code == 200, response.text
        assert call("lodging_availability") not in mock_pb.collection.call_args_list

    def test_a_scenario_addresses_the_draft_table(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.request(
                "DELETE",
                "/api/lodging/write-ins",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "scenario": "scn_1",
                    "unit_id": "u1",
                    "occupant_name": "Olivia Chen",
                },
            )

        assert response.status_code == 200, response.text
        mock_pb.collection.assert_any_call("lodging_write_ins_draft")
        assert call("lodging_write_ins") not in mock_pb.collection.call_args_list

    def test_removing_an_occupant_who_is_not_there_is_not_an_error(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.request(
                "DELETE",
                "/api/lodging/write-ins",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "occupant_name": "Olivia Chen",
                },
            )

        assert response.status_code == 200, response.text
        assert response.json()["deleted"] is False

    def test_an_unknown_weekend_is_404_not_a_quiet_no_op(self, mock_pb: MagicMock) -> None:
        """Every other outcome here answers 200, so an unresolvable weekend
        has to be told apart from "there was nothing to remove"."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            mock_pb.collection.return_value.get_full_list.side_effect = lambda **_: []
            response = client.request(
                "DELETE",
                "/api/lodging/write-ins",
                json={
                    "year": 2026,
                    "session_cm_id": 9999999,
                    "unit_id": "u1",
                    "occupant_name": "Olivia Chen",
                },
            )

        assert response.status_code == 404, response.text

    def test_a_blank_occupant_is_refused(self, mock_pb: MagicMock) -> None:
        """A blank name addresses nothing. `family_available: null` is the
        verb that names no occupant."""
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.request(
                "DELETE",
                "/api/lodging/write-ins",
                json={"year": 2026, "session_cm_id": 1000001, "unit_id": "u1", "occupant_name": ""},
            )

        assert response.status_code == 422


class TestAnOccupancyWriteMustNameItsOccupant:
    """kindred#2583 step 6's sub-task: a blank name is refused on the STAFF
    write path, and only there.

    Under Design B `(unit, occupant_name)` is the address, so a blank-named
    row is unaddressable by the edit and by the delete alike, and two of them
    on one unit collide under the narrowed index. The ingest-shaped writers
    never build one of these requests, so the requirement lands where a human
    is typing and nowhere else.
    """

    def test_writing_somebody_in_without_a_name_is_refused(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={
                    "year": 2026,
                    "session_cm_id": 1000001,
                    "unit_id": "u1",
                    "family_available": False,
                    "reason": "Burst pipe",
                },
            )

        assert response.status_code == 422
        mock_pb.collection.return_value.create.assert_not_called()

    def test_a_release_still_needs_no_name(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={"year": 2026, "session_cm_id": 1000001, "unit_id": "u1", "family_available": True},
            )

        assert response.status_code == 200, response.text

    def test_a_clear_still_needs_no_name(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            client = _write_client(_manage_user(), mock_pb)
            response = client.put(
                "/api/lodging/availability",
                json={"year": 2026, "session_cm_id": 1000001, "unit_id": "u1", "family_available": None},
            )

        assert response.status_code == 200, response.text


class TestPushPreviewEndpoint:
    """`GET /api/lodging/push/preview` (kindred#2477 Task 6).

    Service-mocked, following `TestStaffAuthoredBlocksNeedBunkingManage`'s
    pattern (`patch("api.routers.lodging.LodgingWriteService")`) rather than
    the raw-PocketBase `_write_client` fixture: classification is
    `preview_push`'s own contract, pinned by
    tests/unit/api/services/test_lodging_write_service.py, so these tests
    check the wiring -- auth gate, argument order, error mapping -- not the
    diff logic underneath it.
    """

    URL = "/api/lodging/push/preview"
    PARAMS: ClassVar[dict[str, int | str]] = {"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"}

    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_plain_user(), mock_pb)
            response = TestClient(app).get(self.URL, params=self.PARAMS)

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_bunking_staff_get_the_preview(self, mock_pb: MagicMock) -> None:
        report = PushPreviewResponse(
            year=2026, session_cm_id=1000001, scenario="scn_1", digest="digest_abc", buildings=[]
        )
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.preview_push = AsyncMock(return_value=report)
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get(self.URL, params=self.PARAMS)

        assert response.status_code == 200
        assert response.json()["digest"] == "digest_abc"
        service_cls.return_value.preview_push.assert_awaited_once_with(2026, 1000001, "scn_1")

    def test_an_unknown_weekend_is_404_not_500(self, mock_pb: MagicMock) -> None:
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.preview_push = AsyncMock(side_effect=SessionNotFoundError("no weekend 9999999"))
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get(self.URL, params={**self.PARAMS, "session_cm_id": 9999999})

        assert response.status_code == 404
        assert "9999999" in response.json()["detail"]


class TestExecutePushEndpoint:
    """`POST /api/lodging/push` (kindred#2477 Task 6). Service-mocked, same
    reasoning as `TestPushPreviewEndpoint` above."""

    URL = "/api/lodging/push"
    BODY: ClassVar[dict[str, Any]] = {
        "year": 2026,
        "session_cm_id": 1000001,
        "scenario": "scn_1",
        "digest": "digest_abc",
        "decisions": {},
    }

    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_plain_user(), mock_pb)
            response = TestClient(app).post(self.URL, json=self.BODY)

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_bunking_staff_can_execute_a_push(self, mock_pb: MagicMock) -> None:
        """Also pins the `pushed_by` adaptation: `AuthUser` has no `.id` --
        the router reads `user.email`, the same identity
        `lodging_friend_groups.py` already records a creator/editor by."""
        result = PushExecuteResponse(push_id="push10000000000", added=2, removed=1, replaced=1, kept=0, matched=0)
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.execute_push = AsyncMock(return_value=result)
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self.URL, json=self.BODY)

        assert response.status_code == 200
        assert response.json()["push_id"] == "push10000000000"
        call_args = service_cls.return_value.execute_push.await_args
        assert call_args.kwargs["pushed_by"] == "bunking@example.com"
        assert call_args.args[0].scenario == "scn_1"

    def test_a_stale_digest_is_a_409_carrying_the_fresh_report(self, mock_pb: MagicMock) -> None:
        fresh = PushPreviewResponse(
            year=2026, session_cm_id=1000001, scenario="scn_1", digest="digest_fresh", buildings=[]
        )
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.execute_push = AsyncMock(side_effect=PushDigestStaleError(fresh))
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self.URL, json=self.BODY)

        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["reason"] == "stale"
        assert detail["report"]["digest"] == "digest_fresh"

    def test_incomplete_decisions_is_a_422(self, mock_pb: MagicMock) -> None:
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.execute_push = AsyncMock(
                side_effect=PushDecisionsIncompleteError("undecided: bldg_1")
            )
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self.URL, json=self.BODY)

        assert response.status_code == 422
        assert response.json()["detail"] == "undecided: bldg_1"

    def test_an_unknown_weekend_is_404_not_500(self, mock_pb: MagicMock) -> None:
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.execute_push = AsyncMock(side_effect=SessionNotFoundError("no weekend 9999999"))
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self.URL, json={**self.BODY, "session_cm_id": 9999999})

        assert response.status_code == 404
        assert "9999999" in response.json()["detail"]


class TestUnpushEndpoint:
    """`POST /api/lodging/push/{push_id}/unpush` (kindred#2477 Task 6).
    Service-mocked, same reasoning as `TestPushPreviewEndpoint` above."""

    PARAMS: ClassVar[dict[str, int]] = {"year": 2026, "session_cm_id": 1000001}

    @staticmethod
    def _url(push_id: str = "push10000000000") -> str:
        return f"/api/lodging/push/{push_id}/unpush"

    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_plain_user(), mock_pb)
            response = TestClient(app).post(self._url(), params=self.PARAMS)

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_bunking_staff_can_unpush(self, mock_pb: MagicMock) -> None:
        result = UnpushResponse(push_id="push10000000000", restored=1, deleted=2)
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.unpush = AsyncMock(return_value=result)
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self._url(), params=self.PARAMS)

        assert response.status_code == 200
        assert response.json() == {"push_id": "push10000000000", "restored": 1, "deleted": 2}
        service_cls.return_value.unpush.assert_awaited_once_with("push10000000000", 2026, 1000001)

    def test_an_unknown_push_is_a_404(self, mock_pb: MagicMock) -> None:
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.unpush = AsyncMock(side_effect=PushNotFoundError("push10000000000"))
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self._url(), params=self.PARAMS)

        assert response.status_code == 404
        assert "push10000000000" in response.json()["detail"]

    def test_an_already_unpushed_push_is_a_409(self, mock_pb: MagicMock) -> None:
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.unpush = AsyncMock(side_effect=AlreadyUnpushedError("push10000000000"))
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self._url(), params=self.PARAMS)

        assert response.status_code == 409
        assert response.json()["detail"] == {"reason": "already_unpushed"}

    def test_drift_is_a_409_naming_the_offending_buildings(self, mock_pb: MagicMock) -> None:
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.unpush = AsyncMock(side_effect=UnpushDriftError(["Cabin A", "Cabin B"]))
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self._url(), params=self.PARAMS)

        assert response.status_code == 409
        assert response.json()["detail"] == {"reason": "drift", "buildings": ["Cabin A", "Cabin B"]}

    def test_an_unknown_weekend_is_404_not_500(self, mock_pb: MagicMock) -> None:
        """`unpush` resolves the weekend AFTER the push-found / not-already-
        unpushed / no-drift checks pass (`_resolve_session_pb_id`, called
        just before the reverting writes) -- a year/session pair that no
        longer names a weekend must still map to the router's one named 404,
        not escape uncaught into the global handler's 500."""
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingWriteService") as service_cls:
            service_cls.return_value.unpush = AsyncMock(side_effect=SessionNotFoundError("no weekend 9999999"))
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).post(self._url(), params={**self.PARAMS, "session_cm_id": 9999999})

        assert response.status_code == 404
        assert "9999999" in response.json()["detail"]


class TestScenarioCompareEndpoint:
    """`GET /api/lodging/compare` (kindred#2478 §5).

    Service-mocked for the same reason `TestPushPreviewEndpoint` is: the
    classification is `compare_placements`' contract (test_lodging_rules.py)
    and the composition is `LodgingCompareService`'s
    (test_lodging_compare_service.py). What is checked here is the wiring --
    the auth gate, the argument order, and the two error mappings.
    """

    URL = "/api/lodging/compare"
    PARAMS: ClassVar[dict[str, int | str]] = {"year": 2026, "session_cm_id": 1000001, "scenario": "scn_1"}

    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        """Same gate as `push/preview`, which also writes nothing: reviewing
        what a plan says against CampMinder is part of the same staff workflow
        placing families is."""
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_plain_user(), mock_pb)
            response = TestClient(app).get(self.URL, params=self.PARAMS)

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_bunking_staff_get_the_comparison(self, mock_pb: MagicMock) -> None:
        report = ScenarioCompareResponse(
            year=2026,
            session_cm_id=1000001,
            scenario="scn_1",
            session_name="Family Weekend One",
            counts=ScenarioCompareCounts(match=3, both_unassigned=2, conflict=1),
        )
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingCompareService") as service_cls:
            service_cls.return_value.compare_scenario = AsyncMock(return_value=report)
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get(self.URL, params=self.PARAMS)

        assert response.status_code == 200
        assert response.json()["counts"] == {
            "match": 3,
            "both_unassigned": 2,
            "conflict": 1,
            "add": 0,
            "remove": 0,
        }
        service_cls.return_value.compare_scenario.assert_awaited_once_with(2026, 1000001, "scn_1")

    def test_an_unknown_weekend_is_404_not_500(self, mock_pb: MagicMock) -> None:
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingCompareService") as service_cls:
            service_cls.return_value.compare_scenario = AsyncMock(
                side_effect=SessionNotFoundError("no weekend 9999999")
            )
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get(self.URL, params={**self.PARAMS, "session_cm_id": 9999999})

        assert response.status_code == 404
        assert "9999999" in response.json()["detail"]

    def test_the_mirror_cannot_be_compared_against_itself(self, mock_pb: MagicMock) -> None:
        """`scenario` is required and non-empty at the boundary, the same way
        `push/preview` requires it: there is no meaningful comparison of the
        mirror with the mirror."""
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_manage_user(), mock_pb)
            response = TestClient(app).get(self.URL, params={**self.PARAMS, "scenario": ""})

        assert response.status_code == 422


class TestSessionAttributionCabinNamesEndpoint:
    """`GET /api/lodging/attribution/cabin-names`: the wiring; the names are `LodgingAttributionService`'s."""

    URL = "/api/lodging/attribution/cabin-names"

    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            response = TestClient(_build_app(_plain_user(), mock_pb)).get(self.URL, params={"year": 2026})

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_bunking_staff_get_each_rows_cabins(self, mock_pb: MagicMock) -> None:
        names = SessionAttributionCabinNamesResponse(
            year=2026, rows=[SessionAttributionCabinNames(issue_id="iss_1", unit_names=["Maple Upper 1"])]
        )
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingAttributionService") as service_cls:
            service_cls.return_value.build_cabin_names = AsyncMock(return_value=names)
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get(self.URL, params={"year": 2026})

        assert response.status_code == 200
        assert response.json() == {"year": 2026, "rows": [{"issue_id": "iss_1", "unit_names": ["Maple Upper 1"]}]}
        service_cls.return_value.build_cabin_names.assert_awaited_once_with(2026)


class TestSessionAttributionConflictsEndpoint:
    """`GET /api/lodging/attribution/conflicts` (§12.8, closes no issue).

    Service-mocked for the same reason `TestPushPreviewEndpoint` and
    `TestScenarioCompareEndpoint` are: the rule is `attribution_conflicts`'
    contract (test_lodging_attribution_rules.py) and the composition is
    `LodgingAttributionService`'s (test_lodging_attribution_service.py). What
    is checked here is the wiring -- the auth gate, the argument, that BOTH
    suggestions cross the wire, and that the response is not cached.
    """

    URL = "/api/lodging/attribution/conflicts"
    PARAMS: ClassVar[dict[str, int]] = {"year": 2026}

    @staticmethod
    def _report() -> SessionAttributionConflictsResponse:
        return SessionAttributionConflictsResponse(
            year=2026,
            rows=[
                SessionAttributionConflictRow(
                    issue_id="iss_1",
                    raw_value="Maple Upper 1",
                    household_cm_id=2000001,
                    resolved_unit_codes=["maple-1"],
                    resolved_leaf_codes=["maple-1"],
                    candidates=[
                        AttributionCandidate(
                            session_cm_id=1000001,
                            verdict="conflict",
                            occupants=[
                                AttributionOccupant(kind="placement", label="The Garcia Family", leaf_code="maple-1")
                            ],
                        ),
                        AttributionCandidate(session_cm_id=1000002, verdict="free"),
                    ],
                    timestamp_suggested_session_cm_id=1000001,
                    conflict_aware_suggested_session_cm_id=1000002,
                    demotion_applied=True,
                )
            ],
        )

    def test_user_without_the_permission_gets_403(self, mock_pb: MagicMock) -> None:
        """Same gate as `push/preview` and `compare`, the two report endpoints
        it sits beside: this writes nothing, but the payload names households
        and the cabins they are in, and confirming an attribution is part of
        the same staff workflow placing families is."""
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_plain_user(), mock_pb)
            response = TestClient(app).get(self.URL, params=self.PARAMS)

        assert response.status_code == 403
        assert Permission.BUNKING_MANAGE in response.json()["detail"]

    def test_bunking_staff_get_both_suggestions(self, mock_pb: MagicMock) -> None:
        """Publishing BOTH is the point of the payload: the stored row keeps
        `AttributeSession`'s timestamp answer, and the conflict-aware one is
        what the UI moves the pill to -- so it can say WHY rather than
        silently disagreeing with PocketBase."""
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingAttributionService") as service_cls:
            service_cls.return_value.build_conflicts = AsyncMock(return_value=self._report())
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get(self.URL, params=self.PARAMS)

        assert response.status_code == 200
        row = response.json()["rows"][0]
        assert row["timestamp_suggested_session_cm_id"] == 1000001
        assert row["conflict_aware_suggested_session_cm_id"] == 1000002
        assert row["demotion_applied"] is True
        assert [c["verdict"] for c in row["candidates"]] == ["conflict", "free"]
        assert row["candidates"][0]["occupants"][0]["label"] == "The Garcia Family"
        service_cls.return_value.build_conflicts.assert_awaited_once_with(2026)

    def test_the_response_is_not_cached(self, mock_pb: MagicMock) -> None:
        """UNCACHED DELIBERATELY, for two reasons rather than one: staff flip
        `is_resolved` straight against PocketBase from the admin panel
        (`confirmSessionAttribution`), and this additionally reads LIVE
        write-ins, which the board writes directly. A second request must
        recompute rather than replay -- the same call
        `count_open_unresolved_aliases` makes for the queue this annotates."""
        app = _build_app(_manage_user(), mock_pb)
        with patch("api.routers.lodging.LodgingAttributionService") as service_cls:
            build = AsyncMock(return_value=self._report())
            service_cls.return_value.build_conflicts = build
            with patch("api.routers.lodging.pb", mock_pb):
                client = TestClient(app)
                first = client.get(self.URL, params=self.PARAMS)
                second = client.get(self.URL, params=self.PARAMS)

        assert (first.status_code, second.status_code) == (200, 200)
        assert build.await_count == 2, "a second request must recompute, not replay"
        assert "cache-control" not in {key.lower() for key in first.headers}

    def test_the_year_is_required_and_bounded(self, mock_pb: MagicMock) -> None:
        with patch("api.routers.lodging.pb", mock_pb):
            app = _build_app(_manage_user(), mock_pb)
            client = TestClient(app)
            assert client.get(self.URL).status_code == 422
            assert client.get(self.URL, params={"year": 1999}).status_code == 422


class TestPersonHousingEndpoint:
    """GET /api/lodging/persons/{id}/housing (adult camper journey).

    Open to any authenticated user, exactly like the household journey beside
    it: it carries cabin names and weekends, and no narrative.
    """

    def test_a_plain_authenticated_user_can_read_it(self, mock_pb: MagicMock) -> None:
        mock_pb.collection.return_value.get_full_list.return_value = []

        with patch("api.routers.lodging.pb", mock_pb):
            client = TestClient(_build_app(_plain_user(), mock_pb))
            response = client.get("/api/lodging/persons/3000001/housing")

        assert response.status_code == 200
        # RULED CHANGE (owner, 2026-09-22 late, Q9): the response gained
        # `teen_cabins`, the TLI/SCIT cabins the registry resolves.
        assert response.json() == {"person_cm_id": 3000001, "weekends": [], "teen_cabins": []}

    def test_it_reads_only_cabin_values_and_adult_enrollments_when_there_is_nothing_to_attribute(
        self, mock_pb: MagicMock
    ) -> None:
        """PR1 review fix (2026-09-22, controller ruling): this used to assert
        all four collections are read unconditionally, guarding against a
        vacuous early return. The service now deliberately skips the registry
        (`lodging_units` / `lodging_unit_aliases` -- two whole-table reads)
        when there are no cabin values and no adult weekends to attribute
        them to, since most callers land in exactly that case. See the
        sibling test below for the case where the registry IS read."""
        collections: list[str] = []

        def record(name: str) -> MagicMock:
            collections.append(name)
            collection: MagicMock = mock_pb.collection.return_value
            return collection

        mock_pb.collection.return_value.get_full_list.return_value = []
        mock_pb.collection.side_effect = record

        with patch("api.routers.lodging.pb", mock_pb):
            TestClient(_build_app(_plain_user(), mock_pb)).get("/api/lodging/persons/3000001/housing")

        # RULED CHANGE (owner, 2026-09-22 late, Q9): the read set gained
        # `bunk_assignments` -- the person's TLI/SCIT bunks, resolved to real
        # cabins through the same registry. Still no registry read when there
        # is nothing to resolve.
        # RULED CHANGE (kindred#2775, owner ruling 2026-09-23): + the person's
        # live `lodging_assignments` rows, the CampMinder layer for 2026 on.
        assert set(collections) == {"person_custom_values", "attendees", "bunk_assignments", "lodging_assignments"}
        assert "family_camp_medical" not in collections

    def test_it_also_reads_the_registry_once_there_is_something_to_attribute(self, mock_pb: MagicMock) -> None:
        """The case the early return above must not swallow: a real cabin
        value AND a real enrolled adult weekend still reach the registry."""
        collections: list[str] = []

        def by_collection(name: str) -> MagicMock:
            collections.append(name)
            collection = MagicMock()
            if name == "person_custom_values":
                collection.get_full_list.return_value = [
                    _rec(
                        year=2024,
                        value="River F",
                        last_updated="2024-10-10T18:00:00+00:00",
                        expand={"field_definition": _rec(cm_id=223823)},
                    )
                ]
            elif name == "attendees":
                collection.get_full_list.return_value = [
                    _rec(year=2024, expand={"session": _rec(cm_id=1001, end_date="2024-10-20 07:00:00.000Z")})
                ]
            else:
                collection.get_full_list.return_value = []
            return collection

        mock_pb.collection.side_effect = by_collection

        with patch("api.routers.lodging.pb", mock_pb):
            response = TestClient(_build_app(_plain_user(), mock_pb)).get("/api/lodging/persons/3000001/housing")

        assert response.status_code == 200
        # RULED CHANGE (owner, 2026-09-22 late, Q9): + `bunk_assignments`.
        # RULED CHANGE (kindred#2775): + the live `lodging_assignments` rows.
        assert set(collections) == {
            "person_custom_values",
            "attendees",
            "bunk_assignments",
            "lodging_assignments",
            "lodging_units",
            # RULED CHANGE (kindred#2762, owner 2026-12-27): the sync's list, in place of the aliases.
            "lodging_name_meanings",
        }


class TestRosterPassesTheJotformGate:
    """kindred#2759: `bunking_request` travels only to a bunking.manage caller.
    Asserted on the ARGUMENT, for TestScenarioParameter's reason."""

    @staticmethod
    def _include_for(user: AuthUser, mock_pb: MagicMock) -> bool:
        app = _build_app(user, mock_pb)
        with patch("api.routers.lodging.LodgingRosterService") as service_cls:
            service_cls.return_value.build_roster = AsyncMock(return_value=_EMPTY_ROSTER)
            with patch("api.routers.lodging.pb", mock_pb):
                response = TestClient(app).get("/api/lodging/roster", params={"year": 2026, "session_cm_id": 1000002})
            assert response.status_code == 200
            return bool(service_cls.return_value.build_roster.await_args.kwargs["include_bunking_request"])

    def test_a_caller_holding_nothing_does_not_get_it(self, mock_pb: MagicMock) -> None:
        assert self._include_for(_plain_user(), mock_pb) is False

    def test_bunking_manage_does(self, mock_pb: MagicMock) -> None:
        assert self._include_for(_manage_user(), mock_pb) is True

    def test_an_admin_does(self, mock_pb: MagicMock) -> None:
        assert self._include_for(ADMIN, mock_pb) is True
