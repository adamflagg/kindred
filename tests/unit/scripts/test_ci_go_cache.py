"""Go CI caches are written by main only, and `go test` never serves cached results.

setup-go's own cache saves from whichever run first misses the key. With
`check-latest: true` the key moves on every Go patch release, so each PR saved
its own ~300 MB PR-scoped copy until a main run finally seeded one. And its
go.sum-keyed entry holds a non-race build, so the `-race` shards recompiled
every dependency on every run.

So every Go job sets `cache: false` and restores explicitly; only a push to main
saves, and only on a key miss. The `go-mod-` family has ONE writer, Go Lint: its
`go vet ./...` and `go build ./...` compile every package. Actions cache entries
are immutable, so four jobs saving one key meant the first to finish (Security
Audit, which compiles almost none of pocketbase) wrote a near-empty GOCACHE that
every other job then hit exactly and never replaced. The race shards (Go Tests) get their own
`go-race-` family and pass `-count=1`: a restored GOCACHE would otherwise start
serving cached test RESULTS, and these tests read pb_migrations, Caddyfiles and
frontend files that go test's input tracking cannot see.
"""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
CI_WORKFLOW = REPO_ROOT / ".github/workflows/ci.yml"

GO_JOBS = ["guard-self-tests", "go-lint", "security-audit", "tests-migrations", "tests-pocketbase", "tests-go"]
# One writer per key family: go-lint for `go-mod-`, tests-go for `go-race-`.
SAVING_JOBS = ["go-lint", "tests-go"]
RESTORE_ONLY_JOBS = [j for j in GO_JOBS if j not in SAVING_JOBS]
# Both halves: the `push:` trigger lists only main today, but the ref check keeps
# a branch later added to that trigger from saving branch-scoped copies again.
SAVE_ONLY_FROM_MAIN = ("github.event_name == 'push'", "github.ref == 'refs/heads/main'")
VERSION_OUTPUT = "steps.setup-go.outputs.go-version"


def _steps(job: str) -> list[dict[str, Any]]:
    wf = yaml.safe_load(CI_WORKFLOW.read_text())
    steps: list[dict[str, Any]] = wf["jobs"][job]["steps"]
    return steps


def _uses(job: str, prefix: str) -> list[dict[str, Any]]:
    return [s for s in _steps(job) if str(s.get("uses", "")).startswith(prefix)]


def _one(job: str, prefix: str) -> dict[str, Any]:
    found = _uses(job, prefix)
    assert len(found) == 1, f"{job}: expected one {prefix} step, found {len(found)}"
    return found[0]


@pytest.mark.parametrize("job", GO_JOBS)
def test_setup_go_has_an_id_and_its_own_cache_is_off(job):
    step = _one(job, "actions/setup-go@")
    assert step.get("id") == "setup-go"
    assert step["with"]["cache"] is False


@pytest.mark.parametrize("job", GO_JOBS)
def test_go_cache_is_restored_by_the_exact_go_patch(job):
    restore = _one(job, "actions/cache/restore@")
    assert restore["id"] == "go-cache"
    assert "~/go/pkg/mod" in restore["with"]["path"]
    assert "~/.cache/go-build" in restore["with"]["path"]
    key = restore["with"]["key"]
    # The full patch from setup-go's output, never the go_minor: check-latest
    # moves the patch and every patch invalidates every GOCACHE entry.
    assert VERSION_OUTPUT in key
    assert "go_minor" not in key
    assert "hashFiles('pocketbase/go.sum')" in key
    fallback = restore["with"]["restore-keys"].strip()
    assert VERSION_OUTPUT in fallback
    assert "hashFiles" not in fallback


@pytest.mark.parametrize("job", SAVING_JOBS)
def test_go_cache_is_saved_only_from_main_and_only_on_a_miss(job):
    save = _one(job, "actions/cache/save@")
    cond = save["if"]
    for clause in SAVE_ONLY_FROM_MAIN:
        assert clause in cond
    assert "steps.go-cache.outputs.cache-hit != 'true'" in cond
    restore = _one(job, "actions/cache/restore@")
    assert save["with"]["key"] == restore["with"]["key"]
    assert save["with"]["path"] == restore["with"]["path"]


@pytest.mark.parametrize("job", RESTORE_ONLY_JOBS)
def test_go_mod_family_has_a_single_writer(job):
    # A second writer races Go Lint on main, and whichever finishes first owns
    # the immutable entry -- see the module docstring.
    assert _uses(job, "actions/cache/save@") == []


def test_race_shards_use_their_own_cache_family_and_save_from_one_shard():
    restore = _one("tests-go", "actions/cache/restore@")
    assert restore["with"]["key"].startswith("go-race-")
    save = _one("tests-go", "actions/cache/save@")
    assert "matrix.shard == 0" in save["if"]
    # The other jobs hold a non-race build under a different family.
    for job in GO_JOBS[:-1]:
        assert _one(job, "actions/cache/restore@")["with"]["key"].startswith("go-mod-")


def test_save_runs_after_the_tests_so_it_captures_the_race_objects():
    steps = _steps("tests-go")
    run_at = next(i for i, s in enumerate(steps) if "go_test_shard.py" in s.get("run", ""))
    save_at = next(i for i, s in enumerate(steps) if str(s.get("uses", "")).startswith("actions/cache/save@"))
    assert save_at > run_at
    # `if: success()` is implicit: a failed shard must not seed the cache.
    assert "always()" not in steps[save_at]["if"]


def test_race_shards_pass_count_1_and_race_to_every_go_test():
    run = next(s["run"] for s in _steps("tests-go") if "go_test_shard.py" in s.get("run", ""))
    match = re.search(r"\n\s*-- (.*)", run)
    assert match is not None
    args = match.group(1).split()
    assert "-race" in args
    # A restored GOCACHE must never serve cached test results.
    assert "-count=1" in args


def test_new_cache_actions_are_sha_pinned_with_a_version_comment():
    text = CI_WORKFLOW.read_text()
    uses = re.findall(r"uses: (actions/cache/(?:restore|save)@\S+)(.*)", text)
    # At least the Go jobs' steps; a later cache step elsewhere is checked too,
    # not counted against them.
    assert len(uses) >= len(GO_JOBS) + len(SAVING_JOBS)
    for ref, rest in uses:
        assert re.search(r"@[0-9a-f]{40}$", ref), ref
        assert re.match(r"\s*# v\d+\.\d+\.\d+", rest), rest
