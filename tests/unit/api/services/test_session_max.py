"""A session's Max: the one rule Overview, Today, Availability and Forecast read (#2942, owner 2026-12-23)."""

from types import SimpleNamespace
from typing import Any

import pytest

from api.services.session_max import max_status, own_max, session_configs, session_max


def record(key: str, value: Any) -> SimpleNamespace:
    return SimpleNamespace(config_key=key, value=value)


def session(name: str, kind: str = "main", parent: int | None = None, retired: str = "") -> SimpleNamespace:
    return SimpleNamespace(name=name, session_type=kind, parent_id=parent, retired_at=retired)


SESSIONS = {
    1001: session("Session 2"),
    2001: session("AG Session 2", "ag", 1001),
    2002: session("AG Session 2 (older)", "ag", 1001),
    1002: session("Session 3"),
}


def nobody(_sid: int) -> int:
    return 0


class TestOwnMax:
    def test_reads_the_number_typed_for_a_session_and_for_a_teen_program(self) -> None:
        configs = session_configs(
            [record("1001", {"capacity_override": 200}), record("type_scit", {"capacity_override": 40})]
        )
        assert own_max(configs, 1001) == 200
        assert own_max(configs, "type:scit") == 40

    @pytest.mark.parametrize("value", [{}, {"capacity_override": None}, {"capacity_override": 0}, {"min_grade": 3}])
    def test_a_blank_or_zero_is_no_max(self, value: dict[str, Any]) -> None:
        assert own_max(session_configs([record("1001", value)]), 1001) is None

    def test_the_limited_number_and_an_unreadable_key_are_not_sessions(self) -> None:
        assert session_configs([record("limited_threshold", 85), record("notes", {"capacity_override": 9})]) == {}


class TestSessionMax:
    def test_adds_its_all_gender_cabins(self) -> None:
        configs = session_configs(
            [record(k, {"capacity_override": n}) for k, n in (("1001", 200), ("2001", 12), ("2002", 10))]
        )
        assert session_max(1001, SESSIONS, configs, nobody) == (222, None)

    def test_none_and_names_the_cabin_when_only_some_are_set(self) -> None:
        configs = session_configs(
            [record("1001", {"capacity_override": 200}), record("2001", {"capacity_override": 12})]
        )
        assert session_max(1001, SESSIONS, configs, nobody) == (None, ["AG Session 2 (older)"])

    def test_none_and_names_nothing_when_nothing_is_set(self) -> None:
        assert session_max(1001, SESSIONS, {}, nobody) == (None, None)

    def test_an_empty_cabin_campminder_dropped_does_not_blank_its_session(self) -> None:
        sessions = {**SESSIONS, 2002: session("AG Session 2 (older)", "ag", 1001, retired="2026-01-05 00:00:00.000Z")}
        configs = session_configs(
            [record("1001", {"capacity_override": 200}), record("2001", {"capacity_override": 12})]
        )
        assert session_max(1001, sessions, configs, nobody) == (212, None)
        assert session_max(1001, sessions, configs, lambda sid: 1 if sid == 2002 else 0) == (
            None,
            ["AG Session 2 (older)"],
        )

    def test_a_cabins_typed_0_is_no_places_and_the_session_keeps_its_max(self) -> None:
        """An all-gender cabin CampMinder still lists but nobody will sleep in (owner, 2026-12-26)."""
        configs = session_configs(
            [record(k, {"capacity_override": n}) for k, n in (("1001", 200), ("2001", 12), ("2002", 0))]
        )
        assert session_max(1001, SESSIONS, configs, nobody) == (212, None)
        assert session_max(2002, SESSIONS, configs, nobody) == (0, None)

    def test_a_sessions_own_0_is_still_blank(self) -> None:
        configs = session_configs(
            [record(k, {"capacity_override": n}) for k, n in (("1001", 0), ("2001", 12), ("2002", 0))]
        )
        assert session_max(1001, SESSIONS, configs, nobody) == (None, ["Session 2"])

    def test_a_session_with_no_cabins_is_its_own(self) -> None:
        configs = session_configs([record("1002", {"capacity_override": 9})])
        assert session_max(1002, SESSIONS, configs, nobody) == (9, None)


class TestMaxStatus:
    @pytest.mark.parametrize(
        ("enrolled", "limit", "status"),
        [
            (0, None, "not_set"),
            (250, None, "not_set"),
            (79, 100, "open"),
            (80, 100, "limited"),
            (100, 100, "full"),
            (104, 100, "full"),
            (0, 0, "full"),
        ],
    )
    def test_reads_enrolled_against_max_and_is_never_open_without_one(
        self, enrolled: int, limit: int | None, status: str
    ) -> None:
        assert max_status(enrolled, limit, 80) == status
