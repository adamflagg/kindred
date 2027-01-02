"""A request typed in by hand is the family's: what Pre-Check's list of opposed requests says of it, with the solver's
own report behind it."""

from types import SimpleNamespace

import pytest

from api.services.opposed_requests import find_opposed_requests
from bunking.solver.impossibility import validate_impossibility

from .conftest import make_bunk, make_input, make_person, make_request

FORM, FIELD, TYPED = "bunk_request_form", "staff_not_bunk_with", "manual"


@pytest.mark.parametrize(
    ("together", "apart", "code", "unused"),
    [
        pytest.param((1, TYPED), (1, FIELD), "hard_apart", [], id="typed with, staff's field on the same camper"),
        pytest.param((1, FORM), (1, TYPED), "hard_apart", ["with"], id="the form's with, typed not with"),
        pytest.param((2, FORM), (1, TYPED), "hard_apart", [], id="another family's with, typed not with"),
        pytest.param((1, TYPED), (1, FORM), "neither", ["with", "apart"], id="typed with, the form's not with"),
    ],
)
def test_who_wins(mock_config, together, apart, code, unused):
    kinds = {"with": ("bunk_with", together), "apart": ("not_bunk_with", apart)}
    requests = [
        make_request(rid, requester=who, requestee=3 - who, request_type=kind, source_field=source)
        for rid, (kind, (who, source)) in kinds.items()
    ]
    people = [make_person(1), make_person(2)]
    report = validate_impossibility(make_input(people, [make_bunk(10)], requests), mock_config)
    rows = [
        SimpleNamespace(
            id=r.id,
            requester_id=r.requester_person_cm_id,
            requestee_id=r.requested_person_cm_id,
            request_type=r.request_type,
            source_field=r.source_field,
            status="resolved",
            original_text="",
            created="2026-04-21 18:00:00.000Z",
        )
        for r in requests
    ]
    [pair] = find_opposed_requests(rows, people, report, answers={}).pairs
    assert (pair.code, pair.to_settle, [s.request_id for s in pair.sides if s.unused]) == (code, True, unused)
