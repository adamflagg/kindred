"""cd.yml's job graph: what gates the :latest retag, and how little each run does.

Pinned here:

- **The CI-Gate check lives inside promote.** It used to be its own job,
  `verify-ci`, started in parallel with the builds and polling for ~6 min on
  every run -- including PR runs and no-build runs, where nothing would ever be
  promoted. Promote was its only consumer. The same script now runs as
  promote's first step after harden-runner, on push only (dispatch and
  schedule skipped it before too), so `:latest` still never moves unless CI
  Gate -- and Documentation Linting, when present -- passed on this commit.
- **Promote's retags run in parallel, and every one is checked.** A bare
  `wait` returns 0 even when a background `imagetools create` failed, which
  would leave `:latest` half-moved behind a green run.
- **Only images that changed go through the build matrix.** Unchanged images
  are retagged `:latest -> :test-<sha>` in ONE job, not one matrix leg each, so
  integration-test still pulls all four.
- **"Changed" is measured from what :latest was built from.** Each image's
  revision label names that commit, so a dry run, a release, a re-run or a
  half-finished promote cannot make a stale image look current.
- **Build Summary is gone.** Every failure it reported already fails the run.
- **The build legs check out shallow** (the version comes from detect-changes,
  and `.git` is dockerignored) and skip the builder teardown on hosted runners,
  whose VMs are discarded anyway.
"""

import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
CD_WORKFLOW = REPO_ROOT / ".github/workflows/cd.yml"
IMAGES = ["kindred-caddy", "kindred-pocketbase", "kindred-api", "kindred-init"]
VERIFY_STEP = "Check CI and docs status for this commit"
RETAG_JOB = "retag-unchanged"


def _cd() -> dict[str, Any]:
    wf = yaml.safe_load(CD_WORKFLOW.read_text())
    assert isinstance(wf, dict)
    return wf


def _job(name: str) -> dict[str, Any]:
    job = _cd()["jobs"][name]
    assert isinstance(job, dict)
    return job


def _needs(job: dict[str, Any]) -> list[str]:
    needs = job.get("needs", [])
    return [needs] if isinstance(needs, str) else list(needs)


def _step(job: str, name: str) -> dict[str, Any]:
    matches = [s for s in _job(job)["steps"] if s.get("name", "").startswith(name)]
    assert len(matches) == 1, f"{job}: expected one step named {name!r}"
    step: dict[str, Any] = matches[0]
    return step


def _uses(job: str, action: str) -> list[dict[str, Any]]:
    return [s for s in _job(job)["steps"] if s.get("uses", "").startswith(action)]


def _fake_docker(tmp_path: Path, fail_on: str) -> tuple[Path, Path]:
    """A `docker` that logs every call and fails any whose args contain `fail_on`."""
    bindir = tmp_path / "bin"
    bindir.mkdir()
    log = tmp_path / "calls.log"
    fake = bindir / "docker"
    fake.write_text(
        f'#!/usr/bin/env bash\necho "$*" >> "{log}"\nsleep 0.2\ncase "$*" in *"{fail_on}"*) exit 1 ;; esac\nexit 0\n'
    )
    fake.chmod(0o755)
    return bindir, log


def _run_step_script(script: str, env: dict[str, str], bindir: Path | None = None) -> subprocess.CompletedProcess[str]:
    """Run a `run:` block the way Actions does: bash -e -o pipefail."""
    full_env = {"PATH": os.environ["PATH"], "REGISTRY": "ghcr.io", "USERNAME": "example", **env}
    if bindir is not None:
        full_env["PATH"] = f"{bindir}:{full_env['PATH']}"
    return subprocess.run(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script],
        env=full_env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


# ------------------------------ CD-1: CI check ------------------------------


def test_verify_ci_job_is_gone_and_nothing_needs_it() -> None:
    jobs = _cd()["jobs"]
    assert "verify-ci" not in jobs
    assert not [name for name, job in jobs.items() if "verify-ci" in _needs(job)]
    assert "needs.verify-ci" not in CD_WORKFLOW.read_text()


def test_promote_checks_ci_first_on_push_only() -> None:
    steps = _job("promote")["steps"]
    assert steps[0]["uses"].startswith("step-security/harden-runner@")
    check = steps[1]
    assert check["name"] == VERIFY_STEP
    # dispatch and schedule skipped the old verify-ci job; PR runs never reach promote.
    assert check["if"] == "github.event_name == 'push'"
    assert 'get_check_summary "CI Gate"' in check["run"]
    assert 'get_check_summary "Documentation Linting"' in check["run"]
    # A failed poll must fail the job before any tag moves.
    assert "continue-on-error" not in check
    retag_at = next(i for i, s in enumerate(steps) if s.get("name") == "Retag staging -> release tags")
    assert retag_at > 1


def test_promote_can_read_check_runs() -> None:
    perms = _job("promote")["permissions"]
    assert perms["checks"] == "read"
    assert perms["packages"] == "write"


# ------------------------------- CD-3: promote ------------------------------


def test_promote_sets_up_no_buildx_builder() -> None:
    """imagetools create needs only registry auth; the builder pull was a flaky egress failure."""
    assert _uses("promote", "docker/setup-buildx-action@") == []


def test_promote_retags_in_parallel_and_checks_every_pid() -> None:
    run = _step("promote", "Retag staging -> release tags")["run"]
    assert re.search(r"imagetools create .*&\s*$", run, re.MULTILINE), "retags are not backgrounded"
    assert 'wait "$' in run
    bare_wait = re.compile(r"(^|[;&|]\s*)wait\s*($|;|&&|\|\|)", re.MULTILINE)
    assert not bare_wait.search(run), "a bare `wait` returns 0 even when a retag failed"


def test_promote_fails_and_names_the_failed_retag(tmp_path: Path) -> None:
    bindir, log = _fake_docker(tmp_path, fail_on="kindred-api:latest")
    script = _step("promote", "Retag staging -> release tags")["run"]
    result = _run_step_script(script, {"SHORT_SHA": "abc1234", "INPUT_TAG": ""}, bindir)
    assert result.returncode != 0
    assert "kindred-api:latest" in result.stdout + result.stderr
    # Every retag was attempted, not just the ones before the failure.
    assert len(log.read_text().splitlines()) == len(IMAGES) * 2


def test_promote_succeeds_when_every_retag_does(tmp_path: Path) -> None:
    bindir, log = _fake_docker(tmp_path, fail_on="no-such-image")
    script = _step("promote", "Retag staging -> release tags")["run"]
    result = _run_step_script(script, {"SHORT_SHA": "abc1234", "INPUT_TAG": "v9.9.9"}, bindir)
    assert result.returncode == 0, result.stdout + result.stderr
    calls = log.read_text().splitlines()
    assert len(calls) == len(IMAGES) * 3
    for image in IMAGES:
        for tag in ("latest", "sha-abc1234", "v9.9.9"):
            assert (
                f"buildx imagetools create -t ghcr.io/example/{image}:{tag} ghcr.io/example/{image}:test-abc1234"
                in calls
            )


# -------------------------------- CD-4: summary -----------------------------


def test_build_summary_job_is_gone() -> None:
    jobs = _cd()["jobs"]
    assert "summary" not in jobs
    assert "Build Summary" not in [j.get("name") for j in jobs.values()]


# ---------------- What each :latest was built from, against HEAD ----------------

COMPARE_STEP = "Compare each :latest with this commit"
# One file per image that only that image is built from.
OWN_FILE = {"caddy": "frontend/a.ts", "api": "api/a.py", "init": "docker/init-entrypoint.sh"}


def _git(repo: Path, *args: str) -> str:
    identity = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"]
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update({"GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null"})
    done = subprocess.run(
        ["git", "-C", str(repo), *identity, *args], capture_output=True, text=True, check=True, env=env
    )
    return done.stdout.strip()


def _commit(repo: Path, **files: str) -> str:
    """Commit `files` (path with "/" and "." intact as the key) and return the new commit."""
    for path, text in files.items():
        (repo / path).parent.mkdir(parents=True, exist_ok=True)
        (repo / path).write_text(text)
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "--allow-empty", "-m", "x")
    return _git(repo, "rev-parse", "HEAD")


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    path = tmp_path / "repo"
    path.mkdir()
    _git(path, "init", "-q", "-b", "main")
    _commit(path, **dict.fromkeys(OWN_FILE.values(), "v1"), **{"docker-compose.yml": "v1", "docs/a.md": "v1"})
    return path


def _compare(tmp_path: Path, repo: Path, built_from: dict[str, str]) -> dict[str, str]:
    """Run the compare step. `built_from` is each :latest's revision label; an image left out cannot be read."""
    bindir = tmp_path / "bin"
    bindir.mkdir(exist_ok=True)
    for image in IMAGES:
        config = tmp_path / f"{image}.json"
        config.unlink(missing_ok=True)
        key = image.removeprefix("kindred-")
        if key in built_from:
            labels = {"org.opencontainers.image.revision": built_from[key]} if built_from[key] else {}
            config.write_text(json.dumps({"config": {"Labels": labels}}))
    docker = bindir / "docker"
    docker.write_text(
        f"""#!/usr/bin/env bash
[ "$1 $2 $3" = "buildx imagetools inspect" ] || exit 2
ref="${{4##*/}}"
[ "${{ref#*:}}" = latest ] || exit 2
cat "{tmp_path}/${{ref%:*}}.json"
"""
    )
    docker.chmod(0o755)
    out = tmp_path / "output"
    out.write_text("")
    script = f'cd "{repo}"\n' + _step("detect-changes", COMPARE_STEP)["run"]
    result = _run_step_script(script, {"GITHUB_OUTPUT": str(out)}, bindir)
    assert result.returncode == 0, result.stdout + result.stderr
    return dict(line.split("=", 1) for line in out.read_text().splitlines() if "=" in line)


def _all(value: str) -> dict[str, str]:
    return dict.fromkeys(("caddy", "pocketbase", "api", "init"), value)


def test_no_image_is_changed_when_only_docs_moved(tmp_path: Path, repo: Path) -> None:
    built = _git(repo, "rev-parse", "HEAD")
    _commit(repo, **{"docs/a.md": "v2"})
    assert _compare(tmp_path, repo, _all(built)) == {**_all("false"), "deployment": "false"}


@pytest.mark.parametrize("image", OWN_FILE)
def test_an_image_is_changed_when_its_own_files_moved(tmp_path: Path, repo: Path, image: str) -> None:
    built = _git(repo, "rev-parse", "HEAD")
    _commit(repo, **{OWN_FILE[image]: "v2"})
    assert _compare(tmp_path, repo, _all(built)) == {**_all("false"), image: "true", "deployment": "false"}


def test_pocketbase_source_changes_both_images_built_from_it(tmp_path: Path, repo: Path) -> None:
    built = _git(repo, "rev-parse", "HEAD")
    _commit(repo, **{"pocketbase/sub/a.go": "v1"})
    got = _compare(tmp_path, repo, _all(built))
    assert got == {**_all("false"), "pocketbase": "true", "init": "true", "deployment": "false"}


@pytest.mark.parametrize(
    ("file", "images"),
    [
        ("config/branding.json", {"caddy", "pocketbase", "api"}),
        ("config/session_lineages.example.json", {"pocketbase", "api"}),
    ],
)
def test_a_config_file_changes_every_image_that_copies_it(
    tmp_path: Path, repo: Path, file: str, images: set[str]
) -> None:
    built = _git(repo, "rev-parse", "HEAD")
    _commit(repo, **{file: "v1"})
    got = _compare(tmp_path, repo, _all(built))
    assert {image for image, changed in got.items() if changed == "true"} == images


def test_each_image_is_compared_with_its_own_commit(tmp_path: Path, repo: Path) -> None:
    """A change that never shipped (a dry run, a cancelled deploy) stays changed however many commits follow."""
    old = _git(repo, "rev-parse", "HEAD")
    new = _commit(repo, **{OWN_FILE["api"]: "v2", OWN_FILE["caddy"]: "v2"})
    _commit(repo, **{"docs/a.md": "v2"})
    got = _compare(tmp_path, repo, {**_all(new), "api": old})
    assert (got["api"], got["caddy"]) == ("true", "false")


def test_a_revert_of_a_shipped_change_is_a_change(tmp_path: Path, repo: Path) -> None:
    shipped = _commit(repo, **{OWN_FILE["api"]: "v2"})
    _commit(repo, **{OWN_FILE["api"]: "v1"})
    assert _compare(tmp_path, repo, _all(shipped))["api"] == "true"


@pytest.mark.parametrize("case", ["unreadable", "no label", "not in history", "not in checkout"])
def test_an_image_of_unknown_origin_is_rebuilt(tmp_path: Path, repo: Path, case: str) -> None:
    built = _git(repo, "rev-parse", "HEAD")
    _git(repo, "checkout", "-q", "-b", "side")
    side = _commit(repo, **{"docs/a.md": "side"})
    _git(repo, "checkout", "-q", "main")
    labels = _all(built)
    if case == "unreadable":
        del labels["api"]
    else:
        labels["api"] = {"no label": "", "not in history": side, "not in checkout": "f" * 40}[case]
    assert _compare(tmp_path, repo, labels) == {**_all("false"), "api": "true", "deployment": "false"}


def test_every_image_is_rebuilt_when_none_can_be_read(tmp_path: Path, repo: Path) -> None:
    got = _compare(tmp_path, repo, {})
    assert got == {**_all("true"), "deployment": "true"}


def test_a_compose_change_runs_the_pipeline_until_an_image_built_after_it_ships(tmp_path: Path, repo: Path) -> None:
    before = _git(repo, "rev-parse", "HEAD")
    after = _commit(repo, **{"docker-compose.yml": "v2"})
    _commit(repo, **{"docs/a.md": "v2"})
    assert _compare(tmp_path, repo, _all(before)) == {**_all("false"), "deployment": "true"}
    assert _compare(tmp_path, repo, {**_all(before), "api": after})["deployment"] == "false"


@pytest.mark.parametrize("newest", ["caddy", "api", "init"])
def test_a_compose_revert_is_a_change_when_the_newest_image_shipped_with_the_other_compose(
    tmp_path: Path, repo: Path, newest: str
) -> None:
    """An image older than the change matches the reverted file, but the newest one never ran against it."""
    before = _git(repo, "rev-parse", "HEAD")
    after = _commit(repo, **{"docker-compose.yml": "v2"})
    _commit(repo, **{"docker-compose.yml": "v1"})
    assert _compare(tmp_path, repo, {**_all(before), newest: after})["deployment"] == "true"


def test_detect_changes_can_read_the_private_images() -> None:
    job = _job("detect-changes")
    assert job["permissions"] == {"contents": "read", "packages": "read"}
    names = [s.get("name") for s in job["steps"]]
    login = _step("detect-changes", "Log in to GitHub Container Registry")
    assert names.index("Log in to GitHub Container Registry") < names.index(COMPARE_STEP)
    # A failed login leaves every label unreadable, which rebuilds everything.
    assert login["continue-on-error"] is True


# --------------------------- CD-5: dynamic matrix ---------------------------


def _decide(env: dict[str, str]) -> dict[str, str]:
    step = _step("detect-changes", "Decide per-image build vs retag")
    out = Path(os.environ.get("TMPDIR", "/tmp")) / f"gh-output-{os.getpid()}-{id(env)}"
    out.write_text("")
    base = {k: v for k, v in step["env"].items() if not str(v).startswith("${{")}
    try:
        result = _run_step_script(step["run"], {**base, **env, "GITHUB_OUTPUT": str(out)})
        assert result.returncode == 0, result.stdout + result.stderr
        return dict(line.split("=", 1) for line in out.read_text().splitlines() if "=" in line)
    finally:
        out.unlink()


def _changes(**changed: str) -> dict[str, str]:
    env = {f"CHANGES_{k}": "false" for k in ("CADDY", "POCKETBASE", "API", "INIT", "DEPLOYMENT")}
    env["EVENT_NAME"] = "push"
    env.update(changed)
    return env


def test_one_changed_image_builds_alone_and_the_rest_retag() -> None:
    out = _decide(_changes(CHANGES_CADDY="true"))
    assert out["should_build"] == "true"
    assert [m["image"] for m in json.loads(out["build_matrix"])] == ["kindred-caddy"]
    assert out["retag_list"].split() == ["kindred-pocketbase", "kindred-api", "kindred-init"]
    # integration-test's label check still reads the per-image flags.
    assert out["build_caddy"] == "true"
    assert out["build_api"] == "false"


def test_deployment_only_change_retags_all_four() -> None:
    out = _decide(_changes(CHANGES_DEPLOYMENT="true"))
    assert out["should_build"] == "true"
    assert json.loads(out["build_matrix"]) == []
    assert out["retag_list"].split() == IMAGES


def test_scheduled_run_rebuilds_everything() -> None:
    out = _decide(_changes(EVENT_NAME="schedule"))
    assert [m["image"] for m in json.loads(out["build_matrix"])] == IMAGES
    assert out["retag_list"] == ""


def test_no_relevant_change_runs_nothing() -> None:
    out = _decide(_changes())
    assert out["should_build"] == "false"
    assert json.loads(out["build_matrix"]) == []


def test_private_paths_allowlists_are_unchanged() -> None:
    """kindred#2575's per-image allowlists, now in the matrix JSON: same values, newline-joined for the action."""
    matrix = {m["image"]: m for m in json.loads(_decide(_changes(EVENT_NAME="schedule"))["build_matrix"])}
    assert matrix["kindred-caddy"]["private_paths"] == "config/branding.local.json\nlocal/assets"
    assert matrix["kindred-pocketbase"]["private_paths"] == "config/branding.local.json\nconfig/session_lineages.json"
    assert matrix["kindred-api"]["private_paths"] == (
        "config/branding.local.json\nconfig/staff_list.json\nconfig/nicknames_override.json"
    )
    assert matrix["kindred-init"]["private_paths"] == ""
    for image, entry in matrix.items():
        assert entry["dockerfile"] == f"docker/Dockerfile.{image.removeprefix('kindred-')}"


def test_build_matrix_comes_from_detect_changes_and_is_guarded_when_empty() -> None:
    job = _job("build-and-scan")
    # A matrix must be a mapping: a bare JSON array fails strategy evaluation
    # and GitHub silently drops the job (seen on a dry-run dispatch of this PR).
    assert job["strategy"]["matrix"] == {"include": "${{ fromJSON(needs.detect-changes.outputs.build_matrix) }}"}
    assert "needs.detect-changes.outputs.build_matrix != '[]'" in job["if"]
    assert {"build_matrix", "retag_list"} <= set(_job("detect-changes")["outputs"])
    # The retag fast path moved to its own job.
    commands = [ln for s in job["steps"] for ln in s.get("run", "").splitlines() if not ln.strip().startswith("#")]
    assert not [ln for ln in commands if "imagetools create" in ln]


def test_one_job_retags_every_unchanged_image(tmp_path: Path) -> None:
    job = _job(RETAG_JOB)
    assert _needs(job) == ["detect-changes"]
    assert "needs.detect-changes.outputs.retag_list != ''" in job["if"]
    assert job["permissions"]["packages"] == "write"
    assert _uses(RETAG_JOB, "docker/setup-buildx-action@") == []
    bindir, log = _fake_docker(tmp_path, fail_on="no-such-image")
    step = next(s for s in job["steps"] if "imagetools create" in s.get("run", ""))
    result = _run_step_script(
        step["run"], {"SHORT_SHA": "abc1234", "RETAG_LIST": "kindred-pocketbase kindred-init"}, bindir
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert log.read_text().splitlines() == [
        f"buildx imagetools create -t ghcr.io/example/{i}:test-abc1234 ghcr.io/example/{i}:latest"
        for i in ("kindred-pocketbase", "kindred-init")
    ]


def test_retag_job_fails_and_names_a_missing_latest(tmp_path: Path) -> None:
    bindir, _ = _fake_docker(tmp_path, fail_on="kindred-init:latest")
    step = next(s for s in _job(RETAG_JOB)["steps"] if "imagetools create" in s.get("run", ""))
    result = _run_step_script(
        step["run"], {"SHORT_SHA": "abc1234", "RETAG_LIST": "kindred-pocketbase kindred-init"}, bindir
    )
    assert result.returncode != 0
    assert "kindred-init" in result.stdout + result.stderr


@pytest.mark.parametrize("downstream", ["integration-test", "promote"])
def test_downstream_jobs_wait_for_both_paths_and_accept_skip_only_when_empty(downstream: str) -> None:
    job = _job(downstream)
    assert {"build-and-scan", RETAG_JOB} <= set(_needs(job))
    cond = " ".join(job["if"].split())
    assert (
        "(needs.build-and-scan.result == 'success' || (needs.build-and-scan.result == 'skipped' && "
        "needs.detect-changes.outputs.build_matrix == '[]'))"
    ) in cond
    assert (
        f"(needs.{RETAG_JOB}.result == 'success' || (needs.{RETAG_JOB}.result == 'skipped' && "
        "needs.detect-changes.outputs.retag_list == ''))"
    ) in cond


# ------------------------- CD-7 and CD-chk: build legs ----------------------


def test_build_checkout_is_shallow() -> None:
    """The version comes from detect-changes and .git is dockerignored: no history needed."""
    checkout = _step("build-and-scan", "Checkout code")
    assert "fetch-depth" not in checkout.get("with", {})


def test_buildx_teardown_skipped_only_on_hosted_runners() -> None:
    (buildx,) = _uses("build-and-scan", "docker/setup-buildx-action@")
    assert buildx["with"]["cleanup"] == "${{ runner.environment != 'github-hosted' }}"


# ------------------- CD-1: the CI check reads past page one ------------------


def _fake_gh(tmp_path: Path, check_runs: list[dict[str, str]]) -> Path:
    """A `gh api` that pages like GitHub's check-runs endpoint.

    Newest first, 30 per page unless `per_page` is passed, and filtered
    server-side only when `check_name` is passed. A commit on main carries ~40
    check runs (CI, CD, CodeQL, docs, guide), so an unfiltered first page does
    not reach the oldest ones -- Documentation Linting is created first and sits
    last.
    """
    bindir = tmp_path / "ghbin"
    bindir.mkdir()
    data = tmp_path / "check-runs.json"
    data.write_text(json.dumps(check_runs))
    fake = bindir / "gh"
    fake.write_text(
        "#!/usr/bin/env bash\n"
        'jqf=""; name=""; per=30\n'
        "while [ $# -gt 0 ]; do\n"
        '  case "$1" in\n'
        '    --jq|-q) jqf="$2"; shift 2 ;;\n'
        "    -f|-F|--field|--raw-field)\n"
        '      case "$2" in check_name=*) name="${2#check_name=}" ;; per_page=*) per="${2#per_page=}" ;; esac\n'
        "      shift 2 ;;\n"
        "    *) shift ;;\n"
        "  esac\n"
        "done\n"
        f'jq --arg n "$name" --argjson p "$per" \'{{check_runs: ([.[] | select($n == "" or .name == $n)][:$p])}}\' "{data}" \\\n'
        '  | jq "$jqf"\n'
    )
    fake.chmod(0o755)
    return bindir


def _run(name: str, conclusion: str) -> dict[str, str]:
    return {"name": name, "status": "completed", "conclusion": conclusion}


def test_ci_check_sees_a_failed_docs_lint_beyond_the_first_page(tmp_path: Path) -> None:
    runs = [_run("CI Gate", "success")] + [_run(f"Other job {i}", "success") for i in range(35)]
    runs.append(_run("Documentation Linting", "failure"))
    bindir = _fake_gh(tmp_path, runs)
    result = _run_step_script(
        _step("promote", VERIFY_STEP)["run"],
        {"GH_SHA": "a" * 40, "GH_REPO": "example/kindred", "GH_TOKEN": "x"},
        bindir,
    )
    assert result.returncode != 0, result.stdout
    assert "Documentation Linting failed" in result.stdout


def test_ci_check_passes_when_ci_gate_and_docs_passed(tmp_path: Path) -> None:
    runs = [_run(f"Other job {i}", "success") for i in range(35)]
    runs += [_run("CI Gate", "success"), _run("Documentation Linting", "success")]
    bindir = _fake_gh(tmp_path, runs)
    result = _run_step_script(
        _step("promote", VERIFY_STEP)["run"],
        {"GH_SHA": "a" * 40, "GH_REPO": "example/kindred", "GH_TOKEN": "x"},
        bindir,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "CI Gate passed" in result.stdout
    assert "Documentation Linting passed" in result.stdout
