"""The `/api/validate-bunking` route must carry every field the validator reads.

A field dropped here fails silently: the route once built each `Bunk` without its
`gender` (#1481) and each `Session` with an empty `session_type`, and the figures
that split on them came out wrong with no error.
"""

from types import SimpleNamespace

from api.routers.validation import _build_validator_bunks, _build_validator_sessions


def _rec(**kw):
    """A PocketBase-record-like object (attribute access) for one bunk."""
    base = {
        "id": "x",
        "cm_id": 0,
        "name": "",
        "area": None,
        "division_id": None,
        "is_locked": False,
        "gender": None,
    }
    base.update(kw)
    return SimpleNamespace(**base)


def test_build_validator_bunks_carries_gender():
    """Hydration must copy gender ("M"/"F"/"Mixed"/"") onto the validator Bunk."""
    records = [
        _rec(id="b1", cm_id=3001, name="B-1", gender="M"),
        _rec(id="b2", cm_id=3002, name="G-1", gender="F"),
        _rec(id="b3", cm_id=3003, name="AG-8", gender="Mixed"),
        _rec(id="b4", cm_id=3004, name="Azaleas", gender=""),
    ]
    bunks = _build_validator_bunks(records)
    assert [b.gender for b in bunks] == ["M", "F", "Mixed", ""]


def test_build_validator_bunks_preserves_core_fields():
    """The other fields the validator relies on still round-trip."""
    records = [_rec(id="b1", cm_id=3001, name="B-1", is_locked=True, gender="M")]
    bunks = _build_validator_bunks(records)
    assert bunks[0].campminder_id == "3001"
    assert bunks[0].name == "B-1"
    assert bunks[0].is_locked is True


def test_build_validator_sessions_carries_session_type():
    """Check Bunking tells all-gender campers apart by it. The PocketBase field is `session_type`, not `type`."""
    records = [
        SimpleNamespace(id="s1", cm_id=1000001, name="Session 2", session_type="main", year=2026),
        SimpleNamespace(id="s2", cm_id=1000002, name="AG Session 2", session_type="ag", year=2026),
    ]
    sessions = _build_validator_sessions(records, year=2026)
    assert [(s.campminder_id, s.session_type) for s in sessions] == [("1000001", "main"), ("1000002", "ag")]
