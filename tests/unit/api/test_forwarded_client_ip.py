"""The API must see the real client address behind Caddy, and only from Caddy.

Caddy sets ``X-Forwarded-For`` to the one address it resolved. uvicorn applies
that header only when the TCP peer is in ``FORWARDED_ALLOW_IPS``. These tests
read the allow-list the image ships with and run uvicorn's own middleware
against it, so the shipped value is what is tested.
"""

import re
from pathlib import Path
from typing import Any

import pytest
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

ROOT = Path(__file__).resolve().parents[3]
DOCKERFILE = (ROOT / "docker" / "Dockerfile.api").read_text()
START_DEV = (ROOT / "scripts" / "start_dev.sh").read_text()


def _image_allow_list() -> str:
    match = re.search(r"^ENV FORWARDED_ALLOW_IPS=(\S+)\s*$", DOCKERFILE, re.MULTILINE)
    assert match, "docker/Dockerfile.api must set ENV FORWARDED_ALLOW_IPS"
    return match.group(1)


async def _seen_client(peer: str, xff: bytes) -> tuple[str, int] | None:
    seen: dict[str, tuple[str, int] | None] = {}

    async def app(scope, receive, send):
        seen["client"] = scope["client"]

    middleware: Any = ProxyHeadersMiddleware(app, trusted_hosts=_image_allow_list())
    scope: Any = {
        "type": "http",
        "client": (peer, 40000),
        "headers": [(b"x-forwarded-for", xff)],
    }
    await middleware(scope, None, None)
    return seen["client"]


@pytest.mark.asyncio
@pytest.mark.parametrize("peer", ["172.20.0.5", "172.31.255.2", "192.168.16.3", "10.1.2.3", "fd00::5"])
async def test_forwarded_address_applied_from_docker_network_peer(peer):
    assert await _seen_client(peer, b"203.0.113.7") == ("203.0.113.7", 0)


@pytest.mark.asyncio
@pytest.mark.parametrize("peer", ["203.0.113.50", "8.8.8.8", "2001:db8::1"])
async def test_forwarded_address_ignored_from_untrusted_peer(peer):
    assert await _seen_client(peer, b"10.9.9.9") == (peer, 40000)


def test_image_allow_list_is_never_a_wildcard():
    allow = _image_allow_list()
    assert "*" not in allow
    assert "0.0.0.0/0" not in allow


def test_entrypoint_turns_proxy_headers_on_explicitly():
    assert "--proxy-headers" in DOCKERFILE.split("ENTRYPOINT")[1]


def test_dev_uvicorn_trusts_only_loopback():
    line = next(ln for ln in START_DEV.splitlines() if "uvicorn api.main:app" in ln)
    assert "--proxy-headers" in line
    assert "--forwarded-allow-ips 127.0.0.1,::1" in line
