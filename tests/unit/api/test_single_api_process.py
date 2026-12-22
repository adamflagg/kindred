"""The shipped API runs as ONE process, whatever the environment says.

The aid locks and season caches live in the process's memory (api/services/aid_season_cache.py), so a second
worker would let two aid edits overlap. uvicorn takes its worker count from WEB_CONCURRENCY when the command
gives none; this parses the image's own ENTRYPOINT with uvicorn's own command line, so the shipped command is
what is tested.
"""

import json
import re
from pathlib import Path

import pytest
from uvicorn.config import Config
from uvicorn.main import main as uvicorn_command

DOCKERFILE = Path(__file__).resolve().parents[3] / "docker" / "Dockerfile.api"


def _entrypoint_uvicorn_args() -> list[str]:
    match = re.search(r"^ENTRYPOINT (\[.*\])\s*$", DOCKERFILE.read_text(), re.MULTILINE)
    assert match, "docker/Dockerfile.api must have an exec-form ENTRYPOINT"
    command: list[str] = json.loads(match.group(1))
    return command[command.index("uvicorn") + 1 :]


def test_a_stray_web_concurrency_cannot_add_workers(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WEB_CONCURRENCY", "4")
    params = uvicorn_command.make_context("uvicorn", _entrypoint_uvicorn_args()).params
    assert Config(params["app"], workers=params["workers"], log_config=None).workers == 1
