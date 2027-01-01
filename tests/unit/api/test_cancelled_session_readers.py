"""A cancelled session and its people are left out everywhere but Manage > Registration. What keeps that true is this
list: every Python file that reads `camp_sessions` or `attendees` either filters with api/utils/cancelled.py or is named
below, with why.

The Go half is pocketbase/main_cancelled_session_readers_test.go and the screens' is
frontend/src/utils/cancelledSessionReaders.test.ts: three lists, because CI runs each language's tests when that
language's files change.

The LANE lists are work left: a lane filters the file and takes it off (the test fails when a filtered file is still on
one). A file that must go on seeing a cancelled session moves to READS_ON_PURPOSE with the reason.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
ROOTS = ("api", "bunking", "scripts")

TABLES = frozenset({"camp_sessions", "attendees"})
TABLE_CONSTANTS = frozenset({"CAMP_SESSIONS", "ATTENDEES"})
# A relation that leads to one of the two tables: what an expand asks for.
RELATIONS = frozenset({"session", "attendee"})
FILTERS = frozenset({"is_cancelled", "RUNNING_FILTER", "RUNNING_SIGN_UPS_FILTER"})

# ---------------------------------------------------------------------------------------------------------------------
# Work left
# ---------------------------------------------------------------------------------------------------------------------

LANE_3_ANALYTICS = {
    "api/services/metrics_repository.py": "fetch_sessions and every sign-up read; fetch_lineage_sessions stays whole",
    "api/services/metrics_sql_repository.py": "the same reads in SQL; fetch_explorer_sessions stays whole (Session Lineage hides them itself)",
}

LANE_4_BOARDS_AND_LISTS = {
    # Weekends, the camper and family pages, Jotform, Geo Data
    "api/services/geo_service.py": "the people counted on Geo Data and on Analytics > Geographic",
}

LANE_5_CAMPERSHIPS = {
    "api/services/aid_sync_inputs.py": "the season's sign-ups every aid page is built from",
    "api/services/financial_aid_development_repository.py": "past seasons at camp, for Development",
    "api/services/financial_aid_intake_repository.py": "what a form's family is enrolled in, and the session pickers",
    "api/services/financial_aid_past_seasons_repository.py": "a family's past seasons",
    "api/services/financial_aid_repository.py": "the sessions a request may name",
    "api/services/financial_aid_rules_service.py": "the sessions on Rules",
}

# ---------------------------------------------------------------------------------------------------------------------
# Not work
# ---------------------------------------------------------------------------------------------------------------------

READS_ON_PURPOSE = {
    "api/services/admin_audit_log_lines.py": "the Audit Log names the session a line is about, also a cancelled one",
    "api/services/financial_aid_decisions_repository.py": "finds what changed since a price was worked out; being marked "
    "cancelled is such a change",
    "api/services/run_tagging.py": "names the session of a run that was already let through",
    "api/services/season_facts_repository.py": "each session's fee: aid on a cancelled one keeps its price, and a fee "
    "comes back with its session",
    "api/services/session_names_service.py": "a new session takes the names of the one it continues, cancelled or not",
}

# These read one session's rows after something else found the session, and that does not find a cancelled one. A new way
# into one of them has to ask first too.
ASKED_FIRST = {
    # api/services/session_context.py answers 404, or the session's graph routes do (session_utils.py)
    "api/routers/solver.py": "every run, check and save of a run; a run of a cancelled session fails as one of no session",
    "api/routers/validation.py": "Post-check",
    "api/services/id_cache.py": "the record ids of a session that was found",
    "api/services/solver_runner.py": "ties a run's record to its session, also when the mark came while it ran",
    "api/services/subject_note_service.py": "a board's notes",
    "api/services/summer_scenario_write_service.py": "the cabins a new plan starts with",
    "bunking/graph/optimized_graph_builder.py": "the session's graph",
    "bunking/satisfaction/aggregate.py": "the satisfaction counts of a board",
    # session_repository.py names the season's sessions, without the cancelled ones
    "bunking/sync/bunk_request_processor/integration/original_requests_loader.py": "whose answers are read",
}

# The table's name as a word: a list of what a sync job writes, a job of the same name, a key of a dict.
NAMES_ONLY = {
    "api/constants/collections.py",
    "api/constants/sync_job_writes.py",
    "api/services/admin_audit_log_words.py",
    "api/services/aid_season_cache.py",
    "api/services/financial_aid_form_intake_cache.py",
    "api/services/financial_aid_to_place.py",
    "api/services/retention_trends_service.py",
}

# Run by hand or by CI, and no page or export reads what they print: they build and check test data.
TOOLS = {
    "scripts/check_session_lineages.py",
    "scripts/ci/validate_migrations.py",
    "scripts/dev/seed_container_consent_demo.py",
    "scripts/setup/synthetic/build_synthetic_db.py",
    "scripts/setup/synthetic/column_policy.py",
    "scripts/setup/synthetic/debrand.py",
    "scripts/setup/synthetic/scan_leaks.py",
    "scripts/setup/synthetic/select_subset.py",
}

WORK_LEFT = (LANE_3_ANALYTICS, LANE_4_BOARDS_AND_LISTS, LANE_5_CAMPERSHIPS)
LISTS = (*WORK_LEFT, READS_ON_PURPOSE, ASKED_FIRST, NAMES_ONLY, TOOLS)


def _is_relation_list(text: str, *, expand: bool) -> bool:
    """`person,session`, `expand.session.cm_id,year`; a single word only where it is known to be an expand."""
    parts = text.replace(" ", "").split(",")
    if len(parts) == 1 and not expand and not text.startswith("expand."):
        return False
    if not all(part.replace(".", "").replace("_", "").isalnum() for part in parts):
        return False
    return any(RELATIONS & set(part.split(".")) for part in parts)


def _in_sql_or_url(text: str) -> bool:
    words = text.lower().replace("(", " ").split()
    after = {words[i + 1] for i, word in enumerate(words[:-1]) if word in ("from", "join")}
    return bool(after & TABLES) or any(f"collections/{table}" in text for table in TABLES)


def _strings(node: ast.AST) -> list[str]:
    return [n.value for n in ast.walk(node) if isinstance(n, ast.Constant) and isinstance(n.value, str)]


def scan(source: str) -> tuple[bool, bool]:
    """Whether a file reads one of the two tables, and whether it asks if a session is cancelled."""
    tree = ast.parse(source)
    prose = {id(n.value) for n in ast.walk(tree) if isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant)}
    reads = filters = False
    for node in ast.walk(tree):
        match node:
            case ast.Name(id=name, ctx=ast.Load()) | ast.Attribute(attr=name):
                reads |= name in TABLE_CONSTANTS
                filters |= name in FILTERS
            case ast.Constant(value=str(text)) if id(node) not in prose:
                reads |= text in TABLES or _in_sql_or_url(text) or _is_relation_list(text, expand=False)
            case ast.keyword(arg="expand", value=value):
                reads |= any(_is_relation_list(text, expand=True) for text in _strings(value))
            case ast.Dict(keys=keys, values=values):
                for key, value in zip(keys, values, strict=True):
                    if isinstance(key, ast.Constant) and key.value == "expand":
                        reads |= any(_is_relation_list(text, expand=True) for text in _strings(value))
    return reads, filters


@pytest.fixture(scope="module")
def scanned() -> dict[str, tuple[bool, bool]]:
    files = [path for root in ROOTS for path in (REPO / root).rglob("*.py")]
    assert len(files) > 300, "this is not the repo"
    return {str(path.relative_to(REPO)): scan(path.read_text()) for path in files}


def test_every_reader_filters_or_is_on_the_list(scanned: dict[str, tuple[bool, bool]]) -> None:
    listed = {path for group in LISTS for path in group}
    loose = sorted(path for path, (reads, filters) in scanned.items() if reads and not filters and path not in listed)
    assert not loose, (
        "These read camp_sessions or attendees and never ask whether the session was cancelled. Filter with "
        f"api/utils/cancelled.py, or add the file to READS_ON_PURPOSE or ASKED_FIRST with the reason: {loose}"
    )


def test_the_list_holds_only_what_is_still_true(scanned: dict[str, tuple[bool, bool]]) -> None:
    gone = sorted(path for group in LISTS for path in group if not scanned.get(path, (False, False))[0])
    assert not gone, f"These no longer read either table, or moved: take them off the list: {gone}"
    done = sorted(path for group in WORK_LEFT for path in group if scanned[path][1])
    assert not done, f"These filter now: take them off their lane's list: {done}"


def test_no_file_is_on_two_lists() -> None:
    paths = [path for group in LISTS for path in group]
    assert sorted(paths) == sorted(set(paths))


@pytest.mark.parametrize(
    "source",
    [
        'pb.collection("camp_sessions").get_full_list()',
        "page(ATTENDEES, {})",
        "page(collections.CAMP_SESSIONS, {})",
        'db.execute("SELECT id FROM camp_sessions WHERE year = ?")',
        'db.execute(f"SELECT 1 FROM persons p JOIN  attendees a ON {clause}")',
        'get("/api/collections/attendees/records")',
        'page(BUNK_PLANS, expand="session")',
        'page(BUNK_PLANS, {"expand": "bunk,session"})',
        'page(BUNK_PLANS, {"expand": "person,session" if wide else "person"})',
        'EXPAND = "person,bunk,session"',
        'page(LOCKS, {"expand": "attendee.person"})',
    ],
)
def test_the_scan_sees_a_read(source: str) -> None:
    assert scan(source) == (True, False)


@pytest.mark.parametrize(
    "source",
    [
        '"""Reads nothing from camp_sessions."""',
        "x = 1  # the attendees of a session",
        'page(BUNK_PLANS, {"expand": "bunk,person"})',
        'row["session"]',
        'log("Failed to load session lineages, continuing")',
    ],
)
def test_the_scan_passes_over_words(source: str) -> None:
    assert scan(source) == (False, False)


@pytest.mark.parametrize(
    "asks", ["is_cancelled(s)", 'f"year = 1 && {RUNNING_FILTER}"', "cancelled.RUNNING_SIGN_UPS_FILTER"]
)
def test_the_scan_sees_a_filter(asks: str) -> None:
    assert scan(f"page(CAMP_SESSIONS, {asks})") == (True, True)
