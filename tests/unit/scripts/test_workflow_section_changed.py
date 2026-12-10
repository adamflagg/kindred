"""Tests for scripts/ci/workflow_section_changed.py, the Go jobs' ci.yml gate.

`.github/workflows/ci.yml` used to sit in the `go` paths-filter whole, so any
edit to it -- a hadolint bump in docker-lint, a zizmor pin, a comment in an
unrelated job -- ran all three -race shards and the migrations job. The
filter entry exists for one guarantee: a PR that edits a Go job's own
definition (its matrix, its flags, its gate) must run that job, or it ships
having never run (kindred#2680 is that failure, for go-lint). The script keeps
that guarantee and drops the rest: it compares the base and head ci.yml after
YAML-parsing and says `true` only when a section a Go job depends on changed.

Two properties matter more than the saving, and most of this file is them:

- it fails OPEN. Anything it cannot compare -- no base, a zero base, a
  workflow_dispatch, an unreadable or unparseable base -- runs the Go jobs;
- the section list is DERIVED from ci.yml, so a Go-gated job added later is
  covered the moment its gate is written. The real-workflow tests at the end
  pin that against the live file, job by job.
"""

import copy
import importlib.util
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath
from types import ModuleType
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
SCRIPT_PATH = REPO_ROOT / "scripts" / "ci" / "workflow_section_changed.py"
CI_WORKFLOW = REPO_ROOT / ".github/workflows/ci.yml"
GATES = ("go", "migrations")
OUTPUT = "goJobDef"
SHA = "a" * 40


def _load_module() -> ModuleType:
    spec = importlib.util.spec_from_file_location("workflow_section_changed", SCRIPT_PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["workflow_section_changed"] = module
    spec.loader.exec_module(module)
    return module


mod = _load_module()


# A small workflow with the same shape as ci.yml: detect-changes exporting a
# paths-filter result, a non-filter output computed by its own step, and the
# self-diff output; one Go-gated job; one job gated on something else.
BASE: dict[str, Any] = {
    "name": "CI",
    "on": {"pull_request": None},
    "permissions": {"contents": "read"},
    "jobs": {
        "detect-changes": {
            "runs-on": "ubuntu-latest",
            "outputs": {
                "go": "${{ steps.filter.outputs.go }}",
                "shell": "${{ steps.filter.outputs.shell }}",
                "go_minor": "${{ steps.go.outputs.go_minor }}",
                "goJobDef": "${{ steps.jobdef.outputs.goJobDef }}",
            },
            "steps": [
                {"name": "Checkout code", "uses": "actions/checkout@x"},
                {
                    "name": "Check for file changes",
                    "id": "filter",
                    "uses": "dorny/paths-filter@x",
                    "with": {"filters": "go:\n  - 'pocketbase/**'\nshell:\n  - '**/*.sh'\n"},
                },
                {"name": "Read the Go minor", "id": "go", "run": "echo go_minor=1.27"},
                {"name": "Go job definition", "id": "jobdef", "run": "python3 scripts/ci/workflow_section_changed.py"},
            ],
        },
        "tests-go": {
            "needs": "detect-changes",
            "if": "needs.detect-changes.outputs.go == 'true' || needs.detect-changes.outputs.goJobDef == 'true'",
            "strategy": {"matrix": {"shard": [0, 1, 2]}},
            "steps": [
                {"uses": "actions/setup-go@x", "with": {"go-version": "${{ needs.detect-changes.outputs.go_minor }}"}},
                {"run": "go test -race ./..."},
            ],
        },
        "shell-lint": {
            "needs": "detect-changes",
            "if": "needs.detect-changes.outputs.shell == 'true'",
            "steps": [{"name": "Shell script linting", "run": "bash scripts/ci/shellcheck-all.sh"}],
        },
    },
}


def _dump(wf: dict[str, Any]) -> str:
    return yaml.safe_dump(wf, sort_keys=False)


def _decide(head: dict[str, Any], *, base: dict[str, Any] | None = None, event: str = "pull_request") -> bool:
    changed, _reason = mod.decide(
        event=event,
        base_sha=SHA,
        base_text=_dump(BASE if base is None else base),
        head_text=_dump(head),
        gates=GATES,
        output=OUTPUT,
    )
    return bool(changed)


def _edited(path: list[Any], value: Any, wf: dict[str, Any] | None = None) -> dict[str, Any]:
    out = copy.deepcopy(BASE if wf is None else wf)
    node = out
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    return out


# --- the comparison -----------------------------------------------------------


def test_an_identical_workflow_is_unchanged():
    assert _decide(copy.deepcopy(BASE)) is False


def test_an_unrelated_job_edit_does_not_run_the_go_jobs():
    head = _edited(["jobs", "shell-lint", "steps", 0, "name"], "Shell lint (renamed)")
    assert _decide(head) is False


def test_an_unrelated_new_job_does_not_run_the_go_jobs():
    head = _edited(["jobs", "docs-lint"], {"if": "needs.detect-changes.outputs.shell == 'true'", "steps": []})
    assert _decide(head) is False


def test_a_paths_filter_edit_does_not_run_the_go_jobs():
    """The filter strings are policed by test_ci_path_filters.py, not by running Go."""
    head = _edited(["jobs", "detect-changes", "steps", 1, "with", "filters"], "go:\n  - 'pocketbase/**/*.go'\n")
    assert _decide(head) is False


def test_a_comment_or_layout_only_change_is_unchanged():
    """The comparison is on parsed YAML, so a comment inside a Go job is not a change."""
    text = _dump(BASE)
    head_text = text.replace("tests-go:\n", "tests-go:\n    # a comment\n", 1)
    assert head_text != text
    changed, _ = mod.decide(
        event="pull_request", base_sha=SHA, base_text=text, head_text=head_text, gates=GATES, output=OUTPUT
    )
    assert changed is False


def test_a_go_job_edit_runs_the_go_jobs():
    head = _edited(["jobs", "tests-go", "strategy", "matrix", "shard"], [0, 1, 2, 3])
    assert _decide(head) is True


def test_a_go_job_gate_edit_runs_the_go_jobs():
    head = _edited(["jobs", "tests-go", "if"], "needs.detect-changes.outputs.go == 'true'")
    assert _decide(head) is True


def test_a_new_go_gated_job_runs_the_go_jobs():
    """kindred#2680's class: a newly added Go job must run on the PR that adds it."""
    head = _edited(
        ["jobs", "tests-go-extra"],
        {"if": "needs.detect-changes.outputs.go == 'true' || needs.detect-changes.outputs.goJobDef == 'true'"},
    )
    assert _decide(head) is True


def test_a_job_newly_gated_on_go_runs_the_go_jobs():
    head = _edited(["jobs", "shell-lint", "if"], "needs.detect-changes.outputs.go == 'true'")
    assert _decide(head) is True


def test_a_job_gated_on_migrations_counts():
    base = _edited(["jobs", "tests-migrations"], {"if": "needs.detect-changes.outputs.migrations == 'true'", "x": 1})
    head = _edited(["jobs", "tests-migrations", "x"], 2, wf=base)
    assert _decide(head, base=base) is True


def test_a_step_level_go_gate_brings_its_whole_job_in():
    base = _edited(
        ["jobs", "shell-lint", "steps"],
        [{"if": "needs.detect-changes.outputs.go == 'true'", "run": "go vet"}, {"run": "shellcheck"}],
    )
    head = _edited(["jobs", "shell-lint", "steps", 1, "run"], "shellcheck -x", wf=base)
    assert _decide(head, base=base) is True


def test_golint_is_not_mistaken_for_go():
    """`go` is a strict prefix of `goLint`: a word-boundary miss would sweep go-lint in."""
    base = _edited(["jobs", "go-lint"], {"if": "needs.detect-changes.outputs.goLint == 'true'", "x": 1})
    head = _edited(["jobs", "go-lint", "x"], 2, wf=base)
    assert _decide(head, base=base) is False


@pytest.mark.parametrize("key", ["on", "permissions", "concurrency", "env", "defaults", "name"])
def test_a_top_level_edit_runs_the_go_jobs(key):
    head = copy.deepcopy(BASE)
    head[key] = {"changed": True}
    assert _decide(head) is True


def test_the_go_minor_step_edit_runs_the_go_jobs():
    head = _edited(["jobs", "detect-changes", "steps", 2, "run"], "echo go_minor=1.28")
    assert _decide(head) is True


def test_the_self_diff_step_edit_runs_the_go_jobs():
    """A broken self-diff step would silently stop Go jobs running on their own edits."""
    head = _edited(["jobs", "detect-changes", "steps", 3, "run"], "echo goJobDef=false")
    assert _decide(head) is True


def test_a_go_output_rewiring_runs_the_go_jobs():
    head = _edited(["jobs", "detect-changes", "outputs", "go_minor"], "${{ steps.other.outputs.go_minor }}")
    assert _decide(head) is True


def test_a_job_a_go_job_needs_counts():
    """tests-go running on another job's output or artifact depends on that job's definition."""
    base = copy.deepcopy(BASE)
    base["jobs"]["build-pb"] = {"needs": "prep", "steps": [{"run": "go build ./..."}]}
    base["jobs"]["prep"] = {"steps": [{"run": "echo prep"}]}
    base["jobs"]["tests-go"]["needs"] = ["detect-changes", "build-pb"]
    assert _decide(_edited(["jobs", "build-pb", "steps", 0, "run"], "go build -tags x ./...", wf=base), base=base)
    # and transitively: build-pb needs prep
    assert _decide(_edited(["jobs", "prep", "steps", 0, "run"], "echo changed", wf=base), base=base)


def test_bracket_syntax_gate_counts():
    """`needs['detect-changes'].outputs['go']` is the same gate as the dotted form."""
    base = _edited(["jobs", "tests-go", "if"], "needs['detect-changes'].outputs['go'] == 'true'")
    head = _edited(["jobs", "tests-go", "strategy", "matrix", "shard"], [0, 1], wf=base)
    assert _decide(head, base=base) is True


def test_bracket_syntax_output_read_brings_its_step_in():
    base = _edited(
        ["jobs", "tests-go", "steps", 0, "with", "go-version"],
        "${{ needs['detect-changes'].outputs['go_minor'] }}",
    )
    head = _edited(["jobs", "detect-changes", "steps", 2, "run"], "echo go_minor=1.28", wf=base)
    assert _decide(head, base=base) is True


def test_a_step_feeding_the_go_minor_step_counts():
    """The go_minor step reading another step's output depends on that step too."""
    base = copy.deepcopy(BASE)
    steps = base["jobs"]["detect-changes"]["steps"]
    steps.insert(2, {"id": "mod", "run": "echo file=pocketbase/go.mod"})
    steps[3]["run"] = "sed -n p ${{ steps.mod.outputs.file }}"
    head = _edited(["jobs", "detect-changes", "steps", 2, "run"], "echo file=go.work", wf=base)
    assert _decide(head, base=base) is True


# --- fail open ------------------------------------------------------------------


def _fail_open(**kw: Any) -> tuple[bool, str]:
    args: dict[str, Any] = {
        "event": "pull_request",
        "base_sha": SHA,
        "base_text": _dump(BASE),
        "head_text": _dump(BASE),
        "gates": GATES,
        "output": OUTPUT,
    }
    args.update(kw)
    changed, reason = mod.decide(**args)
    return changed, reason


@pytest.mark.parametrize("base_sha", ["", "0" * 40, "   "])
def test_a_missing_or_zero_base_sha_fails_open(base_sha):
    changed, reason = _fail_open(base_sha=base_sha)
    assert changed is True
    assert reason


def test_workflow_dispatch_fails_open():
    assert _fail_open(event="workflow_dispatch")[0] is True


def test_an_unknown_event_fails_open():
    assert _fail_open(event="merge_group")[0] is True


def test_a_push_with_no_before_fails_open():
    assert _fail_open(event="push", base_sha="")[0] is True


def test_a_push_with_a_readable_base_compares():
    assert _fail_open(event="push")[0] is False


def test_an_unreadable_base_fails_open():
    assert _fail_open(base_text=None)[0] is True


@pytest.mark.parametrize("text", ["jobs: [unclosed", "", "just a string", "- a list\n", "name: no jobs\n"])
def test_an_unparseable_or_shapeless_base_fails_open(text):
    assert _fail_open(base_text=text)[0] is True


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (["jobs", "detect-changes"], "a string, not a job"),
        (["jobs", "detect-changes", "steps", 2, "id"], ["a", "list"]),
        (["jobs", "detect-changes", "outputs"], ["not", "a", "map"]),
        (["jobs", "tests-go", "needs"], {"not": "a list"}),
    ],
)
def test_an_odd_but_parseable_workflow_fails_open(path, value):
    """Every error the comparison did not plan for is `true`, never a crash that reddens all of CI."""
    odd = _dump(_edited(path, value))
    assert _fail_open(head_text=odd)[0] is True
    assert _fail_open(base_text=odd)[0] is True


def test_no_yaml_library_fails_open(monkeypatch):
    monkeypatch.setattr(mod, "yaml", None)
    assert _fail_open()[0] is True


# --- the CLI ------------------------------------------------------------------------


def _cli(tmp_path: Path, *, base: str | None, head: str, event: str = "pull_request", sha: str = SHA) -> str:
    head_file = tmp_path / "head.yml"
    head_file.write_text(head)
    base_file = tmp_path / "base.yml"
    if base is not None:
        base_file.write_text(base)
    result = subprocess.run(
        [
            sys.executable,
            str(SCRIPT_PATH),
            "--event",
            event,
            "--base-sha",
            sha,
            "--base-file",
            str(base_file),
            "--head-file",
            str(head_file),
            "--gates",
            ",".join(GATES),
            "--output",
            OUTPUT,
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return result.stdout


def test_cli_prints_one_github_output_line(tmp_path):
    out = _cli(tmp_path, base=_dump(BASE), head=_dump(BASE))
    assert out == "goJobDef=false\n"


def test_cli_reports_a_go_job_change(tmp_path):
    head = _edited(["jobs", "tests-go", "strategy", "matrix", "shard"], [0, 1])
    assert _cli(tmp_path, base=_dump(BASE), head=_dump(head)) == "goJobDef=true\n"


def test_cli_fails_open_on_a_missing_base_file(tmp_path):
    assert _cli(tmp_path, base=None, head=_dump(BASE)) == "goJobDef=true\n"


def test_cli_fails_open_on_an_empty_base_sha(tmp_path):
    assert _cli(tmp_path, base=_dump(BASE), head=_dump(BASE), sha="") == "goJobDef=true\n"


# --- against the real ci.yml ---------------------------------------------------------
#
# The section list is derived, never hand-kept. These pin the derivation against the
# live workflow, job by job, by an independent route: a raw-text scan of each job for
# a go/migrations gate, against what an edit to that job actually makes the script say.


def _real() -> dict[str, Any]:
    wf = yaml.safe_load(CI_WORKFLOW.read_text())
    assert isinstance(wf, dict)
    return wf


# Dotted or bracketed (`needs['detect-changes'].outputs['go']`): both are the gate.
_GATE_READ = re.compile(
    r"needs(?:\.detect-changes|\[\s*['\"]detect-changes['\"]\s*\])\s*"
    r"(?:\.outputs\.(?:go|migrations)(?![A-Za-z0-9_-])|\.outputs\s*\[\s*['\"](?:go|migrations)['\"]\s*\])"
)


def _reads_a_go_gate(job: dict[str, Any]) -> bool:
    """A raw scan of the job's own `if:` and its steps' `if:`s."""
    ifs = [str(job.get("if") or "")] + [str(st.get("if") or "") for st in job.get("steps") or []]
    return any(_GATE_READ.search(expr) for expr in ifs)


def _needs(job: dict[str, Any]) -> list[str]:
    needs = job.get("needs") or []
    return [needs] if isinstance(needs, str) else list(needs)


def _go_relevant_jobs(wf: dict[str, Any]) -> set[str]:
    """Go-gated jobs plus every job they need, transitively -- detect-changes aside."""
    jobs = wf["jobs"]
    todo = [jid for jid, job in jobs.items() if _reads_a_go_gate(job)]
    seen: set[str] = set()
    while todo:
        jid = todo.pop()
        if jid in seen or jid == "detect-changes":
            continue
        seen.add(jid)
        todo.extend(_needs(jobs[jid]))
    return seen


def _real_decide(head: dict[str, Any]) -> bool:
    changed, _ = mod.decide(
        event="pull_request",
        base_sha=SHA,
        base_text=CI_WORKFLOW.read_text(),
        head_text=yaml.safe_dump(head, sort_keys=False),
        gates=GATES,
        output=OUTPUT,
    )
    return bool(changed)


def test_the_real_workflow_compared_with_itself_is_unchanged():
    assert _real_decide(_real()) is False


def test_the_real_workflow_has_go_gated_jobs_to_protect():
    """Guards the parametrised test below against passing vacuously."""
    gated = [jid for jid, job in _real()["jobs"].items() if _reads_a_go_gate(job)]
    assert {"tests-go", "tests-migrations"} <= set(gated), gated


@pytest.mark.parametrize("job_id", sorted(_real()["jobs"]))
def test_an_edit_to_a_real_job_runs_the_go_jobs_iff_it_is_go_gated(job_id):
    """The derived-list pin: every Go- or migrations-gated job is in, every other job out.

    detect-changes is excluded from the "in" side by construction: an edit to an
    unrelated part of it (another filter's output) must not run Go. Its go-relevant
    steps and outputs are pinned by the tests that follow.
    """
    head = _real()
    head["jobs"][job_id]["timeout-minutes"] = 999
    expected = job_id in _go_relevant_jobs(_real())
    assert _real_decide(head) is expected, (
        f"editing {job_id} gives goJobDef={not expected}, but it "
        f"{'is' if expected else 'is not'} gated on go or migrations, or needed by a job that is"
    )


def test_an_edit_to_the_real_go_minor_step_runs_the_go_jobs():
    head = _real()
    step = next(st for st in head["jobs"]["detect-changes"]["steps"] if st.get("id") == "go")
    step["run"] = 'echo go_minor=1.99 >> "$GITHUB_OUTPUT"'
    assert _real_decide(head) is True


def test_an_edit_to_the_real_self_diff_step_runs_the_go_jobs():
    head = _real()
    expr = head["jobs"]["detect-changes"]["outputs"][OUTPUT]
    m = re.fullmatch(r"\$\{\{\s*steps\.(\w+)\.outputs\." + OUTPUT + r"\s*\}\}", expr)
    assert m, f"detect-changes.outputs.{OUTPUT} reads {expr!r}"
    step = next(st for st in head["jobs"]["detect-changes"]["steps"] if st.get("id") == m.group(1))
    step["run"] = 'echo "goJobDef=false" >> "$GITHUB_OUTPUT"'
    assert _real_decide(head) is True


def test_an_edit_to_another_real_filter_does_not_run_the_go_jobs():
    head = _real()
    step = next(st for st in head["jobs"]["detect-changes"]["steps"] if st.get("id") == "filter")
    step["with"]["filters"] = str(step["with"]["filters"]).replace("'**/*.sh'", "'**/*.bash'", 1)
    assert (
        step["with"]["filters"]
        != next(st for st in _real()["jobs"]["detect-changes"]["steps"] if st.get("id") == "filter")["with"]["filters"]
    )
    assert _real_decide(head) is False


def test_every_go_gated_job_also_reads_the_self_diff_output():
    """A Go job gated on `go` alone is in the section list yet never runs on its own edit.

    That is kindred#2680 again: the derivation would notice the edit, say `true`,
    and the job would skip anyway because its gate does not read the answer.
    Checked per gate expression, job-level and step-level.
    """
    missing = []
    for jid, job in _real()["jobs"].items():
        for where, expr in [("job", job.get("if"))] + [
            (f"step {st.get('name')!r}", st.get("if")) for st in job.get("steps") or []
        ]:
            text = str(expr or "")
            if _GATE_READ.search(text) and f"needs.detect-changes.outputs.{OUTPUT}" not in text:
                missing.append(f"{jid} ({where})")
    assert not missing, f"gated on go/migrations without `|| {OUTPUT} == 'true'`: {missing}"


def test_no_go_gated_job_uses_a_local_action_or_workflow_outside_the_go_filter():
    """A local composite action or reusable workflow is part of a Go job's definition.

    Its file is not ci.yml, so the self-diff cannot see an edit to it, and the
    job would skip on the PR that changes it -- kindred#2680's class again. If a
    Go job starts using one, its directory must be a `go` or `migrations` input.
    """
    wf = _real()
    step = next(st for st in wf["jobs"]["detect-changes"]["steps"] if st.get("id") == "filter")
    filters = yaml.safe_load(step["with"]["filters"])
    patterns = [*filters.get("go", []), *filters.get("migrations", [])]
    uncovered = []
    for jid in sorted(_go_relevant_jobs(wf)):
        job = wf["jobs"][jid]
        uses = [job.get("uses")] + [st.get("uses") for st in job.get("steps") or [] if isinstance(st, dict)]
        for ref in uses:
            if not isinstance(ref, str) or not ref.startswith("./"):
                continue
            path = ref[2:].split("@", 1)[0].rstrip("/")
            probe = path if path.endswith((".yml", ".yaml")) else f"{path}/action.yml"
            if not any(PurePosixPath(probe).full_match(pat) for pat in patterns):
                uncovered.append(f"{jid}: {ref}")
    assert not uncovered, f"Go jobs use local actions/workflows no go/migrations filter lists: {uncovered}"


def test_the_self_diff_step_passes_values_through_env_not_interpolation():
    """No `${{ }}` in a `run:` -- the event payload reaches the shell through env."""
    expr = _real()["jobs"]["detect-changes"]["outputs"][OUTPUT]
    step_id = re.search(r"steps\.(\w+)\.outputs", expr)
    assert step_id
    step = next(st for st in _real()["jobs"]["detect-changes"]["steps"] if st.get("id") == step_id.group(1))
    assert "${{" not in step["run"]
    assert "workflow_section_changed.py" in step["run"]


def test_detect_changes_checks_out_the_base_commit_for_the_self_diff():
    """The base ci.yml is read from HEAD^1, which a depth-1 checkout does not have."""
    checkout = _real()["jobs"]["detect-changes"]["steps"][0]
    assert checkout["uses"].startswith("actions/checkout@")
    assert checkout["with"].get("fetch-depth") == 2
    assert checkout["with"].get("persist-credentials") is False


def test_the_script_parses_on_the_oldest_python_a_runner_may_have():
    """detect-changes runs it with the runner's system `python3`, not the repo's 3.14.

    Every job waits on detect-changes, so a SyntaxError there fails all of CI.
    ruff formats for 3.14 and rewrites `except (A, B):` to the bare PEP 758 form,
    which 3.13 and older reject. Ubuntu 24.04 ships 3.12.
    """
    import ast

    ast.parse(SCRIPT_PATH.read_text(), feature_version=(3, 12))
