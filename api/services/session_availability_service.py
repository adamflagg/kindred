"""Session availability service.

Computes the availability matrix: each session's enrolled and waitlisted campers, by gender and grade, and one status
for the whole session against its typed Max (``session_max``). The bunk plan is never read.
"""

from __future__ import annotations

import asyncio
from datetime import date
from typing import TYPE_CHECKING, Any, ClassVar

from bunking.camp_time import pacific_day
from bunking.logging_config import get_logger

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository

from api.schemas.session_availability import (
    AGSessionAvailability,
    GenderAvailability,
    SessionAvailability,
    SessionAvailabilityResponse,
    TeenSessionAvailability,
    WaitlistedPerson,
)
from api.services.season_pairing import ag_children, as_int, picked_in_its_season
from api.services.session_goals import never_ran
from api.services.session_max import SessionConfigs, cabin_max, max_status, own_max, session_configs, session_max
from api.utils.session_metrics import (
    SUMMER_TEEN_TYPES,
    Picked,
    get_person_from_expand,
    get_session_from_expand,
    get_summer_window,
    is_summer_teen_session,
    resolve_duration_sessions,
    teen_config_key,
    teen_display_name,
)

logger = get_logger(__name__)


def _stood_empty(cabin: Any, campers: int, today: date) -> bool:
    """An all-gender cabin that is over, and nobody was enrolled in it or waiting for it.

    Through its last day it stays on the page, as places to fill.
    """
    last_day = pacific_day(str(getattr(cabin, "end_date", "") or "")[:10])
    return not campers and last_day is not None and last_day < today


class SessionAvailabilityService:
    """Computes the session availability matrix from enrollment and each session's Max."""

    def __init__(self, repository: MetricsRepository) -> None:
        self.repository = repository

    _DEFAULT_SESSION_TYPES: ClassVar[list[str]] = ["main", "embedded", "ag", "quest"]

    async def calculate_availability(
        self,
        year: int,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
        today: date | None = None,
    ) -> SessionAvailabilityResponse:
        """Calculate session availability matrix for a year.

        With ``today``, as the Availability page asks, an all-gender cabin nobody slept in has no row (``_stood_empty``).
        Today reads every cabin: its AG line also carries last year's campers.
        """
        effective_types = session_types if session_types is not None else self._DEFAULT_SESSION_TYPES

        sessions, attendees, config_records = await asyncio.gather(
            self.repository.fetch_sessions(year, session_types=effective_types),
            self.repository.fetch_attendees_with_persons(year, status_filter=["enrolled", "waitlisted"]),
            self.repository.fetch_availability_config(year),
        )

        # Window-gate teen sessions: scit/tli must overlap the year's main-camp
        # window (excludes fall Family-Camp CIT, year-round Teen Interns, etc.).
        if any(getattr(s, "session_type", "") in SUMMER_TEEN_TYPES for s in sessions.values()):
            window = get_summer_window(sessions)
            if window is None:
                # Requested scope had no main sessions (e.g. teens-only), and no session said when its summer is:
                # fetch mains.
                window = get_summer_window(await self.repository.fetch_sessions(year, ["main"]))
            sessions = {
                sid: s
                for sid, s in sessions.items()
                if getattr(s, "session_type", "") not in SUMMER_TEEN_TYPES or is_summer_teen_session(s, window)
            }

        # Filter sessions by duration category
        if picked.lengths:
            duration_session_ids = resolve_duration_sessions(sessions, picked.lengths)
            sessions = {sid: s for sid, s in sessions.items() if sid in duration_session_ids}

        configs = session_configs(config_records)
        threshold = self._parse_threshold(config_records)

        # Build enrollment counts and waitlist data in a single pass
        enrollment, waitlist_data = self._process_attendees(sessions, attendees)

        def count(sid: int, key: str) -> int:
            return enrollment.get(sid, {}).get(key, 0)

        def held(sid: int) -> int:
            return count(sid, "enrolled_total") + count(sid, "waitlisted_total")

        # Build response
        result_sessions: list[SessionAvailability] = []
        result_ag: list[AGSessionAvailability] = []

        # Sort sessions by start_date
        sorted_sessions = sorted(
            sessions.values(),
            key=lambda s: getattr(s, "start_date", "") or "",
        )

        for idx, session in enumerate(sorted_sessions):
            cm_id = int(getattr(session, "cm_id", 0))
            session_type = getattr(session, "session_type", "")
            name = getattr(session, "name", "")

            # Teen sessions are aggregated separately into teen_sessions rows.
            if session_type in SUMMER_TEEN_TYPES:
                continue

            cfg = configs.get(cm_id, {})
            wl = waitlist_data.get(cm_id, {})
            if session_type == "ag":
                ag_max = cabin_max(configs, cm_id)
                # An empty cabin CampMinder dropped, with no Max or a 0: it adds nothing to its session's Max
                if never_ran(session, ag_max or None, held(cm_id)):
                    continue
                if today is not None and _stood_empty(session, held(cm_id), today):
                    continue
                parent = sessions.get(as_int(getattr(session, "parent_id", None)) or 0)
                ag_enrolled = count(cm_id, "enrolled_total")
                result_ag.append(
                    AGSessionAvailability(
                        session_cm_id=cm_id,
                        session_name=name,
                        parent_session_name=getattr(parent, "name", None),
                        min_grade=cfg.get("min_grade"),
                        max_grade=cfg.get("max_grade"),
                        enrolled=ag_enrolled,
                        waitlisted=count(cm_id, "waitlisted_total"),
                        max=ag_max,
                        status=max_status(ag_enrolled, ag_max, threshold),
                        waitlisted_by_grade=wl.get("by_grade_total", {}),
                        waitlisted_persons=wl.get("persons_total", []),
                    )
                )
                continue

            # Main / embedded / quest: counted with its all-gender cabins, as Today, Forecast and Overview count it
            cabins = ag_children(sessions, cm_id)
            enrolled = sum(count(s, "enrolled_total") for s in (cm_id, *cabins))
            limit, missing = session_max(cm_id, sessions, configs, held)

            def gender(key: str, sid: int = cm_id, wl: dict[str, Any] = wl) -> GenderAvailability:
                return GenderAvailability(
                    enrolled=count(sid, f"enrolled_{key}"),
                    waitlisted=count(sid, f"waitlisted_{key}"),
                    waitlisted_by_grade=wl.get(f"by_grade_{key}", {}),
                    waitlisted_persons=wl.get(f"persons_{key}", []),
                )

            result_sessions.append(
                SessionAvailability(
                    session_cm_id=cm_id,
                    session_name=name,
                    session_type=session_type,
                    sort_order=idx,
                    min_grade=cfg.get("min_grade"),
                    max_grade=cfg.get("max_grade"),
                    enrolled=enrolled,
                    max=limit,
                    max_missing=missing,
                    status=max_status(enrolled, limit, threshold),
                    girls=gender("F"),
                    boys=gender("M"),
                )
            )

        # Build aggregated teen rows (window-gated sessions already filtered above). With sessions picked, only a teen
        # program picked beside them: a session picked is never a teen program's (as on Forecast).
        picked_ids = picked_in_its_season(sessions, year, session_types, picked)
        teens = {
            sid: s
            for sid, s in sessions.items()
            if picked_ids is None or getattr(s, "session_type", "") in picked.kinds
        }
        teen_sessions = self._build_teen_availability_rows(teens, configs, enrollment, waitlist_data, threshold)

        # The picked sessions alone, with their all-gender cabins
        if picked_ids is not None:
            result_sessions = [s for s in result_sessions if s.session_cm_id in picked_ids]
            result_ag = [a for a in result_ag if a.session_cm_id in picked_ids]

        return SessionAvailabilityResponse(
            sessions=result_sessions,
            ag_sessions=result_ag,
            teen_sessions=teen_sessions,
            limited_threshold=threshold,
        )

    def _parse_threshold(self, config_records: list[Any]) -> int:
        """Extract limited_threshold from config records."""
        for rec in config_records:
            if getattr(rec, "config_key", "") == "limited_threshold":
                val = getattr(rec, "value", None)
                if isinstance(val, (int, float)):
                    return int(val)
        return 80

    def _process_attendees(
        self,
        sessions: dict[int, Any],
        attendees: list[Any],
    ) -> tuple[dict[int, dict[str, int]], dict[int, dict[str, Any]]]:
        """Count enrollment and build waitlist data in a single pass.

        Returns tuple:
            - enrollment: {session_cm_id: {enrolled_M, enrolled_F, enrolled_total,
              waitlisted_M, waitlisted_F, waitlisted_total}}
            - waitlist_data: {session_cm_id: {by_grade_F, by_grade_M, by_grade_total,
              persons_F, persons_M, persons_total}}
        """
        enrollment: dict[int, dict[str, int]] = {}
        waitlist_grouped: dict[int, dict[str, list[dict[str, Any]]]] = {}

        for att in attendees:
            person = get_person_from_expand(att)
            session = get_session_from_expand(att)
            if not person or not session:
                continue

            session_cm_id = int(getattr(session, "cm_id", 0))
            if session_cm_id not in sessions:
                continue

            gender = getattr(person, "gender", "")
            status = getattr(att, "status", "enrolled")

            # --- Enrollment counting (all statuses) ---
            if session_cm_id not in enrollment:
                enrollment[session_cm_id] = {}
            counts = enrollment[session_cm_id]

            if status == "waitlisted":
                counts[f"waitlisted_{gender}"] = counts.get(f"waitlisted_{gender}", 0) + 1
                counts["waitlisted_total"] = counts.get("waitlisted_total", 0) + 1
            else:
                # Treat all other statuses as enrolled
                counts[f"enrolled_{gender}"] = counts.get(f"enrolled_{gender}", 0) + 1
                counts["enrolled_total"] = counts.get("enrolled_total", 0) + 1

            # --- Waitlist detail collection (waitlisted only) ---
            if status == "waitlisted":
                grade = getattr(person, "grade", None)
                effective_date = getattr(att, "effective_date", "") or ""
                enrollment_date = getattr(att, "enrollment_date", "") or ""

                entry = {
                    "person_id": int(getattr(person, "cm_id", 0)),
                    "first_name": getattr(person, "first_name", ""),
                    "last_name": getattr(person, "last_name", ""),
                    "preferred_name": getattr(person, "preferred_name", None),
                    "grade": grade,
                    "effective_date": effective_date,
                    "enrollment_date": enrollment_date,
                }

                if session_cm_id not in waitlist_grouped:
                    waitlist_grouped[session_cm_id] = {}
                session_groups = waitlist_grouped[session_cm_id]

                if gender not in session_groups:
                    session_groups[gender] = []
                session_groups[gender].append(entry)

                if "total" not in session_groups:
                    session_groups["total"] = []
                session_groups["total"].append(entry)

        # --- Post-process: build per-grade counts and top-5 person lists ---
        waitlist_data: dict[int, dict[str, Any]] = {}

        for session_cm_id, session_groups in waitlist_grouped.items():
            session_result: dict[str, Any] = {}

            for gender_key, entries in session_groups.items():
                by_grade: dict[int, int] = {}
                for entry in entries:
                    grade = entry["grade"]
                    if grade is not None:
                        by_grade[grade] = by_grade.get(grade, 0) + 1

                sorted_entries = sorted(entries, key=lambda e: (e["effective_date"], e["enrollment_date"]))

                persons: list[WaitlistedPerson] = []
                for idx, entry in enumerate(sorted_entries[:5]):
                    persons.append(
                        WaitlistedPerson(
                            person_id=entry["person_id"],
                            first_name=entry["first_name"],
                            last_name=entry["last_name"],
                            preferred_name=entry["preferred_name"],
                            grade=entry["grade"],
                            position=idx + 1,
                        )
                    )

                session_result[f"by_grade_{gender_key}"] = by_grade
                session_result[f"persons_{gender_key}"] = persons

            waitlist_data[session_cm_id] = session_result

        return enrollment, waitlist_data

    def _build_teen_availability_rows(
        self,
        sessions: dict[int, Any],
        configs: SessionConfigs,
        enrollment: dict[int, dict[str, int]],
        waitlist_data: dict[int, dict[str, Any]],
        threshold: int,
    ) -> list[TeenSessionAvailability]:
        """Aggregate window-gated teen sessions into one row per teen session_type.

        SCIT merges all CIT + SIT sub-sessions; TLI is its own row.
        The grades and Max come from 'type:<name>' config keys.
        Emitted in SUMMER_TEEN_TYPES order (scit, then tli).
        """
        teen_cm_ids_by_type: dict[str, list[int]] = {}
        for sid, s in sessions.items():
            stype = getattr(s, "session_type", "")
            if stype in SUMMER_TEEN_TYPES:
                teen_cm_ids_by_type.setdefault(stype, []).append(int(getattr(s, "cm_id", sid)))

        rows: list[TeenSessionAvailability] = []
        for teen_type in SUMMER_TEEN_TYPES:  # deterministic order: scit, then tli
            cm_ids = teen_cm_ids_by_type.get(teen_type)
            if not cm_ids:
                continue
            cfg = configs.get(teen_config_key(teen_type), {})
            enrolled = sum(enrollment.get(c, {}).get("enrolled_total", 0) for c in cm_ids)
            waitlisted = sum(enrollment.get(c, {}).get("waitlisted_total", 0) for c in cm_ids)

            by_grade: dict[int, int] = {}
            persons: list[Any] = []
            for c in cm_ids:
                wl = waitlist_data.get(c, {})
                for g, n in (wl.get("by_grade_total", {}) or {}).items():
                    by_grade[g] = by_grade.get(g, 0) + n
                # Approximate union: each sub-session contributes its own top-N list,
                # so merged positions can collide (not a globally-ordered queue).
                # Acceptable for the small teen cohort; a true global ordering would
                # need enrollment-date fields that WaitlistedPerson drops.
                persons.extend(wl.get("persons_total", []) or [])

            limit = own_max(configs, teen_config_key(teen_type))
            rows.append(
                TeenSessionAvailability(
                    session_cm_id=0,
                    session_name=teen_display_name(teen_type),
                    session_type=teen_type,
                    min_grade=cfg.get("min_grade"),
                    max_grade=cfg.get("max_grade"),
                    enrolled=enrolled,
                    waitlisted=waitlisted,
                    max=limit,
                    status=max_status(enrolled, limit, threshold),
                    waitlisted_by_grade=by_grade,
                    waitlisted_persons=persons,
                )
            )
        return rows
