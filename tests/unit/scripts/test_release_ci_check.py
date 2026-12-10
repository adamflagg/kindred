"""Release's "Ensure CI passed on HEAD" reads CI Gate past the first page of check runs.

A commit on main carries ~40 check runs (CI, CD, CodeQL, docs, guide), and the
check-runs endpoint returns 30 per page, newest first, unless asked otherwise.
CI Gate is created late in its run but CD's and CodeQL's runs can still push it
off page one, so an unfiltered read can miss a passing CI Gate (and block the
release) or miss a failed one. promote in cd.yml had the same gap and was fixed
in #3482; this pins the same fix here: filter by check_name, ask for 100.

Every test replaces gh, git and sleep with fakes, so nothing touches the network.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any

import yaml

REPO = Path(__file__).resolve().parents[3]
RELEASE_WORKFLOW = REPO / ".github/workflows/release.yml"
STEP_NAME = "Ensure CI passed on HEAD"
HEAD_SHA = "c" * 40


def _step() -> dict[str, Any]:
    wf = yaml.safe_load(RELEASE_WORKFLOW.read_text())
    for job in wf["jobs"].values():
        for step in job.get("steps", []):
            if step.get("name") == STEP_NAME:
                found: dict[str, Any] = step
                return found
    raise AssertionError(f"release.yml has no step {STEP_NAME!r}")


def _fake_bin(
    tmp_path: Path, check_runs: list[dict[str, Any]], then: list[dict[str, Any]] | None = None
) -> tuple[Path, Path]:
    """gh that pages like GitHub (30 unless per_page, filtered only on check_name); git; sleep.

    With `then`, the 3rd and later check-runs reads see `then` instead: CI Gate changing mid-step.
    """
    bindir = tmp_path / "bin"
    bindir.mkdir()
    data = tmp_path / "check-runs.json"
    data.write_text(json.dumps(check_runs))
    later = tmp_path / "check-runs-later.json"
    later.write_text(json.dumps(then if then is not None else check_runs))
    count = tmp_path / "reads"
    log = tmp_path / "gh.log"
    gh = bindir / "gh"
    gh.write_text(
        "#!/usr/bin/env bash\n"
        f'echo "$*" >> "{log}"\n'
        'if [ "$1" = "run" ]; then echo 0; exit 0; fi\n'
        'if [ "$1" = "workflow" ]; then exit 0; fi\n'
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
        f'echo x >> "{count}"\n'
        f'src="{data}"; [ "$(wc -l < "{count}")" -gt 2 ] && src="{later}"\n'
        f'jq --arg n "$name" --argjson p "$per" \'{{check_runs: ([.[] | select($n == "" or .name == $n)][:$p])}}\' "$src" \\\n'
        '  | jq -r "$jqf"\n'
    )
    git = bindir / "git"
    git.write_text(f"#!/usr/bin/env bash\necho {HEAD_SHA}\n")
    sleep = bindir / "sleep"
    sleep.write_text("#!/usr/bin/env bash\nexit 0\n")
    for f in (gh, git, sleep):
        f.chmod(0o755)
    return bindir, log


def _run(
    tmp_path: Path, check_runs: list[dict[str, Any]], then: list[dict[str, Any]] | None = None
) -> tuple[subprocess.CompletedProcess[str], str]:
    bindir, log = _fake_bin(tmp_path, check_runs, then)
    env = {
        "PATH": f"{bindir}:{os.environ['PATH']}",
        "GH_TOKEN": "x",
        "GH_REPO": "example/kindred",
    }
    result = subprocess.run(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", _step()["run"]],
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    return result, log.read_text() if log.exists() else ""


_ids = iter(range(1, 10_000))


def _check(name: str, conclusion: str, status: str = "completed") -> dict[str, Any]:
    # Shaped like a real check run: id and started_at are always present.
    return {
        "id": next(_ids),
        "name": name,
        "status": status,
        "conclusion": conclusion,
        "started_at": "2026-12-10T00:00:00Z",
    }


def _others(n: int) -> list[dict[str, Any]]:
    return [_check(f"Other job {i}", "success") for i in range(n)]


def test_step_has_no_template_expressions_in_its_script() -> None:
    # The repo reaches the script through env, the way cd.yml's promote does.
    assert "${{" not in _step()["run"]
    assert _step()["env"]["GH_REPO"] == "${{ github.repository }}"


def test_a_passing_ci_gate_beyond_page_one_is_found(tmp_path: Path) -> None:
    result, log = _run(tmp_path, _others(35) + [_check("CI Gate", "success")])
    assert result.returncode == 0, result.stdout + result.stderr
    assert "CI Gate already passed" in result.stdout
    # Found on the first read: no CI was dispatched to replace a run it could not see.
    assert "workflow run" not in log


def test_a_failed_ci_gate_beyond_page_one_fails_the_release(tmp_path: Path) -> None:
    result, _ = _run(tmp_path, _others(35) + [_check("CI Gate", "failure")])
    assert result.returncode != 0, result.stdout
    assert "All CI Gate checks failed" in result.stdout


def test_every_check_runs_read_is_filtered_and_paged(tmp_path: Path) -> None:
    _, log = _run(tmp_path, _others(35) + [_check("CI Gate", "failure")])
    reads = [line for line in log.splitlines() if "check-runs" in line]
    assert reads, log
    for line in reads:
        assert "check_name=CI Gate" in line, line
        assert "per_page=100" in line, line
        assert "--method GET" in line, line


def test_a_ci_gate_that_finishes_green_mid_poll_passes(tmp_path: Path) -> None:
    # One read per poll round: success, pending and total all come from the same
    # snapshot. Read separately, success saw "running" and pending saw "done".
    running = _others(5) + [_check("CI Gate", "", status="in_progress")]
    done = _others(5) + [_check("CI Gate", "success")]
    result, _ = _run(tmp_path, running, then=done)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "CI Gate passed" in result.stdout
