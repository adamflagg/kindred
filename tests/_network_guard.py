"""Keeps tests away from live servers and the public network.

A unit test that reaches the dev PocketBase passes or fails on whatever is in that database, and one that calls a
public service does it on every run, CI included. App code often catches a failed connection and carries on, so
refusing the call is not enough: each refused call is also kept, and tests/conftest.py fails the test that made it.

A server the test process started itself can be reached. Programs a test starts are not covered.
"""

import ipaddress
import socket
import sysconfig
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import Any

_TESTS = Path(__file__).parent
_NEED_A_SERVER = ("integration/pocketbase", "integration/sync", "e2e", "performance")
_LIBRARIES = (sysconfig.get_path("stdlib"), sysconfig.get_path("purelib"), "<", __file__)


class NetworkRefusedError(RuntimeError):
    """A test tried to leave its own process. Not an OSError, which clients take for a server that is down."""


refused: list[str] = []
_open = False
_own_ports: set[int] = set()


def may_use_the_network(path: Path) -> bool:
    return any(path.is_relative_to(_TESTS / folder) for folder in _NEED_A_SERVER)


def open_for(path: Path) -> None:
    global _open
    _open = may_use_the_network(path)


def close() -> list[str]:
    """Refuse again, and hand back what was refused since the last call."""
    global _open
    _open = False
    calls = refused.copy()
    refused.clear()
    return calls


def _refuse(host: object, port: object) -> None:
    callers = [frame for frame in traceback.extract_stack() if not frame.filename.startswith(_LIBRARIES)]
    where = f" from {callers[-1].filename}:{callers[-1].lineno}" if callers else ""
    refused.append(f"{host}:{port}{where}")
    raise NetworkRefusedError(f"a test tried to reach {host}:{port}; see tests/_network_guard.py")


def _is_address(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return False
    return True


def _is_this_machine(host: str) -> bool:
    return host == "localhost" or (_is_address(host) and ipaddress.ip_address(host).is_loopback)


def _guard_connect(real: Callable[..., Any]) -> Callable[..., Any]:
    def connect(self: socket.socket, address: Any) -> Any:
        if not _open and self.family in (socket.AF_INET, socket.AF_INET6):
            host, port = address[:2]
            if not (_is_this_machine(host) and port in _own_ports):
                _refuse(host, port)
        return real(self, address)

    return connect


def _guard_lookup(real: Callable[..., Any]) -> Callable[..., Any]:
    """Refuse the name lookup too: it is a call to the outside, and without DNS there is no connection to catch."""

    def getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> Any:
        name = host.decode() if isinstance(host, bytes) else host
        if not _open and name and name != "localhost" and not _is_address(name):
            _refuse(name, port)
        return real(host, port, *args, **kwargs)

    return getaddrinfo


def _note_own_port(real: Callable[..., Any]) -> Callable[..., Any]:
    def listen(self: socket.socket, *args: Any) -> None:
        real(self, *args)
        if self.family in (socket.AF_INET, socket.AF_INET6):
            _own_ports.add(self.getsockname()[1])

    return listen


def install() -> None:
    patched: Any = socket
    patched.socket.connect = _guard_connect(socket.socket.connect)
    patched.socket.connect_ex = _guard_connect(socket.socket.connect_ex)
    patched.socket.listen = _note_own_port(socket.socket.listen)
    patched.getaddrinfo = _guard_lookup(socket.getaddrinfo)
