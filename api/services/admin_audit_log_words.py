"""The words the Audit Log shows for an entry, for its search to look in.

The screen writes each line itself, from the entry's fields
(frontend/src/components/admin/audit/auditSentences.ts), so the server needs its
own copy of the wording to search it. The two are held together by
tests/fixtures/audit_log_lines.json: change a sentence there, here and in the
fixture together, or one of the two suites goes red.

The before/after values are left out wherever a sentence quotes them ("from
$3,000 to $3,200"): the log's search never matches those, and the page says so.
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from api.schemas.admin_audit_log import AuditLogEntry
from bunking.camp_time import pacific_clock

TYPE_LABEL: dict[str, str] = {
    "access": "Access",
    "roles": "Roles",
    "view_as": "View as",
    "settings": "Settings",
    "pb_admin": "PB Admin",
    "sign_in": "Sign-in",
}

_DEFINITION = {"create": "created", "update": "edited", "delete": "deleted"}
_MEMBER = {"create": "added", "update": "edited", "delete": "removed"}
_SETTING = {"create": "added", "update": "changed", "delete": "removed"}
_LODGING_NOUN = {
    "lodging_units": "lodging unit",
    "lodging_areas": "lodging area",
    "lodging_unit_aliases": "cabin alias",
    "lodging_ingest_issues": "import issue",
}
_LINEAGE_EDIT: dict[str, tuple[str, str]] = {
    "link": ("linked", ""),
    "unlink": ("unlinked", ""),
    "new": ("marked", "as new"),
    "undo_new": ("took the “new” mark off", ""),
    "keep": ("kept the link of", ""),
    "mark_placeholder": ("marked", "as a placeholder"),
    "mark_duplicate": ("marked", "as a duplicate"),
    "clear_marker": ("cleared the marker on", ""),
    "set_season": ("changed the season", "counts toward"),
}
_GEO_DID = {
    "merge": "merged",
    "mapping": "mapped",
    "rename": "renamed",
    "approval": "approved",
    "rejection": "rejected",
}
_FEE_WORD = {"price": "fee", "family_rate_standard": "fee", "family_rate_infant": "infant fee"}


def _said(value: Any) -> str:
    """A `detail` value as a sentence shows it: text or a number, else nothing."""
    return str(value) if isinstance(value, (str, int, float)) and not isinstance(value, bool) else ""


def _humanize(name: str) -> str:
    return name.replace("-", " ").replace("_", " ")


def _access(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    target = entry.target_label or entry.record_id or "an account"
    if entry.collection == "user_roles":
        # The Before and After cells name the roles, and the old and new person.
        named = " ".join(_said(detail.get(key)) for key in ("role", "role_before", "user", "user_before"))
        if entry.action == "delete":
            return f"removed a role from {target} {named}"
        if entry.action == "create":
            return f"gave {target} a role {named}"
        return f"changed a role of {target} {named}"
    if entry.action == "admin_granted":
        return "became an admin through the Pocket ID admin group"
    if entry.action == "admin_removed":
        return "lost admin through the Pocket ID admin group"
    if entry.collection == "_superusers":
        return f"{_MEMBER.get(entry.action, entry.action)} the superuser {target}"
    if entry.action == "create":
        if detail.get("via") == "first_sign_in":
            return "account created at first sign-in"
        return f"created the account {target}"
    if entry.action == "delete":
        return f"removed user {target}"
    after = entry.after or {}
    if "is_admin" in after:
        return f"made {target} an admin" if after["is_admin"] is True else f"removed admin access from {target}"
    return f"edited the account {target}"


def _permission(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    """An admin's own name or words for a permission. A row from before names is always about the words."""
    called = _said(detail.get("called")) or entry.target_label or entry.record_id
    name, words = _said(detail.get("name")), _said(detail.get("description"))
    if not name:
        return f"{words or ('reset' if entry.action == 'delete' else 'reworded')} the description of {called}"
    did = (
        f"renamed {called} to {_said(detail.get('renamed_to'))}"
        if name == "renamed"
        else f"{name} the name of {called}"
    )
    return f"{did} and {words} its description" if words else did


def _roles(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    if entry.collection == "permission_descriptions":
        return _permission(entry, detail)
    target = entry.target_label or entry.record_id
    # Only a deletion lists its holders, and only since the server began to.
    held_by = detail.get("held_by")
    held = f", held by {', '.join(_said(name) for name in held_by) or 'no one'}" if isinstance(held_by, list) else ""
    return f"{_DEFINITION.get(entry.action, entry.action)} the {target} role{held}"


def _view_as(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    persona = _said(detail.get("persona")) or "a persona"
    started = datetime.fromisoformat(entry.created)
    if not entry.ended:
        return f"previewed as {persona}, from {pacific_clock(started)} (no end recorded)"
    # Halves round up, as the screen's Math.round does.
    minutes = math.floor((datetime.fromisoformat(entry.ended) - started).total_seconds() / 60 + 0.5)
    return f"previewed as {persona} for {'under a minute' if minutes < 1 else f'{minutes} min'}"


def _sync_run(detail: Mapping[str, Any]) -> str:
    route, service, year = (_said(detail.get(key)) for key in ("route", "service", "year"))
    if route == "run":
        what = "a full sync" if service == "all" else f"the {_humanize(service)} sync"
    elif route == "run-phase":
        what = f"the {_said(detail.get('phase'))} phase"
    else:
        what = f"the {_humanize(route)} sync"
    custom = " (with custom values)" if detail.get("include_custom_values") is True else ""
    dry = " (dry run)" if detail.get("dry_run") is True else ""
    return f"ran {what}{f' for {year}' if year else ''}{custom}{dry}"


def _lineage(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    subject = detail.get("subject")
    subject = subject if isinstance(subject, dict) else {}
    session = entry.target_label or f"session {_said(subject.get('cm_id'))} ({_said(subject.get('year'))})"
    did, rest = _LINEAGE_EDIT.get(_said(detail.get("edit")), ("changed the session link of", ""))
    return f"{'undid the change that ' if detail.get('undo') is True else ''}{did} {session} {rest}"


def _change_words(before: Any, after: Any, moved: str) -> tuple[str, str]:
    """The verb for a change, and the words around its values. The values themselves stay out."""
    if before is None:
        return "set", "to"
    return ("cleared", ", which was") if after is None else (moved, "from to")


def _fee(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    before, after = entry.before or {}, entry.after or {}
    changes = [
        (*_change_words(before.get(field), after.get(field), "changed"), word)
        for field, word in _FEE_WORD.items()
        if field in entry.fields
    ]
    first = changes[0][0] if changes else "changed"
    what = " and ".join(
        f"{word} {around}" if did == first else f"{did} its {word} {around}" for did, around, word in changes
    )
    return f"{first} {entry.target_label or entry.record_id}'s {what} ({_said(detail.get('year'))})"


def _deadline(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    did, around = _change_words((entry.before or {}).get("value"), (entry.after or {}).get("value"), "moved")
    return f"{did} the {_said(detail.get('year'))} aid deadline {around}"


def _geo(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    kind, category = _said(detail.get("kind")) or "change", _said(detail.get("category"))
    did = (
        f"undid the {category} {kind} of"
        if entry.action == "geo_undo"
        else f"{_GEO_DID.get(kind, 'changed')} the {category}"
    )
    to = "" if kind in ("approval", "rejection") else "into" if kind == "merge" else "to"
    return f"{did} {entry.target_label or entry.record_id} {to} ({_said(detail.get('year'))})"


def _settings(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    match entry.action:
        case "session_fee":
            return _fee(entry, detail)
        case "aid_deadline":
            return _deadline(entry, detail)
        case "geo_save" | "geo_undo":
            return _geo(entry, detail)
        case "sync_run":
            return _sync_run(detail)
        case "session_lineage":
            return _lineage(entry, detail)
        case "roll_forward":
            years = f"from {_said(detail.get('from_year'))} to {_said(detail.get('to_year'))}"
            return f"rolled the lodging registry forward {years} ({_said(detail.get('units_created')) or '0'} units)"
    target = entry.target_label or entry.record_id
    if entry.collection == "config":
        return f"{_SETTING.get(entry.action, entry.action)} the setting {target}"
    if entry.collection == "lodging_session_status":
        return f"set the weekend status of {target}"
    noun = _LODGING_NOUN.get(entry.collection, entry.collection)
    return f"{_MEMBER.get(entry.action, entry.action)} {noun} {target}"


def _pb_admin(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    if entry.action == "settings_change":
        return "changed the PocketBase settings"
    if entry.action == "impersonate":
        return f"impersonated {entry.target_label or entry.record_id}"
    if entry.action == "schema_change":
        match detail.get("operation"):
            case "create":
                return f"created the collection {entry.collection}"
            case "delete":
                return f"deleted the collection {entry.collection}"
            case "import":
                names = detail.get("collections")
                return f"imported collections ({len(names) if isinstance(names, list) else 0})"
        return f"changed the schema of {entry.collection}"
    return f"{_DEFINITION.get(entry.action, entry.action)} {entry.collection} · {entry.target_label or entry.record_id}"


def _sentence(entry: AuditLogEntry) -> str:
    detail = entry.detail or {}
    match entry.type:
        case "access":
            return _access(entry, detail)
        case "roles":
            return _roles(entry, detail)
        case "view_as":
            return _view_as(entry, detail)
        case "settings":
            return _settings(entry, detail)
        case "pb_admin":
            return _pb_admin(entry, detail)
        case "sign_in":
            return "signed in to PocketBase admin" if detail.get("collection") == "_superusers" else "signed in"


def plain(text: str) -> str:
    """Lower case, with straight apostrophes: how text is compared."""
    return text.lower().replace("’", "'").replace("‘", "'")


def screen_words(entry: AuditLogEntry) -> str:
    """The Who, Type and What happened cells of this line, for `plain` text to be found in."""
    return plain(f"{entry.actor_name or entry.actor_email or 'unknown'} {TYPE_LABEL[entry.type]} {_sentence(entry)}")


_CLOCK = re.compile(r"\d{1,2}:\d")
_CLOCK_AND_HALF = re.compile(r"(\d{1,2}:\d{2})\s*([ap]m)\b")


def typed_words(q: str) -> list[tuple[re.Pattern[str], bool]]:
    """What was typed, a word at a time, without the punctuation around each, and whether it is a number.
    A number matches only itself, so "session 2" is not every line that says 2027, and "1:20" is not "11:20". A clock
    keeps the am or pm typed after it: "am" on its own is inside every "example.com"."""
    text = plain(q)
    words = {f"{clock} {half}" for clock, half in _CLOCK_AND_HALF.findall(text)}
    words |= {word.strip("\"'“”()[],;:.·—–?!") for word in _CLOCK_AND_HALF.sub(" ", text).split()}
    return [
        (
            re.compile(
                (r"(?<!\d)" if word.isdecimal() or _CLOCK.match(word) else "")
                + re.escape(word)
                + (r"(?!\d)" if word.isdecimal() else "")
            ),
            word.isdecimal(),
        )
        for word in sorted(words)
        if word
    ]
