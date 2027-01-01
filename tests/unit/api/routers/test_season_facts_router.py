"""Season facts routes (#3236): who may read and write the aid deadline, and the Round 1 lock."""

from __future__ import annotations

from datetime import date
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.season_facts import _service as _production_service  # bound before the autouse stub patches it
from api.schemas.season_facts import SeasonCancellationsOut, SeasonFactsOut
from api.services.season_cancellations_service import CancellationError
from api.services.season_facts_repository import Editor
from api.services.season_facts_service import PriceValidationError, SeasonLockedError
from bunking.rbac.permissions import Permission
from bunking.session_names import NamedSession, Names, SessionBox, SessionNamesError
from tests.unit.rbac.permission_personas import (
    PERSONA_DEVELOPMENT,
    PERSONA_FINANCE,
    PERSONA_NONE,
    PERSONA_REGISTRAR,
    PERSONAS,
    assert_persona_access,
    assert_requires_any_permission,
    assert_requires_permission,
    persona_client,
    persona_user,
)

OUT = SeasonFactsOut(year=2027, application_deadline=date(2027, 3, 1), locked=False, prices=[])
BODY = {"application_deadline": "2027-03-01"}


@pytest.fixture(autouse=True)
def stub_service() -> Any:
    with patch("api.routers.season_facts._service") as factory:
        service = factory.return_value
        service.read = AsyncMock(return_value=OUT)
        service.set_deadline = AsyncMock(return_value=OUT)
        service.set_prices = AsyncMock(return_value=OUT)
        yield service


def _router() -> Any:
    from api.routers.season_facts import router

    return router


def test_get_is_gated_by_registration_manage_or_aid_view() -> None:
    from api.routers.season_facts import read_season_facts

    assert_requires_any_permission(read_season_facts, Permission.REGISTRATION_MANAGE, Permission.FINANCIAL_AID_VIEW)


def test_put_is_gated_by_registration_manage() -> None:
    from api.routers.season_facts import set_aid_deadline

    assert_requires_permission(set_aid_deadline, Permission.REGISTRATION_MANAGE)


def test_get_matrix() -> None:
    allowed = {
        p for p, perms in PERSONAS.items() if {Permission.REGISTRATION_MANAGE, Permission.FINANCIAL_AID_VIEW} & perms
    }
    assert PERSONA_NONE not in allowed
    assert PERSONA_DEVELOPMENT not in allowed
    assert_persona_access(_router(), "GET", "/api/season-facts/2027", allowed=allowed)


def test_put_matrix_refuses_an_aid_viewer_without_registration_manage() -> None:
    allowed = {p for p, perms in PERSONAS.items() if Permission.REGISTRATION_MANAGE in perms}
    assert {PERSONA_REGISTRAR, PERSONA_FINANCE} <= allowed
    assert_persona_access(_router(), "PUT", "/api/season-facts/2027/aid-deadline", allowed=allowed, json=BODY)


def test_get_returns_the_facts() -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).get("/api/season-facts/2027")
    assert response.status_code == 200
    assert response.json() == {"year": 2027, "application_deadline": "2027-03-01", "locked": False, "prices": []}


def test_get_serves_the_not_running_flag_per_price_row(stub_service: Any) -> None:
    from api.schemas.season_facts import SessionPriceOut

    row = SessionPriceOut(
        cm_id=1002,
        price=None,
        family_rate_standard=None,
        family_rate_infant=None,
        not_running=True,
        placeholder=False,
    )
    stub_service.read.return_value = OUT.model_copy(update={"prices": [row]})
    response = persona_client(_router(), PERSONA_REGISTRAR).get("/api/season-facts/2027")
    assert response.json()["prices"] == [
        {
            "cm_id": 1002,
            "price": None,
            "family_rate_standard": None,
            "family_rate_infant": None,
            "not_running": True,
            "placeholder": False,
            "inherits_from": None,  # not an AG session (owner 2026-12-18: an AG session names its parent here)
        }
    ]


def test_get_serves_the_parent_an_ag_session_inherits_its_fee_from(stub_service: Any) -> None:
    from api.schemas.season_facts import SessionPriceOut

    row = SessionPriceOut(
        cm_id=1101,
        price=4200.0,
        family_rate_standard=None,
        family_rate_infant=None,
        not_running=False,
        placeholder=False,
        inherits_from=1001,
    )
    stub_service.read.return_value = OUT.model_copy(update={"prices": [row]})
    response = persona_client(_router(), PERSONA_REGISTRAR).get("/api/season-facts/2027")
    assert response.json()["prices"][0]["inherits_from"] == 1001
    assert response.json()["prices"][0]["price"] == 4200.0


def test_put_returns_200_and_passes_the_day(stub_service: Any) -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).put("/api/season-facts/2027/aid-deadline", json=BODY)
    assert response.status_code == 200
    stub_service.set_deadline.assert_awaited_once_with(2027, date(2027, 3, 1))


def test_put_null_clears(stub_service: Any) -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).put(
        "/api/season-facts/2027/aid-deadline", json={"application_deadline": None}
    )
    assert response.status_code == 200
    stub_service.set_deadline.assert_awaited_once_with(2027, None)


def test_put_is_409_when_locked(stub_service: Any) -> None:
    stub_service.set_deadline.side_effect = SeasonLockedError(2027)
    response = persona_client(_router(), PERSONA_REGISTRAR).put("/api/season-facts/2027/aid-deadline", json=BODY)
    assert response.status_code == 409
    assert (
        response.json()["detail"] == "Round 1 has posted for 2027; its fees already set and its aid deadline are locked"
    )


def test_year_is_bounded() -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).get("/api/season-facts/1999")
    assert response.status_code == 422


PRICES_URL = "/api/season-facts/2027/session-prices"
PRICES_BODY = {
    "prices": [
        {"cm_id": 1001, "price": 4200, "family_rate_standard": None, "family_rate_infant": None},
        {"cm_id": 1002, "price": None, "family_rate_standard": 900, "family_rate_infant": 300},
    ]
}


def test_put_prices_is_gated_by_registration_manage() -> None:
    from api.routers.season_facts import set_session_prices

    assert_requires_permission(set_session_prices, Permission.REGISTRATION_MANAGE)


def test_put_prices_refuses_an_aid_viewer_without_registration_manage() -> None:
    allowed = {p for p, perms in PERSONAS.items() if Permission.REGISTRATION_MANAGE in perms}
    assert_persona_access(_router(), "PUT", PRICES_URL, allowed=allowed, json=PRICES_BODY)
    assert PERSONA_FINANCE in allowed  # finance holds registration.manage; a view-only persona does not


def test_put_prices_returns_200_and_passes_decimal_prices(stub_service: Any) -> None:
    from decimal import Decimal

    from bunking.financial_aid.rules.season_facts import SessionPrice

    response = persona_client(_router(), PERSONA_REGISTRAR).put(PRICES_URL, json=PRICES_BODY)
    assert response.status_code == 200
    assert response.json()["year"] == 2027
    stub_service.set_prices.assert_awaited_once_with(
        2027,
        [
            SessionPrice(1001, Decimal(4200), None, None),
            SessionPrice(1002, None, Decimal(900), Decimal(300)),
        ],
    )


def test_put_prices_is_409_when_locked(stub_service: Any) -> None:
    stub_service.set_prices.side_effect = SeasonLockedError(2027)
    response = persona_client(_router(), PERSONA_REGISTRAR).put(PRICES_URL, json=PRICES_BODY)
    assert response.status_code == 409


def test_put_prices_is_422_when_the_service_refuses_the_rows(stub_service: Any) -> None:
    stub_service.set_prices.side_effect = PriceValidationError("Session 9999 has no row in 2027")
    response = persona_client(_router(), PERSONA_REGISTRAR).put(PRICES_URL, json=PRICES_BODY)
    assert response.status_code == 422
    assert "9999" in response.json()["detail"]


@pytest.mark.parametrize("bad", [0, -1, -0.01])
def test_put_prices_is_422_for_zero_or_negative(bad: float, stub_service: Any) -> None:
    body = {"prices": [{"cm_id": 1001, "price": bad, "family_rate_standard": None, "family_rate_infant": None}]}
    assert persona_client(_router(), PERSONA_REGISTRAR).put(PRICES_URL, json=body).status_code == 422
    stub_service.set_prices.assert_not_awaited()


@pytest.mark.parametrize("field", ["price", "family_rate_standard", "family_rate_infant"])
def test_put_prices_is_422_for_a_fee_that_is_not_whole_dollars(field: str, stub_service: Any) -> None:
    """Owner, round 5: "everything is whole dollars, including session fees"."""
    row: dict[str, Any] = {"cm_id": 1001, "price": None, "family_rate_standard": None, "family_rate_infant": None}
    row[field] = 4200.5
    assert persona_client(_router(), PERSONA_REGISTRAR).put(PRICES_URL, json={"prices": [row]}).status_code == 422
    stub_service.set_prices.assert_not_awaited()


def test_put_prices_takes_a_whole_dollar_sent_as_a_float(stub_service: Any) -> None:
    from decimal import Decimal

    from bunking.financial_aid.rules.season_facts import SessionPrice

    body = {"prices": [{"cm_id": 1001, "price": 4200.0, "family_rate_standard": None, "family_rate_infant": None}]}
    assert persona_client(_router(), PERSONA_REGISTRAR).put(PRICES_URL, json=body).status_code == 200
    stub_service.set_prices.assert_awaited_once_with(2027, [SessionPrice(1001, Decimal(4200), None, None)])


def test_put_prices_is_422_for_a_lone_family_rate(stub_service: Any) -> None:
    stub_service.set_prices.side_effect = PriceValidationError("A Family Camp rate needs both values")
    body = {"prices": [{"cm_id": 1002, "price": None, "family_rate_standard": 900, "family_rate_infant": None}]}
    assert persona_client(_router(), PERSONA_REGISTRAR).put(PRICES_URL, json=body).status_code == 422


def test_the_production_service_clears_every_server_cache_on_a_price_write() -> None:
    """A price write clears what reads camp_sessions: the router's service carries invalidate_server_caches(None)."""
    with patch("api.routers.season_facts.invalidate_server_caches") as clear:
        service = _production_service()
        assert service._invalidate is not None
        service._invalidate()
    clear.assert_called_once_with(None)


@pytest.mark.parametrize(("url", "body"), [("/api/season-facts/2027/aid-deadline", BODY), (PRICES_URL, PRICES_BODY)])
def test_a_save_names_the_person_and_their_address(url: str, body: dict[str, Any]) -> None:
    with patch("api.routers.season_facts._service") as factory:
        factory.return_value.set_deadline = AsyncMock(return_value=OUT)
        factory.return_value.set_prices = AsyncMock(return_value=OUT)
        assert persona_client(_router(), PERSONA_REGISTRAR).put(url, json=body).status_code == 200
    factory.assert_called_once_with(Editor(email=persona_user(PERSONA_REGISTRAR).email, ip="testclient"))


@pytest.mark.asyncio
async def test_the_production_service_saves_as_the_editor_it_was_given() -> None:
    """A service built for a save that dropped its editor would write with nobody named in the Audit Log."""
    with patch("api.routers.season_facts.pb", new=MagicMock()) as pb:
        service = _production_service(Editor(email="emma.johnson@example.com", ip="203.0.113.7"))
        await service._repo.write_deadline(2027, date(2027, 3, 1))
    assert pb.send.call_args.args[1]["body"]["by"] == "emma.johnson@example.com"


# -- session names -------------------------------------------------------------------------------------------------------

NAMES_URL = "/api/season-facts/2028/session-names"
NAMES_BODY = {"names": [{"cm_id": 9100002, "short_name": "Session Two", "tiny_name": "S2"}]}


@pytest.fixture
def names_service() -> Any:
    with patch("api.routers.season_facts._names_service") as factory:
        factory.return_value.save = AsyncMock(return_value=None)
        factory.return_value.boxes = AsyncMock(return_value=[])
        yield factory.return_value


def test_session_names_matrix(names_service: Any) -> None:
    allowed = {p for p, perms in PERSONAS.items() if Permission.REGISTRATION_MANAGE in perms}
    assert_persona_access(_router(), "PUT", NAMES_URL, allowed=allowed, json=NAMES_BODY)


def test_reading_session_names_matrix(names_service: Any) -> None:
    allowed = {p for p, perms in PERSONAS.items() if Permission.REGISTRATION_MANAGE in perms}
    assert_persona_access(_router(), "GET", NAMES_URL, allowed=allowed)


def test_the_session_names_of_a_season(names_service: Any) -> None:
    renamed = NamedSession(year=2028, cm_id=9100002, name="Session 2", session_type="main")
    names_service.boxes.return_value = [SessionBox(renamed, Names("Session Two", "S2"), "Session Two (2 weeks)")]
    response = persona_client(_router(), PERSONA_REGISTRAR).get(NAMES_URL)
    assert response.json() == {
        "year": 2028,
        "names": [
            {
                "cm_id": 9100002,
                "name": "Session 2",
                "session_type": "main",
                "short_name": "Session Two",
                "tiny_name": "S2",
                "named_as": "Session Two (2 weeks)",
            }
        ],
    }


def test_session_names_are_saved_as_the_person(names_service: Any) -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).put(NAMES_URL, json=NAMES_BODY)
    assert response.status_code == 204
    (year, names, editor), _ = names_service.save.await_args
    assert (year, names) == (2028, {9100002: Names("Session Two", "S2")})
    assert editor.email == persona_user(PERSONA_REGISTRAR).email


def test_a_refused_session_name_is_a_422_with_its_words(names_service: Any) -> None:
    names_service.save.side_effect = SessionNamesError('Session 3: another session is already "Session Two".')
    response = persona_client(_router(), PERSONA_REGISTRAR).put(NAMES_URL, json=NAMES_BODY)
    assert (response.status_code, response.json()["detail"]) == (
        422,
        'Session 3: another session is already "Session Two".',
    )


def test_one_session_named_twice_in_a_save_is_refused(names_service: Any) -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).put(NAMES_URL, json={"names": NAMES_BODY["names"] * 2})
    assert response.status_code == 422
    names_service.save.assert_not_awaited()


# -- cancelled sessions --------------------------------------------------------------------------------------------------

CANCELLED_URL = "/api/season-facts/2028/cancelled-sessions"
CANCELLED_BODY = {"sessions": [{"cm_id": 9100002, "cancelled": True}, {"cm_id": 9100003, "cancelled": False}]}


@pytest.fixture
def marks_service() -> Any:
    with patch("api.routers.season_facts._cancellations_service") as factory:
        factory.return_value.save = AsyncMock(return_value=None)
        factory.return_value.read = AsyncMock(return_value=SeasonCancellationsOut(year=2028, sessions=[]))
        yield factory.return_value


@pytest.mark.parametrize(("method", "body"), [("GET", None), ("PUT", CANCELLED_BODY)])
def test_only_registration_manage_reads_and_marks_cancelled_sessions(
    marks_service: Any, method: str, body: dict[str, Any] | None
) -> None:
    allowed = {p for p, perms in PERSONAS.items() if Permission.REGISTRATION_MANAGE in perms}
    assert {PERSONA_NONE, PERSONA_DEVELOPMENT}.isdisjoint(allowed)
    assert_persona_access(_router(), method, CANCELLED_URL, allowed=allowed, json=body)


def test_cancelled_sessions_are_marked_as_the_person(marks_service: Any) -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).put(CANCELLED_URL, json=CANCELLED_BODY)
    assert response.status_code == 204
    (year, marks, editor), _ = marks_service.save.await_args
    assert (year, marks) == (2028, {9100002: True, 9100003: False})
    assert editor.email == persona_user(PERSONA_REGISTRAR).email


def test_a_refused_mark_is_a_422_with_its_words(marks_service: Any) -> None:
    marks_service.save.side_effect = CancellationError("Session 9100009 can't be marked in 2028.")
    response = persona_client(_router(), PERSONA_REGISTRAR).put(CANCELLED_URL, json=CANCELLED_BODY)
    assert (response.status_code, response.json()["detail"]) == (422, "Session 9100009 can't be marked in 2028.")


@pytest.mark.parametrize("sessions", [[], CANCELLED_BODY["sessions"] + CANCELLED_BODY["sessions"][:1]])
def test_a_save_of_nothing_or_of_one_session_twice_is_refused(marks_service: Any, sessions: list[Any]) -> None:
    response = persona_client(_router(), PERSONA_REGISTRAR).put(CANCELLED_URL, json={"sessions": sessions})
    assert response.status_code == 422
    marks_service.save.assert_not_awaited()


def test_a_save_clears_every_server_cache() -> None:
    """A cancelled session leaves the figures, the weekends and aid: no cache may answer with it for minutes more."""
    from api.routers.season_facts import _cancellations_service

    with patch("api.routers.season_facts.invalidate_server_caches") as clear:
        _cancellations_service()._invalidate()
    clear.assert_called_once_with(None)
