"""No test may reach a live server or the public network (tests/_network_guard.py).

Each case runs a throwaway test file in its own pytest with the suite's real conftest, because what matters is how
that run ends: app code often catches a failed connection and carries on, so the refused call alone is not enough.
"""

import subprocess
import sys
from pathlib import Path

import pytest

from tests._network_guard import may_use_the_network

TESTS = Path(__file__).parents[1]


def _run(tmp_path: Path, body: str) -> tuple[int, str]:
    test_file = tmp_path / "test_throwaway.py"
    test_file.write_text(body, encoding="utf-8")
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "-p", "tests.conftest", "-p", "no:cacheprovider", str(test_file)],
        cwd=TESTS.parent,
        capture_output=True,
        text=True,
        timeout=120,
    )
    return result.returncode, result.stdout + result.stderr


def test_a_swallowed_connection_to_a_server_on_this_machine_fails_the_test(tmp_path: Path) -> None:
    code, output = _run(
        tmp_path,
        """
import socket

def test_it():
    try:
        socket.create_connection(("127.0.0.1", 8090), timeout=1)
    except Exception:
        pass
""",
    )

    assert code == 1, output
    assert "tried to reach 127.0.0.1:8090" in output
    assert "test_throwaway.py:6" in output  # the line that made the call


def test_a_swallowed_request_to_a_public_service_fails_the_test(tmp_path: Path) -> None:
    code, output = _run(
        tmp_path,
        """
import asyncio

import httpx

async def ask():
    async with httpx.AsyncClient() as client:
        await client.get("https://service.example.com/search", timeout=1)

def test_it():
    try:
        asyncio.run(ask())
    except Exception:
        pass
""",
    )

    assert code == 1, output
    assert "tried to reach service.example.com:443" in output


def test_a_swallowed_connection_to_an_outside_address_fails_the_test(tmp_path: Path) -> None:
    code, output = _run(
        tmp_path,
        """
import socket

def test_it():
    with socket.socket() as client:
        client.settimeout(1)
        try:
            client.connect_ex(("192.0.2.1", 443))
        except Exception:
            pass
""",
    )

    assert code == 1, output
    assert "tried to reach 192.0.2.1:443" in output


def test_a_server_the_test_started_itself_can_be_reached(tmp_path: Path) -> None:
    code, output = _run(
        tmp_path,
        """
import socket

def test_it():
    with socket.create_server(("127.0.0.1", 0)) as server:
        socket.create_connection(server.getsockname(), timeout=1).close()
""",
    )

    assert code == 0, output


@pytest.mark.parametrize(
    ("path", "allowed"),
    [
        ("integration/sync/test_x.py", True),
        ("integration/pocketbase/test_x.py", True),
        ("e2e/sync/test_x.py", True),
        ("performance/load_test.py", True),
        ("integration/solver/test_x.py", False),
        ("unit/sync/bunk_request_processor/integration/test_x.py", False),
        ("test_x.py", False),
    ],
)
def test_only_the_folders_that_need_a_server_may_use_the_network(path: str, allowed: bool) -> None:
    assert may_use_the_network(TESTS / path) is allowed
