"""Every CI job's paths-filter must be able to fire on the job's own inputs.

A job whose gate cannot match the files it checks does not go red when those
files break -- it goes *skipped*, and `ci-summary` counts a skipped job as OK.
That is the same false-green shape as the `go` filter fixed in kindred#2652,
where `go.mod`/`go.sum` were listed at the repo root and the module actually
lives at `pocketbase/go.mod`, so every Dependabot Go bump ran zero Go tests.

`tests/unit/scripts/test_go_test_shard.py` owns the Go half of this. This file
owns the Python half, filed as kindred#2653.

Matching uses `PurePosixPath.full_match`, whose semantics line up with the
picomatch globbing `dorny/paths-filter` uses for the pattern forms in this
workflow -- notably `config/*.json` matches `config/a.json` but not
`config/sub/a.json`.
"""

import json
import posixpath
import re
import subprocess
from pathlib import Path, PurePosixPath
from typing import Any

import pytest
import yaml

from tests.unit.api.services.test_aid_adults_guards import ALLOWED as AID_ADULTS_FILES
from tests.unit.scripts.python_test_reads import TestModule, may_read

REPO_ROOT = Path(__file__).parents[3]
CI_WORKFLOW = REPO_ROOT / ".github/workflows/ci.yml"

# Not a paths-filter: detect-changes' self-diff of ci.yml
# (scripts/ci/workflow_section_changed.py). It is `true` when a Go- or
# migrations-gated job's own definition changed, and it is how those jobs run
# on an edit to themselves now that `go` no longer lists ci.yml whole.
SELF_DIFF_OUTPUT = "goJobDef"


def _ci() -> dict[str, Any]:
    wf = yaml.safe_load(CI_WORKFLOW.read_text())
    assert isinstance(wf, dict)
    return wf


def _filters() -> dict[str, list[str]]:
    step = _ci()["jobs"]["detect-changes"]["steps"][1]
    parsed = yaml.safe_load(step["with"]["filters"])
    assert isinstance(parsed, dict)
    return parsed


def _gating_filters(job: str) -> list[str]:
    """The detect-changes outputs a job's `if:` actually reads.

    Derived from the expression rather than hardcoded, so renaming the filter a
    job gates on cannot silently orphan these assertions.
    """
    expr = _ci()["jobs"][job]["if"]
    names = re.findall(r"needs\.detect-changes\.outputs\.(\w+)", expr)
    assert names, f"{job} has no detect-changes gate: {expr!r}"
    return names


def _gating_filters_for_step(job: str, step_name: str) -> list[str]:
    """The detect-changes outputs one STEP's `if:` reads.

    A step carries its own gate only when it needs one NARROWER than its job's.
    Asserting against the job gate alone would then report a step as reachable
    when the step itself would skip -- and a job whose steps all skip still
    concludes `success`, which `ci-summary` counts as OK.

    When a step carries no `if:` it runs whenever its job runs, so the job's
    gate IS its effective gate and is the correct thing to assert against.
    go-lint used to be the case that motivated the distinction (a job gate
    admitting three filters over steps admitting one); kindred#2729 moved
    shellcheck to its own job, so go-lint's gate and its steps' now coincide
    and the step-level overrides are gone. The fallback keeps this helper
    correct for both shapes rather than pinning it to either.
    """
    steps = _ci()["jobs"][job]["steps"]
    step = next((st for st in steps if st.get("name") == step_name), None)
    assert step is not None, f"{job} has no step named {step_name!r}"
    expr = step.get("if")
    if not expr:
        return _gating_filters(job)
    names = re.findall(r"needs\.detect-changes\.outputs\.(\w+)", expr)
    assert names, f"{job}/{step_name} has no detect-changes gate: {expr!r}"
    return names


def _job_with_step(step_name_prefix: str) -> str:
    """The job that owns a step, DERIVED not hardcoded.

    shellcheck lived in go-lint and these assertions named that job literally,
    so kindred#2729 moving it to `shell-lint` broke them instead of following
    it. Deriving the owner means the next move costs nothing -- and a step that
    vanishes entirely still fails loudly here rather than silently passing.
    """
    for jid, job in _ci()["jobs"].items():
        for st in job.get("steps") or []:
            if str(st.get("name") or "").startswith(step_name_prefix):
                return str(jid)
    raise AssertionError(f"no CI job has a step starting with {step_name_prefix!r}")


def _patterns_gating_step(job: str, step_name: str) -> list[str]:
    filters = _filters()
    pats: list[str] = []
    for name in _gating_filters_for_step(job, step_name):
        if name != SELF_DIFF_OUTPUT:
            pats.extend(filters[name])
    return pats


def _own_definition_edit_triggers_step(job: str, step_name: str) -> bool:
    """Can an edit to this job's own definition in ci.yml run the step?

    Either a filter it reads lists ci.yml whole, or its gate reads the self-diff
    output, which is `true` when the job's own section changed.
    """
    if _matches(".github/workflows/ci.yml", _patterns_gating_step(job, step_name)):
        return True
    return SELF_DIFF_OUTPUT in _gating_filters_for_step(job, step_name)


def _workspace_modules() -> list[str]:
    """The module directories go.work `use`s, read from go.work itself.

    Derived rather than hardcoded: a module added to the workspace becomes an
    input to `go vet ./...` the moment it is listed, whether or not anyone
    remembers to update this file.
    """
    text = (REPO_ROOT / "go.work").read_text()
    block = re.search(r"use\s*\((.*?)\)", text, re.DOTALL)
    assert block, "go.work has no use(...) block"
    mods = [ln.strip().lstrip("./") for ln in block.group(1).splitlines() if ln.strip()]
    assert mods, "go.work use(...) block is empty"
    return mods


def _patterns_gating(job: str) -> list[str]:
    filters = _filters()
    pats: list[str] = []
    for name in _gating_filters(job):
        if name != SELF_DIFF_OUTPUT:
            pats.extend(filters[name])
    return pats


def _matches(path: str, patterns: list[str]) -> bool:
    p = PurePosixPath(path)
    return any(p.full_match(pat) for pat in patterns)


def _tracked(*globs: str) -> list[str]:
    out = subprocess.run(
        ["git", "ls-files", *globs],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    assert out, f"no tracked files for {globs}"
    return out


def _json_validation_globs() -> list[str]:
    """The globs the `JSON config validation` step iterates, read from the step.

    Deriving them beats hardcoding: if someone adds a third directory to that
    loop, this picks it up and demands the filter cover it too.
    """
    steps = _ci()["jobs"]["python-lint"]["steps"]
    run = next(st["run"] for st in steps if st.get("name") == "JSON config validation")
    m = re.search(r"for f in (.+?); do", run)
    assert m, f"could not read the glob list out of the step: {run!r}"
    return m.group(1).split()


def test_python_lint_gate_covers_every_tracked_python_file():
    """`ruff format --check .`, `ruff check .` and `mypy .` lint the whole tree.

    python-lint gated on `backend`, which has no `tests/**`, so a tests-only PR
    was never formatted, linted or type-checked in CI. Observed live on #2652,
    which added four Python tests and reported `Python Lint: skipping`.
    """
    patterns = _patterns_gating("python-lint")
    # .pyi as well as .py: ruff.toml declares `include = ["*.py", "*.pyi"]` and
    # mypy reads stubs natively, so a stub file is as much an input as a module.
    uncovered = [f for f in _tracked("*.py", "*.pyi") if not _matches(f, patterns)]
    assert not uncovered, f"{len(uncovered)} tracked Python files cannot trigger python-lint: {uncovered[:5]}"
    # No stub is tracked yet, so the walk above cannot exercise the .pyi pattern.
    # Assert a representative path instead, for the same reason `bunking/*.json`
    # is asserted representatively below: an unguarded pattern is how a filter
    # entry rots into one that matches nothing and nobody notices.
    assert _matches("bunking/sample.pyi", patterns), "a .pyi stub cannot trigger python-lint"


def test_python_lint_gate_covers_its_non_python_inputs():
    """The job does more than ruff and mypy, and those steps have inputs too.

    `JSON config validation` reads config/*.json and bunking/*.json; the
    pip-audit step reads .pip-audit-ignore, so adding an ignored CVE there must
    be able to re-run the audit that consumes it.
    """
    patterns = _patterns_gating("python-lint")
    # A representative path per glob, not the files that happen to exist today:
    # `bunking/*.json` currently matches nothing, and the job should still be
    # able to fire on the first file added there.
    required = [g.replace("*", "sample") for g in _json_validation_globs()]
    required.append(".pip-audit-ignore")
    uncovered = [f for f in required if not _matches(f, patterns)]
    assert not uncovered, f"python-lint step inputs cannot trigger it: {uncovered}"


def test_python_lint_gate_covers_the_staff_guide_facts_inputs():
    """The facts-freshness step reads three inputs, one of them non-Python.

    `export_facts --check` compares scripts/guide/facts.json against
    bunking/rbac/permissions.py, frontend/src/help/helpKeys.json and the
    exporter itself. A helpKeys.json-only PR (or a hand edit of facts.json)
    changes no .py file, so without these paths the check would be skipped.
    """
    patterns = _patterns_gating("python-lint")
    required = [
        "bunking/rbac/permissions.py",
        "frontend/src/help/helpKeys.json",
        "scripts/guide/export_facts.py",
        "scripts/guide/facts.json",
    ]
    uncovered = [f for f in required if not _matches(f, patterns)]
    assert not uncovered, f"staff-guide facts inputs cannot trigger python-lint: {uncovered}"


def test_python_lint_gate_covers_the_workflow_that_defines_it():
    """The steps, their order and their flags all live in ci.yml.

    Same reasoning the `go` filter already documents for itself: a PR that edits
    only this job would otherwise ship having never run it.
    """
    assert _matches(".github/workflows/ci.yml", _patterns_gating("python-lint"))


def test_python_lint_does_not_run_on_go_only_changes():
    """`backend` bundles `pocketbase/**`, so a Go-only PR ran the full Python lint.

    The gate should describe this job's inputs, not a filter meant for another.
    """
    patterns = _patterns_gating("python-lint")
    assert not _matches("pocketbase/sync/sync.go", patterns)
    assert not _matches("pocketbase/go.mod", patterns)


def test_tests_python_gate_covers_the_workflow_its_own_tests_assert_on():
    """These filter assertions live in the Python suite, gated on `python`.

    `python` watches no workflow file, so editing only ci.yml -- exactly the
    change these tests exist to police -- ran none of them.
    """
    assert _matches(".github/workflows/ci.yml", _patterns_gating("tests-python"))


def test_tests_python_gate_covers_the_golangci_config_it_asserts_on():
    """`test_golangci_config.py` policies `.golangci.yml`, and runs in tests-python.

    Same argument as the test above makes for ci.yml. kindred#2671 added
    assertions that goconst is not disabled tree-wide and that its path
    exclusions name exactly the packages we said they could -- but `python`
    watches no Go config, so a PR that edits ONLY `.golangci.yml` runs none of
    them. #2671 escaped that only because it happened to touch `tests/**` as
    well; a later PR narrowing an exclusion need not.

    A skipped job is scored OK by `ci-summary`, so the failure mode is a silent
    green, not a red -- the same shape as kindred#2653 and kindred#2663.
    """
    assert _matches(".golangci.yml", _patterns_gating("tests-python"))


def _renovate_manager_files() -> list[str]:
    """Every tracked file a Renovate customManager regex actually reads.

    Derived from `renovate.json` rather than hardcoded: a manager added for a
    new file must widen the gate that verifies it, or this list grows and the
    assertion below goes red on the PR that added it.
    """
    config = json.loads((REPO_ROOT / "renovate.json").read_text())
    patterns = []
    for manager in config["customManagers"]:
        for raw in manager["managerFilePatterns"]:
            undelimited = f"{raw!r} is not /-delimited, so Renovate reads it as a glob, not a regex"
            assert raw.startswith("/"), undelimited
            assert raw.endswith("/"), undelimited
            patterns.append(re.compile(raw[1:-1]))
    files = [f for f in _tracked("*") if any(p.search(f) for p in patterns)]
    assert files, "no tracked file matches any customManager pattern"
    return files


def test_security_lint_gate_covers_the_renovate_manager_check_inputs():
    """`Verify Renovate custom managers still match` reads every file a manager targets.

    The step is gated on `actions`, which watches `.github/workflows/**`,
    `renovate.json` and the checker itself. Today every customManager regexes
    over the workflows, but a manager added for another file would leave a PR
    bumping only that file skipping the one check that proves the regex still
    matches, with the red surfacing later on an unrelated workflow PR. The file
    list is derived from renovate.json, so such a manager fails this test on
    the PR that adds it. (It happened once: a manager for the healthcheck
    module's `go` directive, removed when Go minor bumps moved to
    pocketbase/go.mod alone.) Same false-green shape as kindred#2652 and the
    python-lint gate above.
    """
    patterns = _patterns_gating("security-lint")
    required = [
        "renovate.json",
        "scripts/ci/check_renovate_managers.py",
        *_renovate_manager_files(),
    ]
    uncovered = [f for f in required if not _matches(f, patterns)]
    assert not uncovered, f"Renovate manager-check inputs cannot trigger security-lint: {uncovered}"


# --- go-lint (kindred#2663) ------------------------------------------------
#
# go-lint gated on `backend`, a filter that carried Python entries no go-lint
# step reads and could not match `.github/workflows/ci.yml`, where the job's
# gate, its eight step-level `if:`s, the pinned golangci-lint version and the
# shellcheck invocation all live. So the job both over-fired (a Python-only PR
# ran gofmt, go vet, golangci-lint, go build, govulncheck and the PocketBase JS
# lint for nothing) and under-fired (a PR editing only go-lint shipped having
# never run it). Same false-green family as kindred#2653: a job that cannot be
# triggered goes *skipped*, and `ci-summary` counts skipped as OK.


def test_go_lint_gate_covers_every_go_file_it_lints():
    """gofmt, go vet, golangci-lint and go build all run over `pocketbase/`.

    Scoped to that module on purpose: `docker/healthcheck/main.go` is the only
    tracked .go outside it, and every go-lint step is scoped to `pocketbase/`,
    so CI does not lint it. That is a deliberate, recorded decision -- see the
    note in `.golangci.yml` -- not an oversight this test should paper over.
    """
    patterns = _patterns_gating_step("go-lint", "Go vet")
    # `pocketbase/*.go`, NOT `pocketbase/**/*.go`. These are git pathspecs, and
    # git's default wildmatch runs without WM_PATHNAME -- `*` crosses `/`, while
    # `**/` still requires a literal slash and so drops every depth-1 file. The
    # `**` form returns 230 files and silently omits 13, pocketbase/main.go among
    # them. The identical string is correct as a paths-filter PATTERN in the same
    # file, which is exactly what makes this easy to get wrong.
    uncovered = [f for f in _tracked("pocketbase/*.go") if not _matches(f, patterns)]
    assert not uncovered, f"{len(uncovered)} tracked Go files cannot trigger go-lint: {uncovered[:5]}"


def test_go_lint_gate_covers_every_workspace_module_manifest():
    """`go vet ./...` loads the whole workspace before it vets anything.

    A `go` directive bumped in ANY workspace module -- or a deleted go.mod --
    hard-fails every Go command inside `pocketbase/` with
    `requires go >= X (running Y; GOTOOLCHAIN=local)`. That is a real input to
    this job even though no go-lint step reads the other module's sources.

    Asserted against the STEP gate, not the job's. Against the job gate this
    passes today by accident -- the gate's `docker` term carries `docker/**`,
    which matches `docker/healthcheck/go.mod` -- while `Go vet` itself, gated
    on one filter, would still skip. A job whose steps all skip concludes
    `success`.
    """
    patterns = _patterns_gating_step("go-lint", "Go vet")
    uncovered = [f"{m}/go.mod" for m in _workspace_modules() if not _matches(f"{m}/go.mod", patterns)]
    assert not uncovered, f"workspace manifests cannot trigger go-lint: {uncovered}"


def test_go_lint_gate_covers_the_pocketbase_js_lint_inputs():
    """The job also runs `npm ci` and `npm run lint` inside `pocketbase/`.

    That script is `eslint pb_migrations pb_hooks`, so the linted trees, the
    flat config and both npm manifests decide its verdict.
    """
    patterns = _patterns_gating_step("go-lint", "PocketBase JS linting")
    required = [
        "pocketbase/eslint.config.js",
        "pocketbase/package.json",
        "pocketbase/package-lock.json",
        "pocketbase/pb_migrations/1500000001_example.js",
        "pocketbase/pb_hooks/main.pb.js",
    ]
    uncovered = [f for f in required if not _matches(f, patterns)]
    assert not uncovered, f"PocketBase JS lint inputs cannot trigger go-lint: {uncovered}"


def test_go_lint_gate_covers_the_workflow_that_defines_it():
    """The gate, the eight step-level `if:`s and the pinned tool version live here.

    Live evidence for the gap this closes: kindred#2680 edited only ci.yml and
    tests/, and reported `Go Lint: skipping` (merge commit 305fc137).
    """
    assert _matches(".github/workflows/ci.yml", _patterns_gating("go-lint"))


def test_go_lint_gate_covers_the_lint_config_it_passes_explicitly():
    """The job runs golangci-lint with `--config ../.golangci.yml`."""
    assert _matches(".golangci.yml", _patterns_gating_step("go-lint", "Go linting"))


def test_go_lint_does_not_run_on_python_only_changes():
    """`backend` bundled Python sources no go-lint step reads.

    A Python-only PR ran the entire Go toolchain -- gofmt, go vet,
    golangci-lint, go build, govulncheck and the PocketBase JS lint -- for
    nothing. The gate should describe this job's inputs, not another job's.
    """
    patterns = _patterns_gating("go-lint")
    for path in ("api/main.py", "bunking/solver/model.py", "conftest.py", "ruff.toml"):
        assert not _matches(path, patterns), f"{path} still triggers go-lint"


def test_go_vet_step_can_be_triggered_by_the_workspace_file():
    """Asserted at the STEP, which is where go.work's only pin now lives.

    `test_go_test_shard.py` used to pin `go.work` into the `backend` filter.
    That filter is gone, and the workspace-manifest test above does NOT subsume
    the pin: it derives `<module>/go.mod` from go.work's use-list and never
    asserts go.work itself, so dropping the entry leaves it green. Verified by
    doing exactly that.
    """
    assert _matches("go.work", _patterns_gating_step("go-lint", "Go vet"))


# detect-changes outputs that are NOT paths-filter results, each mapped to the
# expression it must read. `go_minor` is the Go minor every setup-go step
# installs; see the Go version alignment section at the end of this file.
NON_FILTER_OUTPUTS = {
    "go_minor": r"^\$\{\{\s*steps\.go\.outputs\.go_minor\s*\}\}$",
    SELF_DIFF_OUTPUT: r"^\$\{\{\s*steps\.jobdef\.outputs\.goJobDef\s*\}\}$",
}


def test_no_detect_changes_output_is_orphaned():
    """Every declared output must exist as a filter, be read, and name its own key.

    A job gate naming an output that does not exist resolves to `''` -- every
    gated step skips, the job still concludes `success`, and `ci-summary` passes
    it. A misspelled `steps.filter.outputs.golint` on the right-hand side has
    identical symptoms and is invisible on a read-through.
    """
    ci = _ci()
    outputs = ci["jobs"]["detect-changes"]["outputs"]
    filters = _filters()
    workflow_text = CI_WORKFLOW.read_text()

    # Anchored on a right-hand word boundary, not a substring test. `go` is a
    # strict prefix of `goLint`, and `python` of `pythonLint`, so a plain `in`
    # lets `outputs.goLint` satisfy a search for `outputs.go` -- the guard would
    # stay green while `go` was orphaned or miswired. This PR is what creates the
    # go/goLint collision, so the boundary is load-bearing from here on.
    def _reads(name: str, text: str, prefix: str) -> bool:
        return re.search(rf"{prefix}\.{re.escape(name)}(?![A-Za-z0-9_-])", text) is not None

    for name, expr in outputs.items():
        if name in NON_FILTER_OUTPUTS:
            assert re.search(NON_FILTER_OUTPUTS[name], expr), f"output `{name}` reads {expr!r}"
            continue
        assert name in filters, f"output `{name}` has no matching filter"
        assert _reads(name, expr, r"steps\.filter\.outputs"), f"output `{name}` reads a different filter: {expr!r}"

    # The consumer direction, which is the one that actually bites: every
    # assertion here is otherwise producer-side. A typo in a STEP gate names an
    # output nothing exports, resolves to '', and skips that step silently while
    # the rest of this test stays green. go-lint has nine such references and
    # only three are named by a step-level assertion.
    for used in sorted(set(re.findall(r"needs\.detect-changes\.outputs\.(\w+)", workflow_text))):
        assert used in outputs, (
            f"a gate reads `{used}`, which detect-changes does not export -- it "
            f"resolves to '' and the gated job or step silently skips"
        )

    for name in filters:
        assert name in outputs, f"filter `{name}` is declared but never exported"
        assert _reads(name, workflow_text, r"needs\.detect-changes\.outputs"), (
            f"filter `{name}` is exported but read by no job -- a loaded gun for "
            f"the next job that reaches for a conveniently-broad filter"
        )


def _jobs_reading_the_node_pin() -> list[str]:
    """Every job whose `Setup Node.js` step reads `.nvmrc`, DERIVED not hardcoded.

    The previous revision of this test hardcoded ("go-lint", "frontend-lint")
    while its own docstring said four jobs -- the hand-maintained-list drift
    this module exists to catch. Deriving it means a fifth job that reaches for
    the pin is covered the moment it is added.

    Only steps carrying no `if:` are returned, so the job-level gate is the
    right thing to assert against. Jobs whose `if:` reads no detect-changes
    output (e.g. `guide-build`, which runs on every same-repo
    PR) are skipped: they have no path gate to be orphaned by, and a pin bump
    triggers them trivially.
    """
    jobs = []
    for jid, job in _ci()["jobs"].items():
        if not re.search(r"needs\.detect-changes\.outputs\.", str(job.get("if") or "")):
            continue
        for step in job.get("steps") or []:
            if (step.get("with") or {}).get("node-version-file") == ".nvmrc" and step.get("if") is None:
                jobs.append(jid)
                break
    assert len(jobs) >= 4, f"expected at least 4 jobs reading the node pin, derived {jobs}"
    return jobs


def test_node_version_pin_can_trigger_every_job_that_reads_it():
    """`.python-version` matched three filters; `.nvmrc` matched none.

    A Renovate nvm bump (renovate.json enables the `nvm` manager, and .nvmrc
    has been bumped before) triggered no job that validates a toolchain.
    Asserted at the JOB level because each `Setup Node.js` step carries no
    `if:` and so runs whenever its job does.
    """
    uncovered = [j for j in _jobs_reading_the_node_pin() if not _matches(".nvmrc", _patterns_gating(j))]
    assert not uncovered, f"a .nvmrc bump cannot trigger: {uncovered}"


# --- shell lint (kindred#2663 Gap C) ---------------------------------------
#
# The shellcheck invocation was written out three times -- ci.yml, .lefthook.yml
# and scripts/pre-push-verify.sh -- as a hand-maintained `find` over four fixed
# roots. Three copies had already drifted into two different commands, and the
# root list did not match what the repo actually holds: four scripts under
# frontend/ and tests/shell/ could not trigger the job that linted them, and
# .claude/hooks/worktree-guard.sh was linted by nothing at all.
#
# Both directions matter and only one of them was ever asserted. `lint_set is a
# subset of the gate` passes green over a widened gate that lints a stale file
# list -- which would report the step as `success` on a file it never opened,
# strictly worse than today's uninformative `skipped`.


def _shellcheck_script() -> Path:
    return REPO_ROOT / "scripts/ci/shellcheck-all.sh"


def _shellcheck_lint_set() -> list[str]:
    """The files scripts/ci/shellcheck-all.sh lints, derived by PARSING it.

    Not by running it. Once the command is `git ls-files '*.sh'`, asserting the
    result of running it against `git ls-files '*.sh'` is circular and passes
    however the script is broken.
    """
    text = _shellcheck_script().read_text()
    m = re.search(r"git ls-files -z (?P<globs>.+?)\)", text)
    assert m, f"could not read the file selection out of the script:\n{text}"
    globs = [g.strip("'\"") for g in m.group("globs").split()]
    files = _tracked(*globs)
    assert len(files) >= 40, f"parsed lint set collapsed to {len(files)} files: {globs}"
    return files


def test_shellcheck_gate_covers_every_file_it_lints():
    """Every file the shellcheck step opens must be able to trigger that step.

    Asserted against the gate that actually governs the step. It carries
    `shell || goLint || docker`; since kindred#2729 that lives on the
    `shell-lint` job rather than on the step inside go-lint, and the owning job
    is derived so a future move follows automatically.
    """
    job = _job_with_step("Shell script linting")
    patterns = _patterns_gating_step(job, "Shell script linting (shellcheck)")
    uncovered = [f for f in _shellcheck_lint_set() if not _matches(f, patterns)]
    assert not uncovered, f"{len(uncovered)} linted shell scripts cannot trigger the step: {uncovered}"


def test_every_tracked_shell_script_is_linted():
    """The other direction: a tracked *.sh the command never opens is unlinted.

    `.claude/hooks/worktree-guard.sh` was exactly that -- it lives outside the
    four `find` roots, and test-worktree-guard.sh pins its behaviour while
    nothing checked its syntax.
    """
    linted = set(_shellcheck_lint_set())
    unlinted = [f for f in _tracked("*.sh") if f not in linted]
    assert not unlinted, f"{len(unlinted)} tracked shell scripts are linted by nothing: {unlinted}"


def test_dotfile_directories_are_matched_explicitly_not_by_luck():
    """`**/*.sh` matching a dotted directory depends on the action's glob options.

    dorny/paths-filter runs picomatch, whose `dot` option decides whether `*`
    crosses a leading dot. It is set today at the pinned SHA, but an action bump
    can change it -- and Python's `full_match` IS dot-permissive, so this test
    would keep reporting `.claude/hooks/worktree-guard.sh` as covered while CI
    silently stopped firing on it. Listing the dotted roots explicitly makes the
    coverage independent of that option.
    """
    patterns = _filters()["shell"]
    dotted = {f.split("/")[0] for f in _tracked("*.sh") if f.startswith(".")}
    for root in sorted(dotted):
        assert any(p.startswith(f"{root}/") for p in patterns), (
            f"`shell` covers {root}/ only via a bare `**` -- list {root}/**/*.sh explicitly"
        )


# --- frontend-lint & tests-frontend (kindred#2663 Gap A) -------------------
#
# Both gated on `frontend`, which had no entry matching
# `.github/workflows/ci.yml` -- frontend-lint's `npm audit --audit-level=high`
# threshold and tests-frontend's 2-way shard matrix both live there. Split into
# one filter per job here, matching the pythonLint/python and goLint/go
# precedent: their real inputs happen to coincide today (both read the whole
# frontend/ tree, `.nvmrc` for the toolchain pin `Setup Node.js` has no `if:`
# to guard, and ci.yml for their own job definition), but a future divergence
# -- a lint-only config file, a test-only fixture root -- is then a one-line
# change to one filter instead of a re-derivation of a filter two jobs share.
#
# `package*.json` and `tsconfig*.json` used to sit in the shared filter,
# matching nothing real: there is no root-level tsconfig, and the root
# package.json holds only commitlint/markdownlint-cli2 devDependencies -- both
# jobs run `npm ci` with `working-directory: ./frontend`, reading
# frontend/package.json and frontend/package-lock.json, already covered by
# `frontend/**` below. Worse than dead weight: bumping a root devDependency
# triggered the whole sharded frontend test suite and the
# eslint/prettier/tsc/npm-audit run for a file neither job ever opens.


def test_frontend_lint_gate_covers_every_tracked_frontend_file():
    """eslint, prettier and tsc all run over the whole frontend/ tree."""
    patterns = _patterns_gating("frontend-lint")
    uncovered = [f for f in _tracked("frontend/*") if not _matches(f, patterns)]
    assert not uncovered, f"{len(uncovered)} tracked frontend files cannot trigger frontend-lint: {uncovered[:5]}"


def test_frontend_lint_gate_covers_the_workflow_that_defines_it():
    """The `npm audit --audit-level=high` threshold and step order live here."""
    assert _matches(".github/workflows/ci.yml", _patterns_gating("frontend-lint"))


def test_tests_frontend_gate_covers_every_tracked_frontend_file():
    """vitest runs over the whole frontend/ tree, not only `*.test.ts` files."""
    patterns = _patterns_gating("tests-frontend")
    uncovered = [f for f in _tracked("frontend/*") if not _matches(f, patterns)]
    assert not uncovered, f"{len(uncovered)} tracked frontend files cannot trigger tests-frontend: {uncovered[:5]}"


def test_tests_frontend_gate_covers_the_workflow_that_defines_it():
    """The 2-way shard matrix and the `--shard=.../2` argument live here."""
    assert _matches(".github/workflows/ci.yml", _patterns_gating("tests-frontend"))


def test_frontend_filters_do_not_react_to_the_root_package_json():
    """The root package.json is commitlint/markdownlint-cli2 config, not frontend's.

    `package*.json` used to match it (and nothing else, since there is no
    root-level tsconfig for the sibling `tsconfig*.json` entry to match
    either) -- a bump to a root devDependency ran the whole sharded frontend
    test suite and eslint/prettier/tsc/npm-audit for a file neither job ever
    opens.
    """
    for job in ("frontend-lint", "tests-frontend"):
        patterns = _patterns_gating(job)
        assert not _matches("package.json", patterns), f"root package.json still triggers {job}"
        assert not _matches("package-lock.json", patterns), f"root package-lock.json still triggers {job}"


# --- docker-lint (kindred#2663 Gap A) ---------------------------------------
#
# docker-lint gated on `docker`, the same filter go-lint's job- and step-level
# gates read to catch docker/init-entrypoint.sh for its shellcheck step -- a
# dependency `shell`'s blanket `**/*.sh` already covers on its own since the
# Gap C fix (kindred#2663; scripts/ci/shellcheck-all.sh now selects by
# `git ls-files '*.sh'`, not a fixed set of roots). That's why this gives
# docker-lint its own `dockerLint` filter rather than widening the shared one:
# `docker/**` never covered `frontend/Caddyfile` (not under docker/) or
# ci.yml (the job's own HADOLINT_VERSION pin, the Dockerfile list in its
# `for df in ...` loop, and both `caddy adapt` invocations all live there), and
# widening `docker` to add those would also widen go-lint's gate for no
# reason -- that job's only real dependency on `docker` is the .sh file
# `shell` already matches independently. `docker` itself is left untouched:
# go-lint still reads it, so it stays alive and is not the orphaned-filter
# shape kindred#2663's suggested fix warns about.


def _docker_lint_dockerfiles() -> list[str]:
    """The Dockerfiles hadolint lints, derived by PARSING the `for df in ...` loop.

    Not hardcoded: a Dockerfile added to the loop becomes a real input the
    moment it's added, whether or not this list is updated to match.
    """
    steps = _ci()["jobs"]["docker-lint"]["steps"]
    run = next(st["run"] for st in steps if st.get("name") == "Dockerfile linting (hadolint)")
    m = re.search(r"for df in (.+?); do", run)
    assert m, f"could not read the Dockerfile list out of the step: {run!r}"
    files = m.group(1).split()
    assert len(files) >= 4, f"parsed Dockerfile list collapsed to {len(files)}: {files}"
    return files


def _docker_lint_caddyfiles() -> list[str]:
    """The Caddyfiles `caddy adapt` validates, derived by PARSING the step."""
    steps = _ci()["jobs"]["docker-lint"]["steps"]
    run = next(st["run"] for st in steps if st.get("name") == "Caddyfile validation")
    files = re.findall(r"< (\S+)", run)
    assert len(files) == 2, f"expected 2 Caddyfiles, parsed {files} out of: {run!r}"
    return files


def test_docker_lint_gate_covers_every_dockerfile_it_lints():
    patterns = _patterns_gating("docker-lint")
    uncovered = [f for f in _docker_lint_dockerfiles() if not _matches(f, patterns)]
    assert not uncovered, f"Dockerfiles cannot trigger docker-lint: {uncovered}"


def test_docker_lint_gate_covers_every_caddyfile_it_validates():
    """Includes `frontend/Caddyfile` -- NOT under docker/, so `docker/**` never covered it."""
    patterns = _patterns_gating("docker-lint")
    uncovered = [f for f in _docker_lint_caddyfiles() if not _matches(f, patterns)]
    assert not uncovered, f"Caddyfiles cannot trigger docker-lint: {uncovered}"


def _docker_lint_superuser_gate_probe() -> str:
    """The script the `Caddy superuser API gate` step runs, derived by PARSING the step."""
    steps = _ci()["jobs"]["docker-lint"]["steps"]
    step = next((st for st in steps if st.get("name") == "Caddy superuser API gate"), None)
    assert step, "docker-lint has no 'Caddy superuser API gate' step"
    m = re.search(r"(scripts/\S+\.sh)", step["run"])
    assert m, f"could not read the probe script out of the step: {step['run']!r}"
    return m.group(1)


def test_docker_lint_gate_covers_the_superuser_gate_probe():
    """The probe is a real input of the job: editing only the script must re-run it.

    It checks docker/Caddyfile's superuser-API gate by behaviour, every spelling
    of the path (case, collection id, %-encoding) -- the class of bypass a
    literal path rule let through at the Traefik layer.
    """
    probe = _docker_lint_superuser_gate_probe()
    assert (REPO_ROOT / probe).is_file(), f"{probe} does not exist"
    assert _matches(probe, _patterns_gating("docker-lint")), f"{probe} cannot trigger docker-lint"


def _docker_lint_api_upgrade_probe() -> str:
    """The script the `Caddy API upgrade strip` step runs, derived by PARSING the step."""
    steps = _ci()["jobs"]["docker-lint"]["steps"]
    step = next((st for st in steps if st.get("name") == "Caddy API upgrade strip"), None)
    assert step, "docker-lint has no 'Caddy API upgrade strip' step"
    m = re.search(r"(scripts/\S+\.sh)", step["run"])
    assert m, f"could not read the probe script out of the step: {step['run']!r}"
    return m.group(1)


def test_docker_lint_gate_covers_the_api_upgrade_probe():
    """The probe is a real input of the job: editing only the script must re-run it."""
    probe = _docker_lint_api_upgrade_probe()
    assert (REPO_ROOT / probe).is_file(), f"{probe} does not exist"
    assert _matches(probe, _patterns_gating("docker-lint")), f"{probe} cannot trigger docker-lint"


def _docker_lint_cache_headers_probe() -> str:
    """The script the `Caddy cache headers` step runs, derived by PARSING the step."""
    steps = _ci()["jobs"]["docker-lint"]["steps"]
    step = next((st for st in steps if st.get("name") == "Caddy cache headers"), None)
    assert step, "docker-lint has no 'Caddy cache headers' step"
    m = re.search(r"(scripts/\S+\.sh)", step["run"])
    assert m, f"could not read the probe script out of the step: {step['run']!r}"
    return m.group(1)


def test_docker_lint_gate_covers_the_cache_headers_probe():
    """The probe is a real input of the job: editing only the script must re-run it.

    It checks docker/Caddyfile's Cache-Control policy by behaviour, against a stub
    upstream that sends a long-lived header of its own.
    """
    probe = _docker_lint_cache_headers_probe()
    assert (REPO_ROOT / probe).is_file(), f"{probe} does not exist"
    assert _matches(probe, _patterns_gating("docker-lint")), f"{probe} cannot trigger docker-lint"


def test_docker_lint_gate_covers_the_files_the_cache_headers_probe_serves():
    """The probe serves every file in frontend/public and asserts a policy for each.

    Adding one (a new HTML page, a new icon) changes what the probe checks, so it
    must re-run the job.
    """
    public = sorted(str(f.relative_to(REPO_ROOT)) for f in (REPO_ROOT / "frontend/public").rglob("*") if f.is_file())
    assert public, "frontend/public is empty -- the probe would check nothing there"
    patterns = _patterns_gating("docker-lint")
    uncovered = [f for f in public if not _matches(f, patterns)]
    assert not uncovered, f"frontend/public files cannot trigger docker-lint: {uncovered}"


def test_docker_lint_gate_covers_the_hadolint_config():
    """Mounted into the hadolint container as `/.hadolint.yaml`."""
    assert _matches(".hadolint.yaml", _patterns_gating("docker-lint"))


def test_docker_lint_gate_covers_the_workflow_that_defines_it():
    """HADOLINT_VERSION, the Dockerfile list and both `caddy adapt` calls live here."""
    assert _matches(".github/workflows/ci.yml", _patterns_gating("docker-lint"))


def test_docker_lint_does_not_react_to_docker_compose_files():
    """`docker-compose*.yml` sat in the old shared `docker` filter, matching
    nothing: no docker-lint step reads it, and it isn't a .sh file `shell`
    would need it for either. Not carried into `dockerLint`.
    """
    assert not _matches("docker-compose.yml", _patterns_gating("docker-lint"))


def test_every_shellcheck_call_site_runs_the_same_command():
    """CI, lefthook and pre-push-verify must run ONE command, not three copies.

    They had drifted: ci.yml's `find` matched `-name 'pre-*'` and `-name 'post-*'`
    as well as `*.sh`, and the other two did not. A local pre-push that lints a
    different set than CI is a pre-push that cannot tell you CI will pass.
    """
    script = "scripts/ci/shellcheck-all.sh"
    assert _shellcheck_script().exists(), f"{script} does not exist"

    ci_run = next(
        st["run"]
        for st in _ci()["jobs"][_job_with_step("Shell script linting")]["steps"]
        if str(st.get("name") or "").startswith("Shell script linting")
    )
    lefthook = (REPO_ROOT / ".lefthook.yml").read_text()
    prepush = (REPO_ROOT / "scripts/pre-push-verify.sh").read_text()

    for name, text in (("ci.yml", ci_run), (".lefthook.yml", lefthook), ("pre-push-verify.sh", prepush)):
        assert script in text, f"{name} does not delegate to {script}"
        assert "-maxdepth" not in text or name != "ci.yml", f"{name} still hand-rolls a find"


# --- Go version alignment guard ---------------------------------------------
#
# scripts/ci/check-go-version-alignment.sh enforces "pocketbase/go.mod picks the
# minor; every build uses the latest patch of it". It runs in docker-lint, so
# every file it READS must be able to trigger docker-lint -- otherwise a PR
# drifting only a go.mod or a workflow's setup-go pin skips the guard, and a
# skipped job counts as OK in ci-summary.


def _go_alignment_step_scripts() -> list[str]:
    """The scripts the `Go version alignment` step runs, derived by PARSING the step."""
    steps = _ci()["jobs"]["docker-lint"]["steps"]
    step = next((st for st in steps if st.get("name") == "Go version alignment"), None)
    assert step, "docker-lint has no 'Go version alignment' step"
    scripts = re.findall(r"(scripts/\S+\.sh)", step["run"])
    assert len(scripts) == 2, f"expected the guard and its self-test, parsed {scripts}"
    return scripts


def test_docker_lint_gate_covers_the_go_alignment_guard_and_its_self_test():
    patterns = _patterns_gating("docker-lint")
    for script in _go_alignment_step_scripts():
        assert (REPO_ROOT / script).is_file(), f"{script} does not exist"
        assert _matches(script, patterns), f"{script} cannot trigger docker-lint"


def test_docker_lint_gate_covers_every_go_alignment_input():
    """The go directives, every Dockerfile (the guard globs docker/Dockerfile*,
    so a NEW Dockerfile is an input the moment it exists), and every workflow
    (the guard rejects a literal setup-go `go-version:` in any of them)."""
    patterns = _patterns_gating("docker-lint")
    inputs = [
        "pocketbase/go.mod",
        "docker/healthcheck/go.mod",
        "go.work",
        "docker/Dockerfile.some-future-image",
        *_tracked("docker/Dockerfile*"),
        *_tracked(".github/workflows/*.yml"),
    ]
    uncovered = [f for f in inputs if not _matches(f, patterns)]
    assert not uncovered, f"Go alignment inputs cannot trigger docker-lint: {uncovered}"


# --- Go version alignment: every setup-go installs go_minor's latest patch --
#
# The guard checks the SHAPE of each setup-go step line by line. What it cannot
# see is the job graph -- that `needs.detect-changes.outputs.go_minor` is only
# non-empty in a job that actually `needs: detect-changes` (otherwise it
# resolves to '' and setup-go falls back to the runner's preinstalled Go) --
# nor what the detect-changes step computes. Both are pinned here.


def _setup_go_steps() -> list[tuple[str, dict[str, Any], dict[str, Any]]]:
    found = []
    for job_name, job in _ci()["jobs"].items():
        for step in job.get("steps", []):
            if str(step.get("uses", "")).startswith("actions/setup-go@"):
                found.append((job_name, job, step))
    assert found, "ci.yml has no setup-go step -- this test would prove nothing"
    return found


def test_every_setup_go_step_installs_the_latest_patch_of_go_minor():
    for job_name, job, step in _setup_go_steps():
        needs = job.get("needs", [])
        needs = [needs] if isinstance(needs, str) else needs
        assert "detect-changes" in needs, f"{job_name} reads go_minor but does not need detect-changes"
        with_ = step.get("with", {})
        assert "go-version-file" not in with_, f"{job_name}: go-version-file installs the go line's exact patch"
        assert with_.get("go-version") == "${{ needs.detect-changes.outputs.go_minor }}", (
            f"{job_name}: go-version is {with_.get('go-version')!r}"
        )
        assert with_.get("check-latest") is True, f"{job_name}: setup-go needs check-latest: true"


def _run_go_minor_step(tmp_path: Path, go_line: str) -> tuple[int, str]:
    """Run detect-changes' `go` step against a go.mod whose go line is <go_line>."""
    steps = _ci()["jobs"]["detect-changes"]["steps"]
    step = next((st for st in steps if st.get("id") == "go"), None)
    assert step, "detect-changes has no step with id `go`"
    (tmp_path / "pocketbase").mkdir()
    (tmp_path / "pocketbase" / "go.mod").write_text(f"module example.invalid/pb\n\n{go_line}\n\nrequire (\n)\n")
    out = tmp_path / "github_output"
    out.write_text("")
    result = subprocess.run(
        ["bash", "-e", "-c", step["run"]],
        cwd=tmp_path,
        env={"GITHUB_OUTPUT": str(out), "PATH": "/usr/bin:/bin"},
        capture_output=True,
        text=True,
    )
    return result.returncode, out.read_text()


def test_go_minor_drops_the_patch_the_go_tool_writes(tmp_path):
    """`go get` rewrites `go 1.27` to `go 1.27.0`; CI must still install 1.27's latest."""
    assert _run_go_minor_step(tmp_path, "go 1.27.0") == (0, "go_minor=1.27\n")


def test_go_minor_reads_a_bare_minor(tmp_path):
    assert _run_go_minor_step(tmp_path, "go 1.27") == (0, "go_minor=1.27\n")


def test_go_minor_fails_loudly_on_an_unparseable_go_line(tmp_path):
    """An empty go_minor would make every setup-go use the runner's preinstalled Go."""
    code, written = _run_go_minor_step(tmp_path, "go banana")
    assert code != 0
    assert written == ""


def test_ci_runs_on_pull_requests_whatever_they_target() -> None:
    """A stacked PR targets another feature branch, not main.

    `pull_request: branches: [main]` (there since the initial commit, never a
    recorded decision) meant a stacked PR ran no CI at all -- only the title
    check -- until it was retargeted, so a broken stack surfaced late. #2870
    sat with no CI Gate for exactly this reason.
    """
    raw: Any = yaml.safe_load(CI_WORKFLOW.read_text())
    on = raw.get("on", raw.get(True))  # PyYAML reads a bare `on:` key as True
    trigger = on["pull_request"]
    assert not (isinstance(trigger, dict) and ("branches" in trigger or "branches-ignore" in trigger)), trigger


# The PocketBase collection-rule probes (pocketbase/main_anonymous_access_test.go)
# are built only WITHOUT the race detector: under -race the goja runtime that
# applies pb_migrations took them from ~5s to ~208s on a CI shard, and the probes
# are serial, so there is nothing for it to find. That is only safe while some
# non-race step still runs them on every PR that can change a collection rule.
RULE_PROBE_STEP = "Collection rule probes (no race detector)"
RULE_PROBE_FILE = "pocketbase/main_anonymous_access_test.go"


def _rule_probe_step() -> tuple[str, dict[str, Any]]:
    job = _job_with_step(RULE_PROBE_STEP)
    step = next(st for st in _ci()["jobs"][job]["steps"] if st.get("name") == RULE_PROBE_STEP)
    return job, step


def _go_test_names(path: str) -> list[str]:
    return re.findall(r"^func (Test\w+)\(t \*testing\.T\)", (REPO_ROOT / path).read_text(), re.MULTILINE)


def test_rule_probe_file_is_excluded_from_the_race_shards():
    """The build constraint is what keeps ~200s off a race shard.

    go_test_shard.py lists tests with the same flags it runs them with, so a
    file the -race build excludes drops out of the shard inventory cleanly
    rather than being reported as selected-but-never-ran.
    """
    first = (REPO_ROOT / RULE_PROBE_FILE).read_text().splitlines()[0]
    assert first == "//go:build !race", f"{RULE_PROBE_FILE} must start with //go:build !race, got {first!r}"


def test_rule_probe_step_runs_every_probe_test_without_race():
    """Every Test in the file is named by the non-race step, and the step never adds -race.

    The step greps `--- PASS: <name> (` for each name it lists, so a test the
    step forgets to list is the only way one could silently stop running.
    """
    _, step = _rule_probe_step()
    run = step["run"]
    assert "-race" not in run, "the rule probes are excluded from -race builds; -race here runs nothing"
    assert step.get("working-directory") == "./pocketbase"
    names = _go_test_names(RULE_PROBE_FILE)
    assert names, f"no tests found in {RULE_PROBE_FILE}"
    missing = [n for n in names if n not in run]
    assert not missing, f"{RULE_PROBE_STEP} does not run {missing}"
    assert "--- PASS: $t (" in run, "the step must prove each named test PASSED, not merely that go test exited 0"


def test_rule_probe_step_can_be_triggered_by_everything_that_changes_a_rule():
    """A collection rule lives in a migration; the guard itself lives in a .go file.

    Either changing alone must run the step, or a PR loosening a rule (or
    weakening the guard) skips it -- and ci-summary counts skipped as OK.
    """
    job, _ = _rule_probe_step()
    patterns = _patterns_gating_step(job, RULE_PROBE_STEP)
    required = [
        "pocketbase/pb_migrations/1500000999_example.js",
        RULE_PROBE_FILE,
    ]
    uncovered = [f for f in required if not _matches(f, patterns)]
    assert not uncovered, f"{RULE_PROBE_STEP} cannot be triggered by {uncovered}"
    assert _own_definition_edit_triggers_step(job, RULE_PROBE_STEP), (
        f"an edit to {RULE_PROBE_STEP}'s own definition in ci.yml cannot run it"
    )


# Every other pocketbase test file built only WITHOUT the race detector (it, too,
# applies the migration chain through newMigratedTestApp) runs in a sibling
# non-race step. The -race shards never build such a file, so a test no non-race
# step names never runs in CI at all -- which is how the migrated-schema tests
# of kindred#3430 first shipped.
NON_RACE_SCHEMA_STEP = "Migrated-schema tests (no race detector)"


def _non_race_go_test_files() -> list[str]:
    return [
        p
        for p in _tracked("pocketbase/*_test.go", "pocketbase/**/*_test.go")
        if (REPO_ROOT / p).read_text().splitlines()[0] == "//go:build !race"
    ]


def test_every_non_race_go_test_runs_in_a_non_race_step():
    """A `//go:build !race` test runs only if a non-race step names it and proves it PASSED."""
    job = _job_with_step(RULE_PROBE_STEP)
    runs = [
        str(st["run"])
        for st in _ci()["jobs"][job]["steps"]
        if str(st.get("name") or "").endswith("(no race detector)") and "-race" not in str(st.get("run") or "")
    ]
    files = _non_race_go_test_files()
    assert RULE_PROBE_FILE in files
    for path in files:
        # The steps run `go test .` from ./pocketbase, which builds that package alone.
        assert PurePosixPath(path).parent == PurePosixPath("pocketbase"), f"{path}: no non-race step builds its package"
        for name in _go_test_names(path):
            named = [r for r in runs if re.search(rf"\b{name}\b", r) and "--- PASS: $t (" in r]
            assert named, f"{path}: {name} is built only without -race, and no non-race step in {job} runs it"


def test_non_race_schema_step_can_be_triggered_by_a_migration_or_its_tests():
    job = _job_with_step(NON_RACE_SCHEMA_STEP)
    patterns = _patterns_gating_step(job, NON_RACE_SCHEMA_STEP)
    required = [
        "pocketbase/pb_migrations/1500000999_example.js",
        "pocketbase/main_text_caps_raise_schema_test.go",
    ]
    uncovered = [f for f in required if not _matches(f, patterns)]
    assert not uncovered, f"{NON_RACE_SCHEMA_STEP} cannot be triggered by {uncovered}"
    assert _own_definition_edit_triggers_step(job, NON_RACE_SCHEMA_STEP), (
        f"an edit to {NON_RACE_SCHEMA_STEP}'s own definition in ci.yml cannot run it"
    )


# --- the Go jobs and ci.yml (GO-4) ---------------------------------------------
#
# `go` listed `.github/workflows/ci.yml` whole, so a hadolint bump in docker-lint
# or a zizmor pin ran all three -race shards and the migrations job. It now lists
# the self-diff script instead, and the Go jobs read `goJobDef`, which is `true`
# only when a Go job's own section, the go_minor step or a workflow-wide key
# changed. test_workflow_section_changed.py pins the script and its derivation.


def test_go_filter_does_not_run_the_go_jobs_on_any_ci_yml_edit():
    patterns = _filters()["go"]
    assert not _matches(".github/workflows/ci.yml", patterns)
    assert "scripts/ci/workflow_section_changed.py" in patterns


def test_go_jobs_run_on_an_edit_to_their_own_definition():
    for job in ("tests-go", "tests-migrations"):
        assert SELF_DIFF_OUTPUT in _gating_filters(job), f"{job} does not read {SELF_DIFF_OUTPUT}"


def test_go_tests_do_not_run_on_a_lint_config_only_change():
    """No Go test or migrations step reads `.golangci.yml`; go-lint and tests-python do.

    The only mentions of it under pocketbase/ are comments, and `go test` ignores
    its build tags. test_go_gate_covers_every_non_go_file_a_go_test_reads would
    fail if a test started reading it.
    """
    for job in ("tests-go", "tests-migrations"):
        assert not _matches(".golangci.yml", _patterns_gating(job)), job
    assert _matches(".golangci.yml", _patterns_gating("go-lint"))
    assert _matches(".golangci.yml", _patterns_gating("tests-python"))


# --------------------------- aid mutation gate ---------------------------
# scripts/ci/mutation_gate.py fails a PR that leaves a mutant alive on a changed aid
# line (owner, 2026-12-07). A gate that cannot see those files goes *skipped*, which
# CI Gate counts as OK -- the false green this file exists to prevent.


def test_mutation_aid_gate_covers_every_tracked_aid_python_file():
    patterns = _patterns_gating("mutation-aid")
    uncovered = [f for f in _tracked("bunking/financial_aid/*") if f.endswith(".py") and not _matches(f, patterns)]
    assert not uncovered, f"{len(uncovered)} aid files cannot trigger mutation-aid: {uncovered[:5]}"


def test_mutation_aid_gate_covers_its_script_config_and_workflow():
    """The gate script, the [tool.mutmut] config in pyproject.toml, the mutmut pin in
    uv.lock and the job's own definition all change what the gate checks."""
    patterns = _patterns_gating("mutation-aid")
    for path in ("scripts/ci/mutation_gate.py", "pyproject.toml", "uv.lock", ".github/workflows/ci.yml"):
        assert _matches(path, patterns), path


def test_mutation_aid_does_not_run_on_unrelated_python_changes():
    """Every aid PR pays for a full stats run of the aid tests; a solver PR should not."""
    assert not _matches("bunking/solver/direct_solver.py", _patterns_gating("mutation-aid"))


def test_mutation_aid_runs_only_on_pull_requests():
    """It diffs against the PR's base; a push to main has no base to diff against."""
    assert "github.event_name == 'pull_request'" in _ci()["jobs"]["mutation-aid"]["if"]


def test_mutation_aid_checks_out_full_history_for_the_merge_base_diff():
    checkout = _ci()["jobs"]["mutation-aid"]["steps"][0]
    assert checkout["with"]["fetch-depth"] == 0


# ---------------------------------------------------------------------------
# Files that tests READ but that are not the test runner's own language.
#
# `go` watched only `pocketbase/**/*.go`, yet the -race suite reads migrations,
# testdata, two Caddyfiles, a Python module and two frontend files; `frontend`
# watched only `frontend/**`, yet vitest reads fixtures and Python modules under
# tests/ and bunking/. A PR touching only such a file ran none of the tests that
# police it and merged green (a skipped job counts as OK in `ci-summary`).
#
# These guards DERIVE the read set from the test sources, so a new read cannot
# drift. Static limits, deliberately accepted:
#   * a bare single-segment literal (no `/`) is not seen, nor is a path whose
#     first argument is a variable (`filepath.Join(root, "x")`);
#   * only string LITERALS are seen. A path built from a variable
#     (`filepath.Join(dir, name)`) contributes its leading literal segments as a
#     directory, and nothing at all when it has none;
#   * Go literals resolve against the test file's own directory (go test's cwd);
#     frontend literals must contain `..` (the `__dirname`-relative idiom) and
#     resolve against the test file's directory;
#   * only paths that resolve to TRACKED files count, so untracked private
#     config symlinks (config/*.local.json) are not demanded of the filter.
# ---------------------------------------------------------------------------

_GO_STRING = re.compile(r'"((?:[^"\\\n]|\\.)*)"|`([^`]*)`')
_GLOB_CHARS = re.compile(r"[*?\[]")


def _all_tracked() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files"], cwd=REPO_ROOT, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    assert out
    return out


def _tracked_matches(resolved: str, tracked: list[str], *, test_dir: str) -> list[str]:
    """Tracked files a resolved path (file, glob or directory prefix) denotes."""
    if resolved.startswith("..") or resolved in ("", "."):
        return []
    if _GLOB_CHARS.search(resolved):
        return [t for t in tracked if PurePosixPath(t).full_match(resolved)]
    if resolved in tracked:
        return [resolved]
    # A directory read. An ancestor of the test itself (e.g. a walk of ".." that
    # parses every .go file) is the test's own language, not a data read.
    if test_dir == resolved or test_dir.startswith(resolved + "/"):
        return []
    prefix = resolved.rstrip("/") + "/"
    return [t for t in tracked if t.startswith(prefix)]


def _go_literals(source: str) -> list[str]:
    """Path-like literals from one Go test file, whole-file.

    Joins every `filepath.Join(...)` / `path.Join(...)` call (balanced
    parentheses, so multi-line calls work) into one path from its leading
    literal arguments, and also takes every plain literal containing a `/`.
    """
    found: list[str] = []
    for m in re.finditer(r"\b(?:filepath|path)\.Join\(", source):
        depth, i, args, cur = 1, m.end(), [], ""
        while i < len(source) and depth:
            ch = source[i]
            if ch in '"`':
                s = _GO_STRING.match(source, i)
                if not s:
                    break
                cur += source[i : s.end()]
                i = s.end()
                continue
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if not depth:
                    break
            if ch == "," and depth == 1:
                args.append(cur.strip())
                cur = ""
            else:
                cur += ch
            i += 1
        args.append(cur.strip())
        parts: list[str] = []
        for a in args:
            s = _GO_STRING.fullmatch(a)
            if not s:
                break  # first non-literal argument ends the static prefix
            parts.append(s.group(1) if s.group(1) is not None else s.group(2))
        if parts:
            found.append("/".join(parts))
    for s in _GO_STRING.finditer(source):
        lit = s.group(1) if s.group(1) is not None else s.group(2)
        if "/" in lit and " " not in lit and "://" not in lit and not lit.startswith("/"):
            found.append(lit)
    return found


def _go_test_reads() -> dict[str, set[str]]:
    """{tracked non-.go file a Go test reads: {test files that read it}}."""

    tracked = _all_tracked()
    reads: dict[str, set[str]] = {}
    for test in (t for t in tracked if t.startswith("pocketbase/") and t.endswith("_test.go")):
        test_dir = posixpath.dirname(test)
        source = (REPO_ROOT / test).read_text()
        for lit in _go_literals(source):
            resolved = posixpath.normpath(posixpath.join(test_dir, lit))
            for hit in _tracked_matches(resolved, tracked, test_dir=test_dir):
                if not (hit.startswith("pocketbase/") and hit.endswith(".go")):
                    reads.setdefault(hit, set()).add(test)
    return reads


def test_go_gate_covers_every_non_go_file_a_go_test_reads():
    """Migrations, testdata, Caddyfiles and cross-surface files read by -race tests."""
    reads = _go_test_reads()
    # Prove the scanner sees the idioms, so an empty result cannot pass vacuously.
    assert any(p.startswith("pocketbase/pb_migrations/") for p in reads), "scanner missed every migration read"
    assert "pocketbase/rbac/testdata/view_as_vectors.json" in reads, "scanner missed a Join-less testdata read"
    assert "pocketbase/sync/testdata/svi_field_names.txt" in reads, "scanner missed a filepath.Join testdata read"
    assert "docker/Caddyfile" in reads, "scanner missed a literal-keyed map read"
    assert "frontend/Caddyfile" in reads, "scanner missed a literal-keyed map read"
    patterns = _patterns_gating("tests-go")
    uncovered = {p: sorted(t) for p, t in reads.items() if not _matches(p, patterns)}
    assert not uncovered, f"{len(uncovered)} files read by Go tests cannot trigger tests-go: " + "; ".join(
        f"{p} (read by {ts[0]})" for p, ts in sorted(uncovered.items())[:8]
    )


_TS_STRING = re.compile(r"""'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`([^`$]*)`""")


def _frontend_test_reads() -> dict[str, set[str]]:
    """{tracked file outside frontend/ that a vitest file reaches by a `..` literal}.

    Whole-file, so `resolve(\\n __dirname,\\n '../../x'\\n)` is seen as well as
    one-liners. Import specifiers also contain `..` but resolve inside frontend/
    (or to nothing tracked outside it), so they drop out on their own.
    """

    tracked = _all_tracked()
    reads: dict[str, set[str]] = {}
    tests = [t for t in tracked if t.startswith("frontend/src/") and re.search(r"\.test\.tsx?$", t)]
    for test in tests:
        test_dir = posixpath.dirname(test)
        for s in _TS_STRING.finditer((REPO_ROOT / test).read_text()):
            lit = next(g for g in s.groups() if g is not None)
            if "../" not in lit or " " in lit:
                continue
            resolved = posixpath.normpath(posixpath.join(test_dir, lit))
            if resolved.startswith("frontend/"):
                continue
            for hit in _tracked_matches(resolved, tracked, test_dir=test_dir):
                reads.setdefault(hit, set()).add(test)
    return reads


def test_frontend_gate_covers_every_file_outside_frontend_a_vitest_file_reads():
    reads = _frontend_test_reads()
    assert "tests/fixtures/session_order_cases.json" in reads, "scanner missed a one-line resolve()"
    assert "bunking/satisfaction/test_fixtures/predicate_cases.json" in reads, "scanner missed a multi-line resolve()"
    patterns = _patterns_gating("tests-frontend")
    uncovered = {p: sorted(t) for p, t in reads.items() if not _matches(p, patterns)}
    assert not uncovered, f"{len(uncovered)} files read by vitest cannot trigger tests-frontend: " + "; ".join(
        f"{p} (read by {ts[0]})" for p, ts in sorted(uncovered.items())
    )


# --- tests-python ------------------------------------------------------------
#
# The same hole on the Python side, and the widest: parity tests here read Go,
# TypeScript, prompts, migrations, Dockerfiles and shell scripts. The scanner and
# its limits are in python_test_reads.py.

# (test file, folder or glob it walks) -> why the filter does not list what it
# walks. Watching these would run the Python suite on every Go or frontend PR.
PYTHON_TREE_SCANS = (
    {
        ("tests/unit/api/services/test_aid_adults_guards.py", folder): (
            "allow-list scan of the whole tree for one field name; the files it names are asserted below"
        )
        for top in ("api", "bunking", "docker", "frontend/src", "pocketbase", "scripts")
        for folder in (top, f"{top}/**/*")
    }
    | {
        ("tests/unit/scripts/test_lineage_switch_order.py", walked): (
            "looks for a second caller of one route; the one folder allowed to call it is on the filter"
        )
        for walked in ("frontend/src", "frontend/src/**/*.ts", "frontend/src/**/*.tsx")
    }
    | {
        ("tests/setup/test_fixture_migration_pin.py", "pocketbase/**/*.go"): (
            "looks for a migration registered in Go code, which this repo has never had"
        ),
        ("tests/unit/scripts/test_ci_path_filters.py", "frontend/public/**/*"): (
            "lists file names to check docker-lint's gate, and docker-lint watches them itself"
        ),
    }
)


def _python_test_reads() -> dict[tuple[str, str], set[str]]:
    """{(test file, the file, folder or glob it reads): the tracked files that is}."""
    tracked = set(_all_tracked())
    parsed: dict[str, TestModule] = {}

    def parse(path: str) -> TestModule:
        if path not in parsed:
            parsed[path] = TestModule(path, (REPO_ROOT / path).read_text(), load)
        return parsed[path]

    def load(module: str) -> TestModule | None:
        base = module.replace(".", "/")
        path = next((p for p in (f"{base}.py", f"{base}/__init__.py") if p in tracked), None)
        return parse(path) if path else None

    return {
        (test, named): hits
        for test in sorted(t for t in tracked if t.startswith("tests/") and t.endswith(".py"))
        if may_read((REPO_ROOT / test).read_text())
        for named, hits in parse(test).reads(tracked).items()
    }


def test_tests_python_gate_covers_every_file_a_python_test_reads():
    """A PR changing only one of these files merged green with its parity test never run."""
    reads = _python_test_reads()
    # Prove the scanner sees each idiom, so an empty result cannot pass vacuously.
    named = {name for _, name in reads}
    for path, idiom in {
        "frontend/src/constants/permissions.ts": 'REPO_ROOT / "a" / "b"',
        "frontend/src/components/camperships/season/rules/rulesModel.ts": 'REPO / "a/b"',
        "config/prompts/parse_bunk_with.txt": 'open("a/b")',
        "docker/Caddyfile": "REPO_ROOT / a parametrize argument",
        "docker/Dockerfile.api": "a path joined inside a helper",
        "pocketbase/jotform/*.go": "a glob",
        "pocketbase/pb_migrations": "a folder handed to a function",
    }.items():
        assert path in named, f"scanner missed {idiom}: {path}"

    patterns = _patterns_gating("tests-python")
    uncovered: dict[str, str] = {}
    for (test, name), hits in reads.items():
        if (test, name) in PYTHON_TREE_SCANS:
            continue
        for hit in hits:
            # A walk over a folder of code picks up its CLAUDE.md; no test reads one that way.
            if not _matches(hit, patterns) and not (hit != name and hit.endswith(".md")):
                uncovered[hit] = test
    assert not uncovered, f"{len(uncovered)} files read by Python tests cannot trigger tests-python: " + "; ".join(
        f"{path} (read by {test})" for path, test in sorted(uncovered.items())
    )


def test_every_exempt_tree_scan_still_exists():
    """A stale exemption would hide the next read that happens to match it."""
    stale = sorted(set(PYTHON_TREE_SCANS) - set(_python_test_reads()))
    assert not stale, f"no longer read, remove from PYTHON_TREE_SCANS: {stale}"


def test_tests_python_gate_covers_the_files_the_aid_adults_scan_names():
    """Its folders are exempt above, but losing the field from a file it names fails it."""
    patterns = _patterns_gating("tests-python")
    uncovered = sorted(f for f in AID_ADULTS_FILES if not _matches(f, patterns))
    assert not uncovered, f"cannot trigger tests-python: {uncovered}"


@pytest.mark.parametrize(
    "path",
    [
        # Not refreshing the CD fixture for a new migration is what
        # tests/setup/test_fixture_migration_pin.py exists to stop, and it runs here.
        "pocketbase/pb_migrations/1500009999_new_table.js",
        # Data the Python code itself loads, which the scanner cannot see.
        "config/prompts/new_prompt.txt",
        "bunking/geo_normalizer/data/new_places.json",
        "config/branding.json",
        "scripts/guide/facts.json",
    ],
)
def test_tests_python_gate_covers_a_new_migration_prompt_or_data_file(path):
    assert _matches(path, _patterns_gating("tests-python"))


def _reads_of(source: str, tracked: set[str]) -> set[str]:
    return set(TestModule("tests/unit/test_x.py", source, lambda _: None).reads(tracked))


@pytest.mark.parametrize(
    "source",
    [
        'ROOT = Path(__file__).resolve().parents[2]\nX = ROOT / "a" / "b.ts"',
        'X = Path(__file__).parent.parent.parent / "a/b.ts"',
        'X = Path(__file__).parents[2].joinpath("a", "b.ts")',
        'text = open("a/b.ts").read()',
        'text = Path("a/b.ts").read_text()',
        'ROOT = Path(__file__).parents[2]\nfor name in ("b.ts", "c.ts"):\n    (ROOT / "a" / name).read_text()',
        'ROOT = Path(__file__).parents[2]\nNAMES = ["a/b.ts"]\nX = [ROOT / n for n in NAMES]',
        'ROOT = Path(__file__).parents[2]\ndef read(name):\n    return (ROOT / name).read_text()\nread("a/b.ts")',
        'def root():\n    return Path(__file__).parents[2]\ndef test_x(root):\n    (root / "a/b.ts").read_text()',
        'ROOT = Path(__file__).parents[2]\n@pytest.mark.parametrize(("n", "f"), [(1, "a/b.ts")])\n'
        "def test_x(n, f):\n    (ROOT / f).read_text()",
        # Helpers: a method, a default, and two that share a name.
        "ROOT = Path(__file__).parents[2]\nclass TestX:\n    def _read(self, n):\n        return (ROOT / n).read_text()\n"
        '    def test_x(self):\n        self._read("a/b.ts")',
        'ROOT = Path(__file__).parents[2]\ndef read(n="a/b.ts"):\n    return (ROOT / n).read_text()',
        'ROOT = Path(__file__).parents[2]\ndef read(*, n="a/b.ts"):\n    return (ROOT / n).read_text()',
        "ROOT = Path(__file__).parents[2]\nclass A:\n    def r(self, n):\n        return ROOT / n\n"
        '    def test_x(self):\n        self.r("a/b.ts")\nclass B:\n    def r(self, n):\n        return n',
        # Attributes, dicts and the other ways to build a path.
        'class TestX:\n    DIR = Path(__file__).parents[2] / "a"\n    def test_x(self):\n        self.DIR / "b.ts"',
        'class TestX:\n    def setup_method(self):\n        self.d = Path(__file__).parents[2] / "a"\n'
        '    def test_x(self):\n        self.d / "b.ts"',
        'ROOT = Path(__file__).parents[2]\nD = {"x": "a/b.ts"}\nX = ROOT / D["x"]',
        'ROOT = Path(__file__).parents[2]\nD = {"x": "a/b.ts"}\nX = [ROOT / v for k, v in D.items()]',
        'ROOT = Path(__file__).parents[2]\nD = {"x": "a/b.ts"}\nX = [ROOT / v for v in D.values()]',
        'X = Path(__file__).parents[2] / ("a/b.ts" if CI else "a/gone.ts")',
        'X = Path(__file__).parents[2] / ("a/" + "b.ts")',
        'X = (Path(__file__).parents[2] / "a/z.ts").with_name("b.ts")',
        'X = (Path(__file__).parents[2] / "a/b.py").with_suffix(".ts")',
        'X = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "a", "b.ts")',
    ],
)
def test_the_python_read_scanner_follows_each_way_a_test_spells_a_path(source):
    assert _reads_of(source, {"a/b.ts", "a/other.ts"}) == {"a/b.ts"}


@pytest.mark.parametrize(
    "source",
    [
        'def test_x(tmp_path):\n    (tmp_path / "a/b.ts").write_text("")',
        'CASES = ["a/b.ts"]',
        'assert impacted(["a/b.ts"])',
        # A name means what its own function gave it, not what another one did.
        'ROOT = Path(__file__).parents[2]\ndef one():\n    n = "a/b.ts"\ndef two(n):\n    ROOT / n',
    ],
)
def test_the_python_read_scanner_ignores_a_path_that_is_only_data(source):
    assert _reads_of(source, {"a/b.ts"}) == set()


def test_the_python_read_scanner_counts_an_unknown_file_name_as_its_whole_folder():
    source = 'A = Path(__file__).parents[2] / "a"\ndef read(name):\n    return (A / name).read_text()'
    assert _reads_of(source, {"a/b.ts", "a/c.ts", "d/e.ts"}) == {"a"}


@pytest.mark.parametrize(
    "source",
    [
        'for p in (Path(__file__).parents[2] / "a").iterdir():\n    p.read_text()',
        'for name in os.listdir(os.path.join(os.path.dirname(__file__), "../../a")):\n    print(name)',
    ],
)
def test_the_python_read_scanner_counts_a_listed_folder_as_its_files(source):
    assert _reads_of(source, {"a/b.ts", "d/e.ts"}) == {"a"}


def test_the_python_read_scanner_does_not_count_asking_whether_a_folder_exists():
    source = 'A = os.path.join(os.path.dirname(__file__), "../../a")\nassert os.path.exists(A)'
    assert _reads_of(source, {"a/b.ts"}) == set()
