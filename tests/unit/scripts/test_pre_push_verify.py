"""Which checks `scripts/pre-push-verify.sh` runs for a given change.

Runs the real script in a throwaway repo with every tool it calls stubbed, so what
is asserted is the command it would have run, not a line of its source.
"""

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
SCRIPT = REPO_ROOT / "scripts/pre-push-verify.sh"
LEFTHOOK_CONFIG = REPO_ROOT / ".lefthook.yml"
PIN_TEST = "tests/setup/test_fixture_migration_pin.py"


def _commands_for(tmp_path: Path, changed: str) -> list[str]:
    """Every stubbed command the script runs when `changed` is the only new file."""
    # Without this a git hook's GIT_DIR would point every call at the real repo.
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    repo = tmp_path / "repo"
    (repo / "scripts").mkdir(parents=True)
    (repo / "pocketbase").mkdir()
    shutil.copy(SCRIPT, repo / "scripts/pre-push-verify.sh")

    log = tmp_path / "commands"
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for tool in ("uv", "go", "npm", "npx", "golangci-lint", "shellcheck"):
        stub = bin_dir / tool
        stub.write_text(f'#!/bin/sh\necho "{tool} $*" >> "{log}"\n')
        stub.chmod(0o755)

    def git(*args: str) -> None:
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"]
        subprocess.run(["git", *identity, *args], cwd=repo, env=env, check=True, capture_output=True)

    git("init", "-q", "-b", "main")
    git("add", "scripts")
    git("commit", "-qm", "seed")
    (repo / changed).parent.mkdir(parents=True, exist_ok=True)
    (repo / changed).write_text('/// <reference path="../pb_data/types.d.ts" />\n')
    git("add", changed)
    git("commit", "-qm", "change")

    subprocess.run(
        ["bash", "scripts/pre-push-verify.sh"],
        cwd=repo,
        env=env | {"PATH": f"{bin_dir}:{env['PATH']}"},
        capture_output=True,
        text=True,
    )
    return log.read_text().splitlines()


@pytest.fixture
def prepush_pytest() -> str:
    config = yaml.safe_load(LEFTHOOK_CONFIG.read_text())
    return str(config["pre-push"]["commands"]["pytest"]["run"])


def test_the_unit_tests_run_in_parallel_the_way_the_push_hook_runs_them(tmp_path: Path, prepush_pytest: str) -> None:
    parallel = "-n auto --dist worksteal"
    assert parallel in prepush_pytest

    unit = [c for c in _commands_for(tmp_path, "bunking/x.py") if "pytest tests/unit/" in c]

    assert len(unit) == 1
    assert parallel in unit[0]


def test_a_migration_only_change_checks_the_cd_fixture_was_refreshed(tmp_path: Path) -> None:
    """Nothing Python changed, so neither the unit tests here nor the push hook would say."""
    commands = _commands_for(tmp_path, "pocketbase/pb_migrations/1500009999_x.js")

    assert (REPO_ROOT / PIN_TEST).is_file()
    assert [c for c in commands if "pytest" in c and PIN_TEST in c], commands


def test_a_python_only_change_does_not_run_the_fixture_check(tmp_path: Path) -> None:
    assert not [c for c in _commands_for(tmp_path, "bunking/x.py") if PIN_TEST in c]
