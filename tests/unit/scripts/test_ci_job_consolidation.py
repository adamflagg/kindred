"""The small CI jobs share runners without sharing verdicts.

Three guard jobs (Secret Scanning, Lodging Name Guard, Private Names Guard)
became one `guards` job, and three Security Audit jobs became one
`security-audit` job. Each paid a runner set-up, a checkout and post steps for
a few seconds of real work. The merge is only lossless if:

- one guard or audit failing never stops the others from running and
  reporting (every step after the first carries `!cancelled()`);
- each verdict leaves the job as its own output, so CI Gate still names WHICH
  guard or ecosystem failed, with the same messages as before;
- CI Gate still fails when the job itself failed and the outputs are empty
  (it died before any step set one), and when a verdict is missing;
- gitleaks still scans before any private file reaches the workspace.

Also pinned here: every job has a timeout (a hung job otherwise holds a runner
for the 360-minute default), and the jobs that read only a handful of files
check out only the directories those files live in.
"""

import re
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
CI_WORKFLOW = REPO_ROOT / ".github/workflows/ci.yml"
SEMANTIC_WORKFLOW = REPO_ROOT / ".github/workflows/semantic-pr.yml"


def _wf(path: Path) -> dict[str, Any]:
    wf = yaml.safe_load(path.read_text())
    assert isinstance(wf, dict)
    return wf


def _jobs() -> dict[str, Any]:
    jobs = _wf(CI_WORKFLOW)["jobs"]
    assert isinstance(jobs, dict)
    return jobs


def _steps(job: str) -> list[dict[str, Any]]:
    steps = _jobs()[job]["steps"]
    assert isinstance(steps, list)
    return steps


def _step_by_id(job: str, step_id: str) -> tuple[int, dict[str, Any]]:
    for i, st in enumerate(_steps(job)):
        if st.get("id") == step_id:
            return i, st
    raise AssertionError(f"{job} has no step with id {step_id!r}")


def _gate_step() -> dict[str, Any]:
    step = _jobs()["summary"]["steps"][0]
    assert isinstance(step, dict)
    return step


def _env_reading(expr_fragment: str) -> str:
    """The CI Gate env var whose value reads `expr_fragment`, DERIVED not named.

    The gate's variable names are its own business; what this file pins is that
    some variable carries each output and that the shell acts on it.
    """
    # Anchored on the right: `outputs.lodging` is a prefix of `outputs.lodging_self_test`.
    pattern = re.compile(re.escape(expr_fragment) + r"(?![\w-])")
    hits = [k for k, v in _gate_step()["env"].items() if pattern.search(str(v))]
    assert len(hits) == 1, f"expected exactly one CI Gate env var reading {expr_fragment!r}, got {hits}"
    return str(hits[0])


def _run_gate(overrides: dict[str, str]) -> subprocess.CompletedProcess[str]:
    """Run the gate's real shell: every job green, every verdict success, then overrides."""
    step = _gate_step()
    env = dict.fromkeys(step["env"], "success")
    env |= {"EVENT_NAME": "pull_request", "PATH": "/usr/bin:/bin"}
    env |= overrides
    return subprocess.run(["bash", "-c", step["run"]], env=env, capture_output=True, text=True)


# =============================== Guards ===============================

GUARD_STEP_IDS = (
    "gitleaks",
    "lodging",
    "lodging_self_test",
    "private_names",
    "private_names_self_test",
    "pr_text_self_test",
)

# Each guard's message, as CI Gate printed it before the merge. Every output
# belonging to that guard must produce its message and no other guard's.
GUARD_MESSAGES = {
    "secret_scan": "Secret scanning failed",
    "lodging": "Lodging name guard failed",
    "private_names": "Private names guard failed",
}
GUARD_OUTPUTS = {
    "secret_scan": ("secret_scan",),
    "lodging": ("lodging", "lodging_self_test"),
    "private_names": (
        "private_names_baseline",
        "private_names",
        "private_names_self_test",
        "pr_text_self_test",
    ),
}


def test_the_three_guard_jobs_are_one_guards_job():
    jobs = _jobs()
    for old in ("secret-scan", "lodging-guard", "private-names-guard"):
        assert old not in jobs, f"{old} still exists beside the merged guards job"
    assert jobs["guards"]["name"] == "Guards"
    # Unconditional, as all three were: a guard scans fixed roots or history,
    # not the diff, so no path filter may skip it.
    assert "if" not in jobs["guards"]
    assert "needs" not in jobs["guards"]


def test_guards_checks_out_full_history_for_gitleaks():
    checkout = _steps("guards")[0]
    assert checkout["uses"].startswith("actions/checkout@")
    assert checkout["with"]["fetch-depth"] == 0
    assert checkout["with"]["persist-credentials"] is False


def test_gitleaks_runs_before_the_private_config_is_cloned():
    """gitleaks must never be the job that has private files in its workspace."""
    steps = _steps("guards")
    clones = [i for i, st in enumerate(steps) if "clone-kindred-local" in str(st.get("uses", ""))]
    assert len(clones) == 1, f"guards must clone kindred-local exactly once, found {len(clones)}"
    gitleaks_at, _ = _step_by_id("guards", "gitleaks")
    install_at = next(i for i, st in enumerate(steps) if st.get("name") == "Install gitleaks")
    assert install_at < gitleaks_at < clones[0]


def test_the_single_clone_brings_both_files_and_nothing_else():
    clone = next(st for st in _steps("guards") if "clone-kindred-local" in str(st.get("uses", "")))
    paths = set(clone["with"]["paths"].split())
    assert paths == {"config/lodging_registry.json", "config/branding.local.json"}


def test_every_step_after_checkout_runs_unless_cancelled():
    """One guard failing must not hide another's verdict.

    That includes the clone: if gitleaks fails and the clone then skips, the
    lodging guard would run on its fallback sample and its registry gate would
    fail for the wrong reason.
    """
    for st in _steps("guards")[1:]:
        assert "!cancelled()" in str(st.get("if", "")), f"step {st.get('name')!r} lacks `if: !cancelled()`"


def test_every_guard_step_has_an_id_and_an_output():
    outputs = _jobs()["guards"]["outputs"]
    for step_id in GUARD_STEP_IDS:
        _step_by_id("guards", step_id)
        assert any(f"steps.{step_id}.outcome" in str(v) for v in outputs.values()), (
            f"no guards output carries steps.{step_id}.outcome"
        )
    for names in GUARD_OUTPUTS.values():
        for name in names:
            assert name in outputs, f"guards has no output {name!r}"


def test_private_names_reads_the_base_baseline_without_shallowing_the_clone():
    """`git fetch --depth=1` on a full clone rewrites it as shallow."""
    _, step = _step_by_id("guards", "private_names_baseline")
    assert "pull_request" in step["if"]
    assert "--depth" not in step["run"]
    assert "origin/$BASE_REF" in step["run"]


def test_the_guide_jobs_stay_out_of_the_guards_job():
    """The guide jobs run the guide repo's own code; it must not share a job with private config."""
    text = yaml.safe_dump(_jobs()["guards"])
    assert "build_guide" not in text
    assert "GUIDE_READ_TOKEN" not in text


def test_ci_gate_needs_the_merged_jobs_not_the_old_ones():
    needs = _jobs()["summary"]["needs"]
    assert "guards" in needs
    assert "security-audit" in needs
    for old in (
        "secret-scan",
        "lodging-guard",
        "private-names-guard",
        "security-audit-python",
        "security-audit-go",
        "security-audit-frontend",
    ):
        assert old not in needs


def test_ci_gate_passes_when_every_guard_passes():
    proc = _run_gate({})
    assert proc.returncode == 0, proc.stdout + proc.stderr


@pytest.mark.parametrize(
    ("guard", "output"),
    [(g, o) for g, outs in GUARD_OUTPUTS.items() for o in outs],
)
def test_ci_gate_names_the_guard_that_failed(guard, output):
    var = _env_reading(f"needs.guards.outputs.{output}")
    job = _env_reading("needs.guards.result")
    proc = _run_gate({var: "failure", job: "failure"})
    out = proc.stdout + proc.stderr
    assert proc.returncode != 0, out
    assert GUARD_MESSAGES[guard] in out, out
    for other, msg in GUARD_MESSAGES.items():
        if other != guard:
            assert msg not in out, f"{output} failing printed {other}'s message: {out}"


def test_ci_gate_fails_when_the_guards_job_died_before_any_verdict():
    """Setup failed, so every output is empty: the job result alone must go red."""
    overrides = {_env_reading("needs.guards.result"): "failure"}
    for names in GUARD_OUTPUTS.values():
        for name in names:
            overrides[_env_reading(f"needs.guards.outputs.{name}")] = ""
    overrides[_env_reading("needs.guards.outputs.private_config")] = ""
    proc = _run_gate(overrides)
    assert proc.returncode != 0, proc.stdout + proc.stderr


@pytest.mark.parametrize("result", ["cancelled", "skipped"])
def test_ci_gate_fails_on_any_guards_result_but_success(result):
    proc = _run_gate({_env_reading("needs.guards.result"): result})
    assert proc.returncode != 0, proc.stdout + proc.stderr


@pytest.mark.parametrize("output", ["secret_scan", "lodging", "private_names"])
def test_ci_gate_fails_closed_on_a_missing_verdict(output):
    """A renamed step id makes its output empty while the job still succeeds."""
    proc = _run_gate({_env_reading(f"needs.guards.outputs.{output}"): ""})
    assert proc.returncode != 0, proc.stdout + proc.stderr


def test_ci_gate_accepts_the_skipped_base_baseline_on_a_push():
    """The base-branch read is PR-only, so on a push to main its outcome is `skipped`."""
    proc = _run_gate(
        {
            _env_reading("needs.guards.outputs.private_names_baseline"): "skipped",
            "EVENT_NAME": "push",
            _env_reading("needs.dependency-review.result"): "skipped",
        }
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


@pytest.mark.parametrize(("guard", "output"), [("lodging", "lodging"), ("secret_scan", "secret_scan")])
def test_ci_gate_reports_a_timed_out_guard_as_a_stopped_job_not_a_leak(guard, output):
    """A job timeout leaves the running step `cancelled`. That is not a leak, so
    the gate must not print the guard's leak message; the job-result check fails it."""
    proc = _run_gate(
        {
            _env_reading(f"needs.guards.outputs.{output}"): "cancelled",
            _env_reading("needs.guards.result"): "failure",
        }
    )
    out = proc.stdout + proc.stderr
    assert proc.returncode != 0, out
    assert GUARD_MESSAGES[guard] not in out, out
    assert "did not succeed" in out, out


@pytest.mark.parametrize("outcome", ["", "skipped"])
def test_ci_gate_fails_closed_on_a_missing_base_baseline_on_a_pr(outcome):
    """On a PR the base-branch read must run: skipped or empty there means the
    ratchet was silently off (an edited `if:` or a renamed step id)."""
    proc = _run_gate({_env_reading("needs.guards.outputs.private_names_baseline"): outcome})
    assert proc.returncode != 0, proc.stdout + proc.stderr


def test_ci_gate_names_a_failed_private_config_clone():
    proc = _run_gate(
        {
            _env_reading("needs.guards.outputs.private_config"): "failure",
            _env_reading("needs.guards.result"): "failure",
        }
    )
    out = proc.stdout + proc.stderr
    assert proc.returncode != 0, out
    assert "kindred-local" in out, out


# =========================== Security Audit ===========================

AUDITS = {
    # output: (filter, step id, CI Gate message)
    "python": ("pythonLint", "pip_audit", "Python security audit (pip-audit) failed"),
    "go": ("goLint", "govulncheck", "Go security audit (govulncheck) failed"),
    "npm": ("frontendLint", "npm_audit", "Frontend security audit (npm audit) failed"),
}


def _filter_of(expr: str) -> set[str]:
    return set(re.findall(r"needs\.detect-changes\.outputs\.(\w+)", expr))


def test_the_three_security_audits_are_one_job():
    jobs = _jobs()
    for old in ("security-audit-python", "security-audit-go", "security-audit-frontend"):
        assert old not in jobs
    job = jobs["security-audit"]
    # kindred#2729: named for what it does, never folded into a *Lint job.
    assert job["name"] == "Security Audit"
    assert _filter_of(job["if"]) == {"pythonLint", "goLint", "frontendLint"}


def test_every_security_audit_step_runs_only_for_its_ecosystem():
    """Each step after checkout is gated on exactly one filter, and on `!cancelled()`."""
    seen: set[str] = set()
    for st in _steps("security-audit")[1:]:
        expr = str(st.get("if", ""))
        assert "!cancelled()" in expr, f"step {st.get('name')!r} lacks `!cancelled()`"
        names = _filter_of(expr)
        assert len(names) == 1, f"step {st.get('name')!r} must read exactly one filter, reads {names}"
        seen |= names
    assert seen == {"pythonLint", "goLint", "frontendLint"}


@pytest.mark.parametrize("output", sorted(AUDITS))
def test_each_audit_has_its_own_output(output):
    flt, step_id, _ = AUDITS[output]
    _, step = _step_by_id("security-audit", step_id)
    assert _filter_of(step["if"]) == {flt}
    outputs = _jobs()["security-audit"]["outputs"]
    assert f"steps.{step_id}.outcome" in outputs[output]


def test_the_audit_commands_are_unchanged():
    """Same tools, same thresholds, same ignore list."""
    runs = {sid: _step_by_id("security-audit", sid)[1]["run"] for _, sid, _ in AUDITS.values()}
    assert "--ignore-vuln" in runs["pip_audit"]
    assert ".pip-audit-ignore" in runs["pip_audit"]
    assert "uv run pip-audit" in runs["pip_audit"]
    assert runs["govulncheck"].strip() == "govulncheck ./..."
    assert "npm audit" in runs["npm_audit"]
    assert "--audit-level=high" in runs["npm_audit"]


def test_pip_audit_ignore_list_can_trigger_the_pip_audit_step():
    """Adding an ignored CVE must be able to re-run the audit that reads the list."""
    filters_step = _jobs()["detect-changes"]["steps"][1]
    filters = yaml.safe_load(filters_step["with"]["filters"])
    _, step = _step_by_id("security-audit", "pip_audit")
    (flt,) = _filter_of(step["if"])
    assert ".pip-audit-ignore" in filters[flt]


def test_ci_gate_passes_when_the_security_audit_is_skipped():
    """No ecosystem changed: the job skips and every output is empty."""
    overrides = {_env_reading("needs.security-audit.result"): "skipped"}
    for output in AUDITS:
        overrides[_env_reading(f"needs.security-audit.outputs.{output}")] = ""
    proc = _run_gate(overrides)
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_ci_gate_passes_when_only_some_ecosystems_ran():
    overrides = {
        _env_reading("needs.security-audit.outputs.go"): "skipped",
        _env_reading("needs.security-audit.outputs.npm"): "skipped",
    }
    proc = _run_gate(overrides)
    assert proc.returncode == 0, proc.stdout + proc.stderr


@pytest.mark.parametrize("output", sorted(AUDITS))
def test_ci_gate_names_the_ecosystem_whose_audit_failed(output):
    proc = _run_gate(
        {
            _env_reading(f"needs.security-audit.outputs.{output}"): "failure",
            _env_reading("needs.security-audit.result"): "failure",
        }
    )
    out = proc.stdout + proc.stderr
    assert proc.returncode != 0, out
    assert AUDITS[output][2] in out, out
    for other, (_, _, msg) in AUDITS.items():
        if other != output:
            assert msg not in out, out


def test_ci_gate_fails_when_the_security_audit_job_died_before_any_verdict():
    overrides = {_env_reading("needs.security-audit.result"): "failure"}
    for output in AUDITS:
        overrides[_env_reading(f"needs.security-audit.outputs.{output}")] = ""
    proc = _run_gate(overrides)
    assert proc.returncode != 0, proc.stdout + proc.stderr


def test_ci_gate_fails_closed_when_a_run_audit_job_reports_no_verdict():
    proc = _run_gate({_env_reading("needs.security-audit.outputs.go"): ""})
    assert proc.returncode != 0, proc.stdout + proc.stderr


# ============================== Timeouts ==============================


def test_every_ci_job_sets_a_timeout():
    """The default is 360 minutes: on a two-runner self-hosted pool one hang takes half the capacity for 6 h.

    A timeout fails the job, and CI Gate counts a failure as red, so a cap
    can never produce a false green.
    """
    missing = [jid for jid, job in _jobs().items() if "timeout-minutes" not in job]
    assert not missing, f"jobs without timeout-minutes: {missing}"
    for jid, job in _jobs().items():
        t = job["timeout-minutes"]
        assert isinstance(t, int), f"{jid}: timeout-minutes {t!r} must be an int"
        assert t >= 5, f"{jid}: timeout-minutes {t} must be at least 5"


# =========================== Sparse checkouts ===========================

# job -> the cone-mode directories it checks out. Cone mode always adds the
# root's files (commitlint.config.js, package*.json, .nvmrc) and each listed
# directory's parents' files (scripts/__init__.py, which `python -m
# scripts.guide...` imports).
SPARSE_JOBS = {
    (CI_WORKFLOW, "guide-build"): {"scripts/guide"},
    # Docs impact runs inside lint-title (#3481) and reads scripts/guide/.
    (SEMANTIC_WORKFLOW, "lint-title"): {"scripts/ci", "scripts/guide"},
}

_SCRIPT_REF = re.compile(r"\bscripts[/.][\w./-]*\w")


@pytest.mark.parametrize(("workflow", "job"), sorted(SPARSE_JOBS, key=str))
def test_small_jobs_check_out_only_the_directories_they_read(workflow, job):
    steps = _wf(workflow)["jobs"][job]["steps"]
    checkout = steps[0]
    assert checkout["uses"].startswith("actions/checkout@")
    with_ = checkout["with"]
    assert set(with_["sparse-checkout"].split()) == SPARSE_JOBS[(workflow, job)]
    # Cone mode takes directories. Non-cone mode would need every file listed.
    assert with_.get("sparse-checkout-cone-mode", True) is True


@pytest.mark.parametrize(("workflow", "job"), sorted(SPARSE_JOBS, key=str))
def test_every_repo_script_a_sparse_job_runs_is_inside_its_sparse_set(workflow, job):
    """A script added to a step must be added to the sparse list too, or the job reads a missing file."""
    dirs = SPARSE_JOBS[(workflow, job)]
    for st in _wf(workflow)["jobs"][job]["steps"]:
        for ref in _SCRIPT_REF.findall(str(st.get("run", ""))):
            path = ref if "/" in ref else ref.replace(".", "/") + ".py"
            assert any(path == d or path.startswith(d + "/") for d in dirs), (
                f"{job} step {st.get('name')!r} reads {ref}, outside its sparse checkout {sorted(dirs)}"
            )
            assert (REPO_ROOT / path).exists(), f"{job} reads {path}, which does not exist"


@pytest.mark.parametrize(
    ("script", "allowed"),
    [
        ("scripts/guide/build_guide.sh", ()),
        ("scripts/guide/impact_check.py", ()),
        ("scripts/ci/check_title_type.py", ()),
        ("scripts/ci/check-pr-text-private-names.sh", ()),
    ],
)
def test_the_sparse_jobs_scripts_read_no_other_repo_path(script, allowed):
    """Their inputs arrive as arguments, env or the event payload, never as another tracked file."""
    text = (REPO_ROOT / script).read_text()
    code = "\n".join(ln for ln in text.splitlines() if not ln.lstrip().startswith("#"))
    imports = re.findall(r"^(?:from|import)\s+([\w.]+)", code, re.MULTILINE)
    assert not [m for m in imports if m.split(".")[0] in {"scripts", "bunking", "api", "tests"}], imports
    # Shell: no `source`/`.` of another repo file, no path into the tree.
    assert not re.search(r"^\s*(source|\.)\s+\S", code, re.MULTILINE), f"{script} sources another file"
    assert not re.search(r"REPO_ROOT|git rev-parse --show-toplevel|\.\./", code), f"{script} walks the tree"
