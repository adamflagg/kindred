"""A session's Max: the one capacity every Analytics page reads (#2942, owner 2026-12-23).

Staff type it on Manage > Registration (config ``session_availability``, ``capacity_override``): the most campers they
would enroll, never below the budget goal, with room left over. It is not camp's physical limit, and cabins never stand
in for it: a bunk plan says who is placed, and it changes until the session starts. None typed means "Max not set",
which no page reads as open space. A typed 0 reads as none too, except an all-gender cabin's, where it is no places
(owner, 2026-12-26): a cabin nobody will sleep in would otherwise leave its whole session "Max not set".

A session counts its all-gender cabins' campers, so its Max adds theirs, as its goal does (``session_goals``). A Max is
compared with ENROLLED campers only.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from typing import Any, Literal

from api.services.season_pairing import ag_children
from api.services.session_goals import goal_with_cabins, never_ran
from api.utils.session_metrics import parse_teen_config_key

MaxStatus = Literal["not_set", "open", "limited", "full"]
SessionConfigs = Mapping[int | str, Mapping[str, Any]]


def session_configs(records: Iterable[Any]) -> dict[int | str, dict[str, Any]]:
    """The season's grade ranges and Maxes, by session CampMinder id, or ``type:<name>`` for a teen program."""
    configs: dict[int | str, dict[str, Any]] = {}
    for record in records:
        key, value = getattr(record, "config_key", ""), getattr(record, "value", None)
        if not value or not isinstance(value, dict):
            continue
        teen_key = parse_teen_config_key(key)
        if teen_key is not None:
            configs[teen_key] = value
        elif str(key).isdecimal():
            configs[int(key)] = value
    return configs


def own_max(configs: SessionConfigs, key: int | str) -> int | None:
    """The Max typed for one session or teen program; a blank or a 0 is none."""
    return cabin_max(configs, key) or None


def cabin_max(configs: SessionConfigs, key: int | str) -> int | None:
    """The Max typed for one all-gender cabin; a 0 is no places."""
    value = (configs.get(key) or {}).get("capacity_override")
    return None if value is None or value == "" else int(value)


def session_max(
    sid: int, sessions: Mapping[int, Any], configs: SessionConfigs, held: Callable[[int], int]
) -> tuple[int | None, list[str] | None]:
    """(the session's Max with its all-gender cabins', or None; the ones with none, when only some have one).

    ``held`` is a cabin's campers: an empty one CampMinder no longer returns does not blank its session's Max.
    """

    def typed(s: int) -> int | None:
        read = cabin_max if getattr(sessions[s], "session_type", "") == "ag" else own_max
        return read(configs, s)

    cabins = [c for c in ag_children(sessions, sid) if not never_ran(sessions[c], typed(c), held(c))]
    return goal_with_cabins((str(getattr(sessions[s], "name", "")), typed(s)) for s in (sid, *cabins))


def max_status(enrolled: int, limit: int | None, threshold_pct: int) -> MaxStatus:
    """One status for a session: how full its enrolled campers make its Max. A waitlist never changes it."""
    if limit is None:
        return "not_set"
    if enrolled >= limit:
        return "full"
    return "limited" if enrolled / limit * 100 >= threshold_pct else "open"
