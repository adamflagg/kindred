"""Tests for source field key alignment in solver components.

Verifies that solver files correctly use canonical SourceField values
(e.g., "Share Bunk With") rather than snake_case keys (e.g., "share_bunk_with").

Issue: #546 — solver stat/multiplier lookups use snake_case keys against
canonical source_field values, causing all lookups to silently fail.
"""

from unittest.mock import MagicMock

from bunking.solver.objective_evaluator import ObjectiveEvaluator
from bunking.sync.bunk_request_processor.shared.constants import SourceField


class TestObjectiveEvaluatorCanonicalKeys:
    """objective_evaluator.py must use canonical SourceField values."""

    def test_canonical_source_fields_score_and_key_the_breakdown(self):
        config = MagicMock()
        config.get_int.side_effect = lambda key, default=0: default
        config.get_float.side_effect = lambda key, default=1.0: {
            # Not the built-in 1.75, so a lookup that misses this row is seen.
            "objective.source_multipliers.share_bunk_with": 2.0,
            "objective.source_multipliers.bunking_notes": 1.0,
        }.get(key, default)

        score, details = ObjectiveEvaluator(config=config)._calculate_request_satisfaction(
            {100: 1, 200: 1, 300: 2, 400: 3},
            [
                {
                    "requester_id": 100,
                    "requestee_id": 200,
                    "request_type": "bunk_with",
                    "source_field": SourceField.BUNK_REQUEST_FORM,
                },
                {
                    "requester_id": 300,
                    "requestee_id": 400,
                    "request_type": "bunk_with",
                    "source_field": SourceField.BUNKING_NOTES,
                },
            ],
            {},
        )

        # base weight 40 x multiplier 2.0 x slot-0 multiplier 10
        assert score == 800
        assert details["by_field"] == {
            SourceField.BUNK_REQUEST_FORM: {"total": 1, "satisfied": 1},
            SourceField.BUNKING_NOTES: {"total": 1, "satisfied": 0},
        }


class TestDirectSolverCanonicalKeys:
    """direct_solver.py must map canonical source_field to config keys."""

    def test_multiplier_uses_config_key_not_canonical_value(self):
        """_get_csv_field_multiplier must look up the config key, not the canonical value."""
        from bunking.models_v2 import DirectBunkRequest
        from bunking.solver.direct_solver import DirectBunkingSolver

        config = MagicMock()
        config.get_float.side_effect = lambda key, default=1.0: {
            "objective.source_multipliers.share_bunk_with": 1.75,
        }.get(key, default)
        config.get_int.return_value = 0

        solver = DirectBunkingSolver.__new__(DirectBunkingSolver)
        solver.config = config

        request = DirectBunkRequest(
            id="req1",
            requester_person_cm_id=100,
            requested_person_cm_id=200,
            request_type="bunk_with",
            session_cm_id=1000,
            year=2025,
            source_field=SourceField.BUNK_REQUEST_FORM,
        )

        multiplier = solver._get_csv_field_multiplier(request)
        assert multiplier == 1.75

    def test_multiplier_uses_registry_default_when_config_missing_key(self):
        """#1530: when the config has no row for the key, fall back to the
        canonical per-key default in `_WEIGHT_DEFAULTS` — same as the
        evaluator via `weight_for` (PR #1552). The pre-fix generic
        `default=1.0` diverged from the evaluator for socialize_preference
        (registry default 0.6) and `do_not_share_with` (1.5)."""
        from bunking.models_v2 import DirectBunkRequest
        from bunking.solver.direct_solver import DirectBunkingSolver

        # Config has NO entry for the multiplier — any get_float call returns the default.
        config = MagicMock()
        config.get_float.side_effect = lambda key, default=None: default if default is not None else 1.0
        config.get_int.return_value = 0

        solver = DirectBunkingSolver.__new__(DirectBunkingSolver)
        solver.config = config

        # socialize_preference source paired with age_preference type → registry
        # row exists with weight_key=objective.source_multipliers.socialize_preference,
        # which has _WEIGHT_DEFAULTS = 0.6.
        request = DirectBunkRequest(
            id="req-soc",
            requester_person_cm_id=1000001,
            requested_person_cm_id=None,
            request_type="age_preference",
            session_cm_id=1000001,
            year=2025,
            source_field=SourceField.SOCIALIZE_WITH,
            age_preference_target="younger",
        )

        multiplier = solver._get_csv_field_multiplier(request)
        # Pre-fix: 1.0 (generic default). Post-fix: 0.6 (registry-aware default).
        assert multiplier == 0.6

    def test_multiplier_off_axis_combo_falls_back_to_neutral(self, caplog):
        """An off-axis (source, type) combo not in the 14-row registry falls back
        to a neutral 1.0 with a warning — matches the evaluator's handling
        (`objective_evaluator.py` wraps `weight_for` in a try/except
        ValueError)."""
        import logging

        from bunking.models_v2 import DirectBunkRequest
        from bunking.solver.direct_solver import DirectBunkingSolver

        # Fail the test if the fallback path ever reads config — `weight_for`
        # raises ValueError via classify() BEFORE touching config for off-axis
        # combos, so a config.get_float call signals a regression to plain
        # lookup.
        config = MagicMock()
        config.get_float.side_effect = AssertionError("off-axis fallback should not rely on config.get_float lookup")
        config.get_int.return_value = 0

        solver = DirectBunkingSolver.__new__(DirectBunkingSolver)
        solver.config = config

        # socialize_with × bunk_with is genuinely off-axis: SOCIALIZE_WITH only
        # registers with age_preference, so classify() raises ValueError before
        # weight_for ever reads config.
        request = DirectBunkRequest(
            id="req-off",
            requester_person_cm_id=1000001,
            requested_person_cm_id=1000002,
            request_type="bunk_with",
            session_cm_id=1000001,
            year=2025,
            source_field=SourceField.SOCIALIZE_WITH,
        )

        with caplog.at_level(logging.WARNING, logger="bunking.solver.direct_solver"):
            multiplier = solver._get_csv_field_multiplier(request)

        assert multiplier == 1.0
        assert any(
            "objective_multiplier_fallback" in rec.getMessage() and "req-off" in rec.getMessage()
            for rec in caplog.records
        ), "expected warning emission on off-axis fallback"
