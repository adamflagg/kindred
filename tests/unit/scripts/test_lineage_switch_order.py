"""The session lineage edit route may be switched on only in a safe order.

An image that still loads the private lineage file at boot deletes every row the
file does not name, so an edit saved while one runs is erased by the next restart.
Hence, in this tree:

- the edit route is registered => the loader only seeds an empty table, AND the
  file is not baked into the image;
- the frontend calls the route => the route is registered.

This reads `main.go` alone for the registration. That nothing else in
`pocketbase/` may register it is `TestOnlyMainMayRegisterTheEditRoute`
(`pocketbase/lineage/edit_test.go`), which runs whenever a Go file changes.
Neither can see which image production runs; the release steps check that.
"""

import json
import re
from collections.abc import Iterator
from fnmatch import fnmatch
from pathlib import Path
from typing import Any

import pytest
import yaml

from tests.unit.scripts.test_ci_path_filters import _matches, _patterns_gating

REPO_ROOT = Path(__file__).parents[3]
MAIN_GO = "pocketbase/main.go"
RECONCILE_GO = "pocketbase/lineage/reconcile.go"
CD_YML = ".github/workflows/cd.yml"
DOCKERFILE = "docker/Dockerfile.pocketbase"

FRONTEND_SRC = REPO_ROOT / "frontend/src"
# The one folder whose code may call the route, so ci.yml needs to watch only it.
FRONTEND_HOME = "hooks/lineage/"
ROWS_PATH = "lineage/rows"
PRIVATE_FILE = "config/session_lineages.json"


# --- Reading the four facts -------------------------------------------------

# One pass over strings AND comments, so a `//` inside a string is not a comment
# and a quote inside a comment is not a string.
_GO_TOKEN = re.compile(
    r"""(?P<text>"(?:\\.|[^"\\\n])*"|`[^`]*`|'(?:\\.|[^'\\\n])+')|//[^\n]*|/\*.*?\*/""",
    re.DOTALL,
)


def go_code(source: str) -> str:
    """Go source with every comment blanked and every string emptied."""
    return _GO_TOKEN.sub(lambda m: '""' if m["text"] else " ", source)


def _names(identifier: str, source: str) -> bool:
    return re.search(rf"\b{identifier}\b", go_code(source)) is not None


def route_registered(main_go: str) -> bool:
    # Any mention counts, not only a call: an import alias, a line break after the
    # dot or a function value would each hide a call from a stricter pattern.
    return _names("RegisterEditRoute", main_go)


def seed_only(main_go: str, reconcile_go: str) -> bool:
    bound = re.findall(r"\bloadSessionLineagesFn\s*=\s*([\w.\s]*?\w)\s*(?:\n|;|$)", go_code(main_go))
    # `loadAtBoot` is where today's loader reconciles, so a renamed wrapper around it is no better.
    reconciles = any(_names(name, main_go) for name in ("LoadAtBoot", "Reconcile")) or _names(
        "[lL]oadAtBoot", reconcile_go
    )
    seeder_exists = re.search(r"\bfunc\s+SeedIfEmpty\s*\(", go_code(reconcile_go)) is not None
    return bound == ["lineage.SeedIfEmpty"] and seeder_exists and not reconciles


def _covers(pattern: str) -> bool:
    """Does a path, glob or folder take the private file along?"""
    pattern = pattern.strip("\"'").removeprefix("./").rstrip("/")
    parents = [str(p) for p in Path(PRIVATE_FILE).parents]
    return any(fnmatch(target, pattern or ".") for target in (PRIVATE_FILE, *parents))


def _values_of(key: str, node: Any) -> Iterator[Any]:
    if isinstance(node, dict):
        for k, v in node.items():
            if k == key:
                yield v
            yield from _values_of(key, v)
    elif isinstance(node, list):
        for item in node:
            yield from _values_of(key, item)


def cd_carries_the_file(cd_yml: str) -> bool:
    (images,) = _values_of("IMAGES_JSON", yaml.safe_load(cd_yml))
    (pocketbase,) = [i for i in json.loads(images) if i["key"] == "pocketbase"]
    return any(_covers(path) for path in pocketbase["private_paths"])


def dockerfile_copies_the_file(dockerfile: str) -> bool:
    lines = [line for line in dockerfile.splitlines() if not line.lstrip().startswith("#")]
    for instruction in re.sub(r"\\\n", " ", "\n".join(lines)).splitlines():
        words = re.sub(r"[\[\],]", " ", instruction).split()
        if not words or words[0].upper() not in ("COPY", "ADD"):
            continue
        flags = [w for w in words[1:] if w.startswith("--")]
        if any(f.startswith("--from=") for f in flags):
            continue  # copied from another stage or image, not from the build context
        sources = [w for w in words[1:] if not w.startswith("--")][:-1]
        if any(_covers(s) for s in sources):
            return True
    return False


def files_calling_the_route(src: Path) -> list[str]:
    """Non-test frontend files that name the rows path, relative to `src`."""
    found = []
    for path in sorted([*src.rglob("*.ts"), *src.rglob("*.tsx")]):
        name = path.relative_to(src).as_posix()
        if ".test." in name or name.startswith("test/"):
            continue
        if ROWS_PATH in path.read_text():
            found.append(name)
    return found


def broken_rules(main_go: str, reconcile_go: str, cd_yml: str, dockerfile: str, frontend_calls_rows: bool) -> list[str]:
    registered = route_registered(main_go)
    broken = []
    if registered and not seed_only(main_go, reconcile_go):
        broken.append("the edit route is registered but the loader still reconciles: a restart would erase edits")
    if registered and (cd_carries_the_file(cd_yml) or dockerfile_copies_the_file(dockerfile)):
        broken.append("the edit route is registered but the file is still baked into the image")
    if frontend_calls_rows and not registered:
        broken.append("the frontend calls the rows path but the edit route is not registered")
    return broken


def read_the_tree() -> tuple[str, str, str, str, bool]:
    main_go, reconcile_go, cd_yml, dockerfile = (
        (REPO_ROOT / p).read_text() for p in (MAIN_GO, RECONCILE_GO, CD_YML, DOCKERFILE)
    )
    return main_go, reconcile_go, cd_yml, dockerfile, bool(files_calling_the_route(FRONTEND_SRC))


# --- This tree --------------------------------------------------------------


def test_the_switch_order_holds_in_this_tree() -> None:
    assert broken_rules(*read_the_tree()) == []


def test_only_the_lineage_hooks_name_the_rows_path() -> None:
    assert [f for f in files_calling_the_route(FRONTEND_SRC) if not f.startswith(FRONTEND_HOME)] == []


@pytest.mark.parametrize(
    "path", [MAIN_GO, RECONCILE_GO, CD_YML, DOCKERFILE, f"frontend/src/{FRONTEND_HOME}useLineageEdit.ts"]
)
def test_the_python_job_runs_when_any_input_of_this_guard_changes(path: str) -> None:
    """A skipped job counts as green, so an unwatched input would switch the guard off."""
    assert _matches(path, _patterns_gating("tests-python"))


# --- The rules, on small fake sources ---------------------------------------

MAIN = """package main
import "github.com/camp/kindred/pocketbase/lineage"
var (
	loadSessionLineagesFn = lineage.LoadAtBoot
)
func routes(e *core.ServeEvent) {
	lineage.RegisterRoutes(e)
}
"""
ROUTE_ON = MAIN.replace("lineage.RegisterRoutes(e)", "lineage.RegisterRoutes(e)\n\tlineage.RegisterEditRoute(e)")
ROUTE_ON_SEEDING = ROUTE_ON.replace("lineage.LoadAtBoot", "lineage.SeedIfEmpty")
RECONCILES = "package lineage\nfunc Reconcile() {}\nfunc LoadAtBoot(app core.App) (bool, error) {}\n"
SEED_ONLY = "package lineage\nfunc Reconcile() {}\nfunc SeedIfEmpty(app core.App) bool {}\n"


def cd(*paths: str) -> str:
    images = json.dumps(
        [{"key": "api", "private_paths": ["config"]}, {"key": "pocketbase", "private_paths": list(paths)}]
    )
    return yaml.safe_dump({"jobs": {"detect-changes": {"steps": [{"env": {"IMAGES_JSON": images}}]}}})


CD_WITH, CD_WITHOUT = cd("config/branding.local.json", PRIVATE_FILE), cd("config/branding.local.json")
BRANDING_COPY = "FROM x\nCOPY --link config/branding*.json /app/config/\n"
DOCKER_WITH = BRANDING_COPY + "COPY --link --chown=1:1 config/session_lineages*.json /app/config/\n"

TODAY: dict[str, Any] = {
    "main_go": MAIN,
    "reconcile_go": RECONCILES,
    "cd_yml": CD_WITH,
    "dockerfile": DOCKER_WITH,
    "frontend_calls_rows": False,
}
SWITCHED: dict[str, Any] = {
    "main_go": ROUTE_ON_SEEDING,
    "reconcile_go": SEED_ONLY,
    "cd_yml": CD_WITHOUT,
    "dockerfile": BRANDING_COPY,
    "frontend_calls_rows": False,
}

LOADER, BAKED, UNREGISTERED = (
    "the loader still reconciles",
    "the file is still baked",
    "the edit route is not registered",
)


def named(sources: dict[str, Any]) -> list[str]:
    """Which of the three rules are broken, by their distinctive words."""
    broken = broken_rules(**sources)
    hits = [w for w in (LOADER, BAKED, UNREGISTERED) if any(w in rule for rule in broken)]
    assert len(hits) == len(broken), broken
    return hits


def test_nothing_is_wrong_while_the_route_is_off() -> None:
    assert named(TODAY) == []


@pytest.mark.parametrize(
    ("change", "words"),
    [
        ({"main_go": ROUTE_ON}, [LOADER, BAKED]),
        # Seeding must be bound in main.go and defined in reconcile.go: half of it is not enough.
        ({"main_go": ROUTE_ON, "reconcile_go": SEED_ONLY}, [LOADER, BAKED]),
        ({"main_go": ROUTE_ON_SEEDING}, [LOADER, BAKED]),
        ({"main_go": ROUTE_ON_SEEDING, "reconcile_go": SEED_ONLY}, [BAKED]),
        ({"frontend_calls_rows": True}, [UNREGISTERED]),
    ],
)
def test_each_wrong_order_is_named(change: dict[str, Any], words: list[str]) -> None:
    assert named(TODAY | change) == words


@pytest.mark.parametrize("frontend_calls_rows", [False, True])
def test_switching_everything_on_is_fine(frontend_calls_rows: bool) -> None:
    assert named(SWITCHED | {"frontend_calls_rows": frontend_calls_rows}) == []


@pytest.mark.parametrize(
    "change",
    [
        {"cd_yml": CD_WITH},
        {"cd_yml": cd("config")},
        {"cd_yml": cd("config/")},
        {"cd_yml": cd("config/*.json")},
        {"dockerfile": DOCKER_WITH},
        {"dockerfile": "COPY config/session_lineages.json /app/config/"},
        {"dockerfile": "COPY --link \\\n  config/branding.json \\\n  config/session_lineages.json \\\n  /app/config/"},
        {"dockerfile": "COPY --link \\\n  # why\n  config/session_lineages.json /app/config/"},
        {"dockerfile": 'COPY ["config/session_lineages.json", "/app/config/"]'},
        {"dockerfile": "copy config/ /app/config/"},
        {"dockerfile": "ADD . /app"},
    ],
)
def test_every_way_of_baking_the_file_is_seen(change: dict[str, Any]) -> None:
    assert named(SWITCHED | change) == [BAKED]


@pytest.mark.parametrize(
    "dockerfile",
    [
        "# COPY config/session_lineages*.json /app/config/",
        "COPY --from=builder /config /config",
        "COPY pocketbase/ ./",
    ],
)
def test_other_copies_do_not_bake_the_file(dockerfile: str) -> None:
    assert named(SWITCHED | {"dockerfile": dockerfile}) == []


@pytest.mark.parametrize(
    "call",
    [
        "lineage.RegisterEditRoute(e)",
        "ln.RegisterEditRoute(e)",
        "lineage.\n\t\tRegisterEditRoute(e)",
        "lineage. /* why */ RegisterEditRoute (e)",
        "f := lineage.RegisterEditRoute\n\tf(e)",
        'log("https://x"); lineage.RegisterEditRoute(e)',
        "log(`/*`); lineage.RegisterEditRoute(e) // */",
        "sep('\"'); lineage.RegisterEditRoute(e)",
    ],
)
def test_no_spelling_hides_the_registration(call: str) -> None:
    assert route_registered(MAIN.replace("lineage.RegisterRoutes(e)", call))


@pytest.mark.parametrize(
    "text",
    [
        "// lineage.RegisterEditRoute(e)",
        "/* later:\n\tlineage.RegisterEditRoute(e)\n*/",
        'log("lineage.RegisterEditRoute(e)")',
        "lineage.RegisterEditRouteLater(e)",
    ],
)
def test_a_comment_or_a_string_is_not_a_registration(text: str) -> None:
    assert not route_registered(MAIN.replace("lineage.RegisterRoutes(e)", text))


@pytest.mark.parametrize(
    "binding",
    [
        "loadSessionLineagesFn = lineage.LoadAtBoot // lineage.SeedIfEmpty",
        "// loadSessionLineagesFn = lineage.SeedIfEmpty\n\tloadSessionLineagesFn = lineage.LoadAtBoot",
        "loadSessionLineagesFn = lineage.SeedIfEmpty\n\tother = lineage.LoadAtBoot",
        "loadSessionLineagesFn = lineage.SeedIfEmpty\n)\nfunc init() {\n\tloadSessionLineagesFn = mine\n}\nvar (",
        "loadSessionLineagesFn = lineage.SeedIfEmptyThenReconcile",
    ],
)
def test_a_loader_that_may_still_reconcile_is_not_seed_only(binding: str) -> None:
    main_go = ROUTE_ON.replace("loadSessionLineagesFn = lineage.LoadAtBoot", binding)
    assert named(SWITCHED | {"main_go": main_go}) == [LOADER]


def test_a_seeder_that_is_the_old_loader_renamed_is_not_seed_only() -> None:
    renamed = SEED_ONLY + "func loadAtBoot(app core.App, path string, found bool) (bool, error) {}\n"
    assert named(SWITCHED | {"reconcile_go": renamed}) == [LOADER]


def test_frontend_calls_are_found_and_tests_are_not(tmp_path: Path) -> None:
    for name in ("hooks/lineage/useLineageEdit.ts", "pages/Stray.tsx", "hooks/lineage/a.test.ts", "test/mock.ts"):
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("fetchWithAuth('/api/custom/lineage/rows')")
    (tmp_path / "audit.ts").write_text("fetchWithAuth('/api/custom/lineage/audit')")
    assert files_calling_the_route(tmp_path) == ["hooks/lineage/useLineageEdit.ts", "pages/Stray.tsx"]
