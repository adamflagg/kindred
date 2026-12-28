"""scripts/internal-secret.sh: start_dev.sh gives local dev a stable INTERNAL_API_SECRET with no hand step."""

import re
import subprocess
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "internal-secret.sh"


def _run(root: Path, env_value: str | None) -> subprocess.CompletedProcess[str]:
    preset = f'export INTERNAL_API_SECRET="{env_value}"; ' if env_value is not None else "unset INTERNAL_API_SECRET; "
    return subprocess.run(
        [
            "bash",
            "-c",
            f'{preset} source "{SCRIPT}"; ensure_internal_api_secret "{root}"; printf "%s" "$INTERNAL_API_SECRET"',
        ],
        capture_output=True,
        text=True,
        check=True,
    )


def test_generates_a_64_hex_value_and_appends_it_to_env(tmp_path):
    (tmp_path / ".env").write_text("FOO=bar\n")
    result = _run(tmp_path, None)
    value = result.stdout.splitlines()[-1]
    assert re.fullmatch(r"[0-9a-f]{64}", value)
    assert f"INTERNAL_API_SECRET={value}\n" in (tmp_path / ".env").read_text()
    assert (tmp_path / ".env").read_text().startswith("FOO=bar\n")


def test_creates_env_when_missing(tmp_path):
    value = _run(tmp_path, None).stdout.splitlines()[-1]
    assert f"INTERNAL_API_SECRET={value}" in (tmp_path / ".env").read_text()


def test_idempotent_when_already_set(tmp_path):
    (tmp_path / ".env").write_text("INTERNAL_API_SECRET=" + "a" * 64 + "\n")
    result = _run(tmp_path, "a" * 64)
    assert result.stdout.splitlines()[-1] == "a" * 64
    assert (tmp_path / ".env").read_text().count("INTERNAL_API_SECRET=") == 1


def test_second_run_reuses_the_generated_value(tmp_path):
    first = _run(tmp_path, None).stdout.splitlines()[-1]
    # A fresh shell reads .env the way load_env does, so the value is then already in the environment.
    second = _run(tmp_path, first).stdout.splitlines()[-1]
    assert first == second
    assert (tmp_path / ".env").read_text().count("INTERNAL_API_SECRET=") == 1


def test_vault_supplied_value_is_not_written_to_env(tmp_path):
    (tmp_path / ".env").write_text("FOO=bar\n")
    _run(tmp_path, "b" * 64)
    assert "INTERNAL_API_SECRET" not in (tmp_path / ".env").read_text()


def test_blank_line_from_env_example_is_filled_in_place(tmp_path):
    (tmp_path / ".env").write_text("FOO=bar\nINTERNAL_API_SECRET=\nBAZ=1\n")
    value = _run(tmp_path, None).stdout.splitlines()[-1]
    lines = (tmp_path / ".env").read_text().splitlines()
    assert lines == ["FOO=bar", f"INTERNAL_API_SECRET={value}", "BAZ=1"]


def _run_admin(root: Path, env_value: str | None) -> tuple[str, str]:
    """The password ensure_admin_password leaves in the environment, and everything it printed."""
    preset = f'export POCKETBASE_ADMIN_PASSWORD="{env_value}"; ' if env_value else "unset POCKETBASE_ADMIN_PASSWORD; "
    kept = root / "kept"
    result = subprocess.run(
        [
            "bash",
            "-c",
            f'umask 022; {preset} source "{SCRIPT}"; ensure_admin_password "{root}"; '
            f'printenv POCKETBASE_ADMIN_PASSWORD > "{kept}"',
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return kept.read_text().strip(), result.stdout + result.stderr


def test_a_generated_admin_password_is_saved_in_env_and_never_printed(tmp_path):
    (tmp_path / ".env").write_text("FOO=bar\nPOCKETBASE_ADMIN_PASSWORD=\n")
    password, printed = _run_admin(tmp_path, None)
    assert re.fullmatch(r"[0-9a-f]{32}", password)
    assert (tmp_path / ".env").read_text() == f"FOO=bar\nPOCKETBASE_ADMIN_PASSWORD={password}\n"
    assert ".env" in printed
    assert [password[i : i + 4] for i in range(29) if password[i : i + 4] in printed] == []


def test_a_new_env_file_is_readable_only_by_its_owner(tmp_path):
    _run_admin(tmp_path, None)
    assert (tmp_path / ".env").stat().st_mode & 0o777 == 0o600


def test_an_env_file_that_exists_keeps_its_permissions(tmp_path):
    env_file = tmp_path / ".env"
    env_file.write_text("FOO=bar\n")
    env_file.chmod(0o640)
    _run_admin(tmp_path, None)
    assert env_file.stat().st_mode & 0o777 == 0o640


def test_an_admin_password_already_set_is_left_alone(tmp_path):
    (tmp_path / ".env").write_text("FOO=bar\n")
    assert _run_admin(tmp_path, "from-the-vault") == ("from-the-vault", "")
    assert (tmp_path / ".env").read_text() == "FOO=bar\n"


def test_start_dev_prints_no_password():
    script = (SCRIPT.parent / "start_dev.sh").read_text().splitlines()
    assert [ln for ln in script if re.search(r"\becho\b.*\$\{?POCKETBASE_ADMIN_PASSWORD", ln)] == []
