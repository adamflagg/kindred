"""A PocketBase of the test's own: a new, empty database with every migration applied.

It is started here on a free port in a temporary folder, with none of the caller's environment, and stopped at the
end. It never reads POCKETBASE_URL, so these tests cannot reach a dev or production database. They need the binary
(`cd pocketbase && go build -o pocketbase .`) and skip without it, and under SKIP_POCKETBASE_TESTS=true.

CI's tests-pocketbase job builds the binary and sets SKIP_POCKETBASE_TESTS=false. With that said, a missing binary is a
failure: a run asked for these tests must not pass by skipping all of them.
"""

import os
import shutil
import sqlite3
import subprocess
import time
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass
from pathlib import Path
from socket import socket

import httpx
import pytest

from pocketbase import PocketBase
from tests._env import is_truthy_env

_POCKETBASE = Path(__file__).parents[3] / "pocketbase"
_BINARY = _POCKETBASE / "pocketbase"
_LOGIN = ("scratch@example.com", "scratch-password")


@dataclass(frozen=True)
class ScratchPocketBase:
    pb: PocketBase
    database: Path

    def sql(self, statement: str) -> None:
        with closing(sqlite3.connect(self.database, timeout=10)) as connection, connection:
            connection.execute(statement)


def require_binary() -> None:
    if _BINARY.exists():
        return
    missing = f"no PocketBase binary at {_BINARY}"
    if os.environ.get("SKIP_POCKETBASE_TESTS"):
        pytest.fail(missing)
    pytest.skip(missing)


@contextmanager
def running_pocketbase(home: Path, **settings: str) -> Iterator[ScratchPocketBase]:
    """Start one in this folder, with these environment variables and no others, and stop it at the end."""
    data = home / "pb_data"
    # PocketBase finds its migrations beside the data folder. A copy, so it can never write one into the repo.
    shutil.copytree(_POCKETBASE / "pb_migrations", home / "pb_migrations")
    env = {"PATH": os.environ["PATH"], "HOME": str(home), **settings}

    def run(*args: str) -> None:
        subprocess.run([_BINARY, *args, "--dir", data], cwd=home, env=env, check=True, capture_output=True, timeout=120)

    run("migrate", "up")
    run("superuser", "upsert", *_LOGIN)

    with socket() as probe:
        probe.bind(("127.0.0.1", 0))
        address = f"127.0.0.1:{probe.getsockname()[1]}"
    with (home / "serve.log").open("w") as log:
        server = subprocess.Popen(
            [_BINARY, "serve", "--dir", data, "--http", address], cwd=home, env=env, stdout=log, stderr=log
        )
        try:
            _wait_until_healthy(server, f"http://{address}/api/health", home / "serve.log")
            pb = PocketBase(f"http://{address}")
            pb.collection("_superusers").auth_with_password(*_LOGIN)
            try:
                yield ScratchPocketBase(pb, data / "data.db")
            finally:
                pb.http_client.close()
        finally:
            server.terminate()
            server.wait(timeout=30)


@pytest.fixture(scope="session")
def scratch_pocketbase(tmp_path_factory: pytest.TempPathFactory) -> Iterator[ScratchPocketBase]:
    if is_truthy_env("SKIP_POCKETBASE_TESTS"):
        pytest.skip("SKIP_POCKETBASE_TESTS is set")
    require_binary()
    with running_pocketbase(tmp_path_factory.mktemp("pocketbase")) as scratch:
        yield scratch


def _wait_until_healthy(server: subprocess.Popen[bytes], url: str, log: Path) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline and server.poll() is None:
        try:
            if httpx.get(url, timeout=2).status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.1)
    raise RuntimeError(f"the scratch PocketBase did not start:\n{log.read_text()[-2000:]}")
