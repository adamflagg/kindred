"""The tests that start their own PocketBase run in CI and can fail it (kindred#2773).

`tests/integration/pocketbase/` skipped itself in CI from the day it was written, so it protected nobody. Three things
bring that back without anyone noticing: a path that stops starting the job (CI Gate counts a skipped job as OK), a job
that CI Gate does not read, and a run in which every test skips because there is no server to start.
"""

import re
from pathlib import Path

import pytest

from tests.integration.pocketbase import conftest as scratch
from tests.unit.scripts.test_ci_job_consolidation import _env_reading, _jobs, _run_gate
from tests.unit.scripts.test_ci_path_filters import _matches, _patterns_gating, _tracked, _workspace_modules

FOLDER = "tests/integration/pocketbase"


def _job() -> str:
    """The CI job that runs the folder, found by its command, not by its name."""
    found = [name for name, job in _jobs().items() if any(FOLDER in st.get("run", "") for st in job.get("steps", []))]
    assert len(found) == 1, f"expected one CI job running {FOLDER}, got {found}"
    return str(found[0])


def test_the_job_builds_the_server_first_and_does_not_skip_the_tests() -> None:
    steps = _jobs()[_job()]["steps"]
    [run_at] = [i for i, st in enumerate(steps) if FOLDER in st.get("run", "")]
    [build_at] = [i for i, st in enumerate(steps) if "go build -o pocketbase ." in st.get("run", "")]
    assert build_at < run_at
    assert steps[build_at]["working-directory"] == "./pocketbase"
    assert steps[run_at]["env"]["SKIP_POCKETBASE_TESTS"] == "false"
    assert not [st["name"] for st in steps if st.get("continue-on-error")]


@pytest.mark.parametrize(
    "inputs",
    [
        (f"{FOLDER}/**", ":(glob)tests/*.py", ":(glob)tests/integration/*.py"),
        # git's own `*` crosses `/`, so these take in the top-level files too; `api/**/*.py` would leave them out.
        ("api/*.py", "bunking/*.py"),
        ("pocketbase/*.go", "pocketbase/go.sum", "pocketbase/pb_migrations/**", "go.work"),
        tuple(f"{module}/go.mod" for module in _workspace_modules()),
        ("pyproject.toml", "uv.lock", ".python-version"),
        (".github/workflows/ci.yml",),
    ],
    ids=["the tests", "the API", "the server", "the Go modules", "the tools", "the job itself"],
)
def test_a_change_to_anything_the_job_runs_starts_it(inputs: tuple[str, ...]) -> None:
    patterns = _patterns_gating(_job())
    assert [f for f in _tracked(*inputs) if not _matches(f, patterns)] == []


def test_a_frontend_change_does_not_start_it() -> None:
    patterns = _patterns_gating(_job())
    assert [f for f in _tracked("frontend/**") if _matches(f, patterns)] == []


def test_ci_gate_waits_for_the_job_and_fails_with_it() -> None:
    job = _job()
    assert job in _jobs()["summary"]["needs"]
    result = _env_reading(f"needs.{job}.result")
    for bad in ("failure", "cancelled"):
        gate = _run_gate({result: bad})
        assert gate.returncode == 1
        assert re.search("real PocketBase", gate.stdout)
    assert _run_gate({result: "skipped"}).returncode == 0


def test_a_missing_server_fails_a_run_that_asked_for_these_tests(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(scratch, "_BINARY", tmp_path / "pocketbase")

    monkeypatch.setenv("SKIP_POCKETBASE_TESTS", "false")
    with pytest.raises(pytest.fail.Exception, match="no PocketBase binary"):
        scratch.require_binary()

    monkeypatch.delenv("SKIP_POCKETBASE_TESTS")
    with pytest.raises(pytest.skip.Exception, match="no PocketBase binary"):
        scratch.require_binary()
