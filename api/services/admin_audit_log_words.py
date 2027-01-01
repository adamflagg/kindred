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
_NAME_WORD = {"short_name": "short name", "tiny_name": "tiny name"}
# What one session's `config` row holds, by its category: a word for all of it, and one for each figure.
_SESSION_FIGURES: dict[str, tuple[str, dict[str, str]]] = {
    "budget": ("goal", {"participant_goal": "goal", "session_fee": "fee"}),
    "session_availability": (
        "grades and Max",
        {"min_grade": "lowest grade", "max_grade": "highest grade", "capacity_override": "Max"},
    ),
}
_GRADES = {"min_grade", "max_grade"}
# The `config` rows that hold one value for the whole season, with the verb for a change of it.
_SEASON_VALUE: dict[str, tuple[str, str]] = {
    "priority_reg_date": ("priority registration date", "moved"),
    "early_reg_date": ("early registration date", "moved"),
    "open_reg_date": ("open registration date", "moved"),
    "aid_application_deadline": ("aid deadline", "moved"),
    "limited_threshold": ("“Limited at”", "changed"),
}
_SEASON_CODE = re.compile(r"(budget|session_availability|registration)\.(\d{4})\.(.+)")

# The cards' names on Manage > Sync Operations (frontend/src/components/admin/syncTypes.ts).
SYNC_PHASE: dict[str, str] = {
    "source": "CampMinder",
    "expensive": "Custom Values",
    "transform": "Transform",
    "process": "Process",
    "export": "Export",
}
SYNC_NAME: dict[str, str] = {
    "person_tag_defs": "Tag Definitions",
    "custom_field_defs": "Field Definitions",
    "staff_lookups": "Staff Lookups",
    "financial_lookups": "Financial Lookups",
    "divisions": "Divisions",
    "session_groups": "Session Groups",
    "sessions": "Sessions",
    "attendees": "Attendees",
    "persons": "Persons",
    "bunks": "Bunks",
    "bunk_plans": "Bunk Plans",
    "bunk_assignments": "Assignments",
    "staff": "Staff",
    "financial_transactions": "Transactions",
    "person_custom_values": "Person CV",
    "household_custom_values": "Household CV",
    "person_custom_values_family_camp": "Person CV (FC)",
    "household_custom_values_family_camp": "Household CV (FC)",
    "family_camp_derived": "Weekend Programs",
    "lodging_assignments": "Lodging Assignments",
    "staff_skills": "Staff Skills",
    "financial_aid_applications": "FA Applications",
    "aid_postings": "Aid Ledger",
    "grant_placements": "Grant Placements",
    "household_demographics": "Demographics",  # the job is gone; its old lines still say this
    "camper_transportation": "Transportation",
    "camper_dietary": "Dietary",
    "quest_registrations": "Quest Regs",
    "staff_applications": "Staff Apps",
    "staff_vehicle_info": "Staff Vehicles",
    "normalize_geographic": "Normalize Geo",
    "enrollment_snapshots": "Enrollment Snapshots",
    "stranded_assignment_cleanup": "Stranded Assignment Cleanup",
    "reconcile_request_lifecycle": "Reconcile Lifecycle",
    "bunk_requests": "Intake Requests",
    "jotform_submissions": "Jotform Submissions",
    "aid_google_form_responses": "Adult Aid Form",
    "process_requests": "Process Requests",
    "multi_workbook_export": "Sheets Export",
}
# The two buttons that start several jobs at once, by the route each calls.
_SYNC_BUTTON = {"refresh_bunking": "Refresh Bunking", "refresh_family_camp": "Refresh Housing"}


# A field's words under Before and After that its own name does not hold (`FIELD_WORDS` in auditSentences.ts).
_FIELD_WORDS = {"base_name": "default name", "base_description": "default description"}
# What the cabin, area and alias forms call a field whose own name is not in their words.
_LODGING_FIELD_WORDS = {
    "alias_string": "cabin string",
    "default_combined": "assigned as a whole building",
    "has_ac": "has A/C",
    "has_pack_play_space": "pack-n-play space",
    "has_shared_fridge": "fridge is shared",
    "inventory_class": "allocation",
    "is_active": "in use",
    "is_confirmed": "amenities confirmed",
    "is_container": "building with bedrooms",
    "member_units": "units",
    "notes": "note",
    "shareability": "sharing",
    "sort_order": "order",
}


def _said(value: Any) -> str:
    """A `detail` value as a sentence shows it: text or a number, else nothing."""
    return str(value) if isinstance(value, (str, int, float)) and not isinstance(value, bool) else ""


def _sync_name(job: str) -> str:
    """A route spells a job's id with dashes."""
    job_id = job.replace("-", "_")
    return _SYNC_BUTTON.get(job_id) or SYNC_NAME.get(job_id) or job_id.replace("_", " ")


def _own_words(entry: AuditLogEntry) -> dict[str, str]:
    """The fields of this line that go by other words than their names. Behind the app (PB Admin) none does."""
    if entry.type == "pb_admin":
        return {}
    return _LODGING_FIELD_WORDS if entry.collection in _LODGING_NOUN else _FIELD_WORDS


def other_names(entry: AuditLogEntry) -> list[str]:
    """What search finds this line by besides its sentence and its row's own columns: a sync's code, which the card's
    name stands in for, as stored and in words, and a field's words under Before and After."""
    own_words = _own_words(entry)
    names = [own_words[field] for field in entry.fields if field in own_words]
    if entry.action == "sync_run":
        detail = entry.detail or {}
        code = _said(detail.get("service")) or _said(detail.get("phase")) or _said(detail.get("route"))
        names += [code, code.replace("-", " ").replace("_", " ")]
    return names


def season_code(entry: AuditLogEntry) -> tuple[str, str, str] | None:
    """A `config` row's code, "budget.2027.session_1000001", taken apart. None for a setting that is no season's."""
    if entry.type != "settings" or entry.collection != "config":
        return None
    match = _SEASON_CODE.fullmatch(entry.target_label)
    return (match[1], match[2], match[3]) if match else None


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
        what = "a full sync" if service == "all" else f"the {_sync_name(service)} sync"
    elif route == "run-phase":
        phase = _said(detail.get("phase"))
        what = f"the {SYNC_PHASE.get(phase, phase)} phase"
    else:
        what = f"the {_sync_name(route)} sync"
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
        (word, before.get(field), after.get(field)) for field, word in _FEE_WORD.items() if field in entry.fields
    ]
    return _session_fact(entry.target_label or entry.record_id, changes, _said(detail.get("year")))


def _session_names(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    year = _said(detail.get("year"))
    if "names_given_for" in entry.fields:
        return f"kept the names of {entry.target_label}, which CampMinder called ({year})"
    before, after = entry.before or {}, entry.after or {}
    changes = [
        (word, before.get(field), after.get(field)) for field, word in _NAME_WORD.items() if field in entry.fields
    ]
    return _session_fact(entry.target_label or entry.record_id, changes, year)


def _session_fact(session: str, changes: list[tuple[str, Any, Any]], year: str, all_of_it: str = "") -> str:
    said = [(*_change_words(before, after, "changed"), word) for word, before, after in changes]
    first = said[0][0] if said else "changed"
    what = " and ".join(
        f"{word} {around}" if did == first else f"{did} its {word} {around}" for did, around, word in said
    )
    return f"{first} {session}'s {what or all_of_it} ({year})"


def _config(entry: AuditLogEntry, detail: Mapping[str, Any]) -> str:
    """A season's value or one session's figures on Manage > Registration, else a setting of Summer > Setup."""
    # What the code stands for: a session's name, or the setting's own (admin_audit_log_lines.py looks it up).
    called = _said(detail.get("called"))
    before, after = (entry.before or {}).get("value"), (entry.after or {}).get("value")
    category, year, key = season_code(entry) or ("", "", "")
    if key in _SEASON_VALUE:
        what, moved = _SEASON_VALUE[key]
        before, after = (None if value == "" else value for value in (before, after))
        did, around = ("changed", "") if before == after else _change_words(before, after, moved)
        return f"{did} the {year} {what} {around}"
    if category in _SESSION_FIGURES:
        all_of_it, figures = _SESSION_FIGURES[category]
        held = [(word, _figure(before, field), _figure(after, field)) for field, word in figures.items()]
        changes = [change for change in held if change[1] != change[2]]
        return _session_fact(called or f"session {key.removeprefix('session_')}", changes, year, all_of_it)
    return f"{_SETTING.get(entry.action, entry.action)} the setting {called or entry.target_label or entry.record_id}"


def _figure(value: Any, field: str) -> Any:
    """One figure of a session's row, None when blank. A grade of 0 is no grade."""
    figure = value.get(field) if isinstance(value, dict) else None
    return None if figure == 0 and field in _GRADES else figure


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
        case "session_names":
            return _session_names(entry, detail)
        case "geo_save" | "geo_undo":
            return _geo(entry, detail)
        case "sync_run":
            return _sync_run(detail)
        case "session_lineage":
            return _lineage(entry, detail)
        case "roll_forward":
            years = f"from {_said(detail.get('from_year'))} to {_said(detail.get('to_year'))}"
            return f"rolled the lodging registry forward {years} ({_said(detail.get('units_created')) or '0'} units)"
    if entry.collection == "config":
        return _config(entry, detail)
    target = entry.target_label or entry.record_id
    if entry.collection == "lodging_session_status":
        return f"set the weekend status of {target}"
    if entry.collection == "camp_sessions" and entry.fields == ["cancelled_at"]:
        season = f" ({year})" if (year := _said(detail.get("year"))) else ""
        if (entry.after or {}).get("cancelled_at"):
            return f"marked {target} as cancelled{season}"
        return f"took the cancelled mark off {target}{season}"
    noun = _LODGING_NOUN.get(entry.collection, entry.collection)
    # The Before and After cells leave a line's only field out, so the sentence says which it is.
    only = entry.fields[0] if entry.action == "update" and len(entry.fields) == 1 else ""
    which = f": {_own_words(entry).get(only, only.replace('_', ' '))}" if only else ""
    return f"{_MEMBER.get(entry.action, entry.action)} {noun} {target}{which}"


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
