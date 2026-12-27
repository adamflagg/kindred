"""The dev seeder's required flags. A session id is a value of the caller's own database, like the
container code: the public script carries no default for either."""

import pytest

from scripts.dev import seed_container_consent_demo as demo


def test_a_seed_run_names_the_missing_session_flag(tmp_path, capsys):
    db = tmp_path / "data.db"
    with pytest.raises(SystemExit) as exit_info:
        demo.main(["--db", str(db), "--unit-code", "ALPHA"])
    assert exit_info.value.code == 2
    assert "--session-cm-id is required" in capsys.readouterr().err
    assert not db.exists(), "refused before any database is opened"
