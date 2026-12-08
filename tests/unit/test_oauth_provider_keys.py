"""The OIDC provider config must use PocketBase's field names.

PocketBase reads the user-info endpoint from ``userInfoURL``. It silently ignores
an unknown key, so a misspelled key leaves whatever value the database already
held: a fresh database stays empty (login works), but a copied database keeps
the old server's endpoint and login fails at the user-info step.
"""

from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

REPO_ROOT = Path(__file__).resolve().parents[2]


def _patched_provider() -> dict[str, Any]:
    from scripts.setup import configure_pocketbase_oauth as mod

    response = MagicMock(status_code=200)
    with (
        patch.object(mod, "get_users_collection", return_value={"name": "users"}),
        patch("requests.patch", return_value=response) as mock_patch,
    ):
        ok = mod.configure_oauth2(
            "token",
            {
                "auth_url": "https://auth.example.com/authorize",
                "token_url": "https://auth.example.com/token",
                "userinfo_url": "https://auth.example.com/userinfo",
            },
        )
    assert ok
    provider: dict[str, Any] = mock_patch.call_args.kwargs["json"]["oauth2"]["providers"][0]
    return provider


def test_setup_script_sends_user_info_url_key() -> None:
    provider = _patched_provider()
    assert provider["userInfoURL"] == "https://auth.example.com/userinfo"
    assert "userURL" not in provider


def test_init_entrypoint_sends_user_info_url_key() -> None:
    script = (REPO_ROOT / "docker" / "init-entrypoint.sh").read_text()
    config_lines = [line for line in script.splitlines() if "OAUTH_CONFIG=" in line]
    assert len(config_lines) == 1
    assert '\\"userInfoURL\\":\\"${OIDC_USERINFO_URL}\\"' in config_lines[0]
    assert '\\"userURL\\"' not in config_lines[0]
