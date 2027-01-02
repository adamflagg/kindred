"""An impossible request says whom the family named, where it stands and what was written: Pre-Check's window shows them,
because a friend who is not on the board has no record here."""

from types import SimpleNamespace

from api.services.data_fetcher import prepare_direct_solver_input
from bunking.solver.impossibility import validate_impossibility

from .conftest import make_bunk, make_input, make_person


def test_the_report_has_the_requests_own_words(mock_config):
    row = SimpleNamespace(
        id="r1",
        requester_id=1,
        requestee_id=999,
        request_type="bunk_with",
        session_id=100,
        year=2026,
        status="resolved",
        source_field="bunk_request_form",
        requested_person_name="Ravi Almquist",
        original_text="Ravi from baseball",
    )
    [request] = prepare_direct_solver_input([], [], [row], [], [], year=2026).requests
    board = make_input([make_person(1, session=100)], [make_bunk(10, session=100)], [request])

    [item] = validate_impossibility(board, mock_config).flat
    assert item.reason_code == "target_not_in_solver"
    assert (item.requested_name, item.source_field, item.wrote) == (
        "Ravi Almquist",
        "bunk_request_form",
        "Ravi from baseball",
    )
