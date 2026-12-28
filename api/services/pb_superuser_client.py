"""A PocketBase client that keeps its superuser session alive across token rotation.

PocketBase signs every superuser token with that superuser's ``tokenKey``, and
regenerates the key whenever the password is re-set -- by a container that
re-sets it on start, a manual rotation, or an admin action. Every token issued
before then dies at once, long before its expiry.

Our PocketBase answers a dead token with **401** (``pocketbase/rbac/dead_token.go``,
kindred#3763). PocketBase by itself does not: it serves the request as a guest's,
so a superuser-only collection answers **403**, and a collection whose list rule
needs any auth answers **200 with no items** -- silently wrong data. This class
covers both, so it does not depend on which PocketBase build it talks to:

* ``send`` -- the one choke point every record/collection service call goes
  through -- re-authenticates and retries **once** when a request made with the
  stored token is answered 401 or 403. A genuine 403 for a superuser should not
  happen, so the retry is cheap.
* ``refresh_or_reauthenticate`` is a probe for the silent case, and renews a
  live token as it goes: auth-refresh answers 401 for a dead one.

Because this client is a superuser, it also refuses any request whose path
would not address what it names (``_send``): a dot segment anywhere, or a
``records/<id>`` whose id is not a PocketBase record id. The SDK quotes a record
id with ``urllib.parse.quote``, which keeps '.', and httpx removes dot segments,
so an id of '..' would turn a record PATCH or DELETE into one on the collection
itself -- a schema change no route grants. Routes type their ids
(``bunking.pb_ids``); this is the backstop for one that does not.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from typing import Any
from urllib.parse import unquote

import httpx
from pocketbase.errors import ClientResponseError

from bunking.logging_config import get_logger
from bunking.pb_ids import is_pb_record_id
from pocketbase import PocketBase

from ..constants.collections import SUPERUSERS

logger = get_logger(__name__)

_AUTH_DENIED = frozenset({401, 403})
_REFRESH_PATH = f"/api/collections/{SUPERUSERS}/auth-refresh"
_DOT_SEGMENTS = frozenset({".", ".."})


class RefusedRecordPathError(ClientResponseError):
    """A request the superuser client would not send, because its path does not address one record.

    Status 404 -- no record has that id -- so a caller that handles a missing
    record by status handles this the same way, and none mistakes it for an
    outage or a denial.
    """


def _refusal(path: str) -> str | None:
    """Why ``path`` must not be sent, or None when it may be."""
    segments = path.split("?", 1)[0].lstrip("/").split("/")
    # Decoded too: a caller that pre-encoded '%2E%2E' must not get it past here.
    if any(unquote(segment) in _DOT_SEGMENTS for segment in segments):
        return "a dot segment"
    # /api/collections/<collection>/records/<id>[/...]
    if len(segments) > 4 and segments[:2] == ["api", "collections"] and segments[3] == "records":
        if not is_pb_record_id(segments[4]):
            return f"record id {segments[4]!r}, which is not a PocketBase record id"
    return None


def _copy_config(req_config: dict[str, Any]) -> dict[str, Any]:
    """Copy a request config so each attempt gets its own headers dict.

    ``Client._send`` writes the stored token straight into the caller's
    ``headers`` dict when one is passed, so reusing it for the retry would
    resend the dead token.
    """
    config = dict(req_config)
    if isinstance(config.get("headers"), dict):
        config["headers"] = dict(config["headers"])
    return config


class SuperuserPocketBase(PocketBase):
    """PocketBase client that re-authenticates as superuser when its token dies.

    ``credentials`` returns ``(email, password)`` and is read at each
    authentication, so the client never holds a stale copy of the settings.
    """

    def __init__(self, base_url: str, credentials: Callable[[], tuple[str, str]], **kwargs: Any) -> None:
        super().__init__(base_url, **kwargs)
        self._credentials = credentials
        # Calls arrive through asyncio.to_thread, so several threads can see the
        # same dead token at once. One re-auths; the rest find a new token waiting.
        self._reauth_lock = threading.Lock()

    def authenticate(self) -> None:
        """Sign in as superuser with the configured credentials."""
        email, password = self._credentials()
        self.collection(SUPERUSERS).auth_with_password(email, password)

    def reauthenticate_if_stale(self, stale_token: str) -> None:
        """Re-authenticate unless another thread already replaced ``stale_token``.

        Public for ``bunking.pocketbase_batch.send_batch``, which posts through the
        SDK's http client rather than ``send`` and so retries on its own.
        """
        with self._reauth_lock:
            if self.auth_store.token != stale_token:
                return
            self.authenticate()

    def _send(self, path: str, req_config: dict[str, Any]) -> httpx.Response:
        """Every request's way onto the wire (``send``, ``send_raw``, each retry): refuse a path that would not
        address what it names before anything is sent."""
        reason = _refusal(path)
        if reason is not None:
            logger.warning(f"Refused a superuser PocketBase request: {path!r} has {reason}")
            raise RefusedRecordPathError(
                f"Refused PocketBase path with {reason}",
                url=path,
                status=404,
                data={"status": 404, "message": "The requested resource wasn't found."},
            )
        return super()._send(path, req_config)

    def send(self, path: str, req_config: dict[str, Any]) -> Any:
        """Send a request; on 401/403 with the stored token, re-auth and retry once."""
        headers = req_config.get("headers") or {}
        stale_token = self.auth_store.token
        # A caller that set its own Authorization (auth-with-password sends an
        # empty one) is not using the superuser session -- never retry it. This
        # is also what keeps the re-auth call below from recursing.
        if not stale_token or "Authorization" in headers:
            return super().send(path, req_config)

        try:
            return super().send(path, _copy_config(req_config))
        except ClientResponseError as original:
            if original.status not in _AUTH_DENIED:
                raise
            logger.warning(
                f"PocketBase answered {original.status} to the superuser client; re-authenticating and retrying once"
            )
            try:
                self.reauthenticate_if_stale(stale_token)
            except Exception as reauth_error:
                raise original from reauth_error
            try:
                return super().send(path, _copy_config(req_config))
            except ClientResponseError as retry_error:
                # Denied again: the token was not the problem, so report what the
                # caller first saw. Anything else (404, 400, ...) is the real
                # answer now the request ran as superuser, and callers that
                # handle e.g. a missing record by status must get it.
                if retry_error.status in _AUTH_DENIED:
                    raise original from retry_error
                raise

    def refresh_or_reauthenticate(self) -> None:
        """Renew the superuser token, or sign in again if it has died.

        Raises if auth-refresh fails for any reason but a denial, or if the
        fallback sign-in fails, so the caller can log it.
        """
        stale_token = self.auth_store.token
        try:
            # Straight to Client.send: the probe must observe the dead token,
            # not be rescued by the retry above.
            data = super().send(_REFRESH_PATH, {"method": "POST"})
            self.collection(SUPERUSERS).auth_response(data)
        except ClientResponseError as e:
            # Only a denial means the token died. An outage (5xx, or status 0 for
            # a transport error) is not fixed by signing in, so the caller logs it.
            if e.status not in _AUTH_DENIED:
                raise
            logger.warning(f"PocketBase superuser token failed auth-refresh ({e.status}); re-authenticating")
            self.reauthenticate_if_stale(stale_token)
