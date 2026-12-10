"""Frontend Lint runs tsc and prettier beside eslint; npm audit reads the lockfile.

The three lint tools are independent, so they run at once. Each still reports
as its own named step, and a failure must still turn the job red: the result
steps are what carry the exit code, so these tests pin their guards.
"""

import re
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).parents[3]
CI_TEXT = (REPO_ROOT / ".github/workflows/ci.yml").read_text()
CD_TEXT = (REPO_ROOT / ".github/workflows/cd.yml").read_text()
CI = yaml.safe_load(CI_TEXT)

RESULT_IF = "${{ !cancelled() && steps.bg.outcome == 'success' }}"


def _steps(job: str) -> list[dict[str, Any]]:
    steps: list[dict[str, Any]] = CI["jobs"][job]["steps"]
    return steps


def _step(job: str, name: str) -> dict[str, Any]:
    for s in _steps(job):
        if s.get("name") == name:
            return s
    raise AssertionError(f"{job} has no step {name!r}")


def _bg() -> dict[str, Any]:
    for s in _steps("frontend-lint"):
        if s.get("id") == "bg":
            return s
    raise AssertionError("frontend-lint has no step with id: bg")


def test_both_result_steps_are_guarded_by_bg_outcome():
    for name in ("TypeScript type check", "Prettier formatting check"):
        assert _step("frontend-lint", name)["if"] == RESULT_IF


def test_background_commands_write_rc_from_a_subshell():
    run = _bg()["run"]
    # GitHub runs `bash -e`: a bare `cmd; echo $?` would exit before the echo,
    # so the rc must be captured with `|| rc=$?` inside the subshell.
    for cmd in ("npm run type-check", "npm run format:check"):
        assert re.search(rf"\(\s*rc=0;\s*{cmd}\b[^)]*\|\| rc=\$\?;\s*echo \"\$rc\" >[^)]*\)\s*&", run), cmd


def test_result_steps_wait_with_a_hard_timeout_and_exit_with_the_rc():
    for name in ("TypeScript type check", "Prettier formatting check"):
        run = _step("frontend-lint", name)["run"]
        # The loop itself must be bounded: the error text also says "timeout",
        # so a substring check would pass with the limit deleted.
        assert re.search(r'while \[ ! -f [^]]+\] && \[ "\$waited" -lt "\$timeout_s" \]', run)
        assert "exit 1" in run  # rc file never appeared
        assert 'exit "$rc"' in run or "exit $rc" in run


def test_type_check_runs_via_the_npm_script_never_a_hardcoded_tsc():
    run = _bg()["run"]
    assert "npm run type-check" in run
    assert "tsc" not in run


def test_eslint_still_runs_in_the_foreground_after_the_bg_step():
    names = [s.get("name") for s in _steps("frontend-lint")]
    assert names.index("TypeScript linting") > names.index(_bg()["name"])
    assert "npm run lint" in _step("frontend-lint", "TypeScript linting")["run"]


def test_eslint_concurrency_is_gated_on_visibility_not_runner_environment():
    lint = _step("frontend-lint", "TypeScript linting")
    text = yaml.safe_dump(lint)
    assert "--concurrency=2" in text
    assert "runner.environment" not in text
    assert "repository.private" in text or "visibility" in text


def _npm_audit_steps() -> list[dict[str, Any]]:
    """The npm steps of the merged Security Audit job: those gated on frontendLint.

    npm audit used to have a job of its own; it is now one ecosystem section of
    `security-audit`. Reading the section by its filter, not by job name, keeps
    this pin on the npm steps wherever the job is folded.
    """
    steps = [s for s in _steps("security-audit") if "outputs.frontendLint" in str(s.get("if", ""))]
    assert steps, "security-audit has no frontendLint-gated steps"
    return steps


def test_npm_audit_job_reads_the_lockfile_only_with_no_install():
    steps = _npm_audit_steps()
    runs = " ".join(s.get("run", "") for s in steps)
    assert "npm audit --package-lock-only --audit-level=high" in runs
    assert "npm ci" not in runs
    assert "npm install" not in runs
    setup = next(s for s in steps if "setup-node" in s.get("uses", ""))
    # No install means nothing to cache; a cache step would restore ~0 bytes.
    assert "cache" not in setup.get("with", {})


def test_the_whole_security_audit_job_installs_no_frontend_dependencies():
    """FE-4 survives the job merge: no step of the merged job runs `npm ci`."""
    runs = " ".join(s.get("run", "") for s in _steps("security-audit"))
    assert not re.search(r"\bnpm (ci|install)\b", runs)


def test_every_npm_ci_skips_the_registry_audit_and_fund_calls():
    # Any `npm ci` on a non-comment line of any workflow, wherever it sits on
    # the line (`cd frontend && npm ci` included).
    found = 0
    for wf in sorted((REPO_ROOT / ".github/workflows").glob("*.yml")):
        for line in wf.read_text().splitlines():
            if line.lstrip().startswith("#") or not re.search(r"\bnpm ci\b", line):
                continue
            found += 1
            assert "--no-audit" in line, f"{wf.name}: {line.strip()}"
            assert "--no-fund" in line, f"{wf.name}: {line.strip()}"
    assert found, "no npm ci found in any workflow"
