"""Configuration schema registry.

Defines all valid configuration keys with their types and validation rules.
This is the single source of truth for configuration structure.
"""

from .types import ConfigKey, ConfigType

# =============================================================================
# CONFIGURATION SCHEMA REGISTRY
#
# All configuration keys must be defined here. Unknown keys will be rejected.
# Required keys must exist in the database - there are no hardcoded defaults.
# =============================================================================

CONFIG_SCHEMA: dict[str, ConfigKey] = {
    # =========================================================================
    # SPREAD VALIDATION
    # =========================================================================
    # Phase 2 cleanup: spread.max_age_months was collapsed into
    # bunking/solver/constants.py — MAX_AGE_SPREAD_MONTHS (=24). It was only
    # consumed by the sync-time spread filter while a separate phantom
    # constraint.age_spread.months (default=24) drove solver behavior.
    # spread.max_grade was collapsed earlier into MAX_UNIQUE_GRADES_PER_BUNK
    # (Grade Spread Phase 2).
    # =========================================================================
    # SOLVER CONSTRAINTS - Grade Ratio
    # =========================================================================
    # Phase 2 cleanup: constraint.grade_ratio.{max_percentage, penalty} were
    # collapsed into bunking/solver/constants.py — MAX_SINGLE_GRADE_PERCENTAGE
    # (=67) and GRADE_RATIO_PENALTY (=5000). Neither was ever tuned at runtime;
    # the validator's parallel literal 67 now imports the same constant.
    # =========================================================================
    # SOLVER CONSTRAINTS - Grade Adjacency (HARD CONSTRAINT - no config needed)
    # =========================================================================
    # Note: Grade adjacency is enforced as a HARD constraint.
    # Non-adjacent grades (e.g., 4 and 6) are forbidden in the same bunk.
    # No penalty config needed - violations make the solution infeasible.
    # =========================================================================
    # SOLVER CONSTRAINTS - Age Spread
    # =========================================================================
    # Phase 2 cleanup: constraint.age_spread.{penalty, preferred_months} were
    # collapsed into bunking/solver/constants.py — MAX_AGE_SPREAD_MONTHS (hard
    # cap, =24) and PREFERRED_AGE_SPREAD_MONTHS (soft target, =18). The soft
    # penalty path is gone; the constant takes the hardcoded threshold.
    # constraint.age_spread.preferred_bonus is KEPT as the lone tunable knob.
    "constraint.age_spread.preferred_bonus": ConfigKey(
        key="constraint.age_spread.preferred_bonus",
        config_type=ConfigType.INT,
        required=True,
        description="Bonus weight for cabins whose age spread is within the preferred threshold",
        min_value=0,
        max_value=10000,
    ),
    # =========================================================================
    # SOLVER CONSTRAINTS - Level Progression
    # =========================================================================
    # No setting: a step down costs LEVEL_REGRESSION_PENALTY (=800) in
    # bunking/solver/constants.py, always. constraint.level_progression
    # .{no_regression, no_regression_penalty} left with migration 1500000305.
    # =========================================================================
    # SOLVER CONSTRAINTS - Cabin Capacity
    # =========================================================================
    # Phase 2 cleanup: cabin_capacity.{max, standard, mode, penalty} were all
    # removed in favor of two hardcoded constants in
    # bunking/solver/constants.py — DEFAULT_BUNK_CAPACITY (solver hard cap and
    # grade-ratio reference, =12) and MAX_BUNK_CAPACITY (staff-edit ceiling
    # in the assignments UI, =14). The soft-constraint code path that read
    # mode/penalty was deleted; per-bunk variance was never wired (Bunk
    # model's max_size was a Pydantic-only fiction). If you ever need
    # per-bunk variance, add a real PB column on bunks and wire it up.
    # =========================================================================
    # SOLVER CONSTRAINTS - Cabin Minimum Occupancy
    # =========================================================================
    # Phase 2 cleanup: cabin_minimum_occupancy.{enabled, min, preferred,
    # force_all_used} were removed in favor of two hardcoded constants in
    # bunking/solver/constants.py — MIN_BUNK_OCCUPANCY (hard floor, =8) and
    # PREFERRED_BUNK_OCCUPANCY (soft target, =10). The `enabled` and
    # `force_all_used` toggles were dead (constraint is a staff invariant);
    # `min` and `preferred` were never tuned at runtime. The `penalty` key
    # below is KEPT as the lone tunable knob in this domain.
    "constraint.cabin_minimum_occupancy.penalty": ConfigKey(
        key="constraint.cabin_minimum_occupancy.penalty",
        config_type=ConfigType.INT,
        required=True,
        description="Penalty weight for being below preferred occupancy",
        min_value=0,
    ),
    # =========================================================================
    # SOLVER CONSTRAINTS - Age/Grade Flow
    # =========================================================================
    # Phase 2 cleanup: constraint.age_grade_flow.weight was collapsed into
    # AGE_GRADE_FLOW_WEIGHT (=300) in bunking/solver/constants.py (never tuned).
    # constraint.grade_cohesion.weight was a confirmed orphan — no constraint
    # module, evaluator, validator, or frontend ever read it — and was deleted
    # outright (no constant).
    # Phase 2 cleanup (Grade Spread): constraint.grade_spread.{mode, penalty}
    # were removed in favor of MAX_UNIQUE_GRADES_PER_BUNK (=2) in
    # bunking/solver/constants.py. The soft constraint path was deleted; solver
    # is hard-only. Staff can override on the bunking board (board flags
    # grade_spread_warning post-solve). spread.max_grade was the sync-side
    # filter knob; collapsed into the same constant.
    # =========================================================================
    # OBJECTIVE FUNCTION - Source Multipliers
    # =========================================================================
    "objective.source_multipliers.share_bunk_with": ConfigKey(
        key="objective.source_multipliers.share_bunk_with",
        config_type=ConfigType.FLOAT,
        required=True,
        description="Multiplier for share_bunk_with requests",
        min_value=0.0,
        max_value=10.0,
    ),
    "objective.source_multipliers.do_not_share_with": ConfigKey(
        key="objective.source_multipliers.do_not_share_with",
        config_type=ConfigType.FLOAT,
        required=True,
        description="Multiplier for do_not_share_with requests",
        min_value=0.0,
        max_value=10.0,
    ),
    "objective.source_multipliers.bunking_notes": ConfigKey(
        key="objective.source_multipliers.bunking_notes",
        config_type=ConfigType.FLOAT,
        required=True,
        description="Multiplier for bunking_notes requests",
        min_value=0.0,
        max_value=10.0,
    ),
    "objective.source_multipliers.internal_notes": ConfigKey(
        key="objective.source_multipliers.internal_notes",
        config_type=ConfigType.FLOAT,
        required=True,
        description="Multiplier for internal_notes requests",
        min_value=0.0,
        max_value=10.0,
    ),
    # =========================================================================
    # OBJECTIVE FUNCTION - Mutual-request boost (Stream 4 / #1382)
    # =========================================================================
    "objective.mutual_request_boost": ConfigKey(
        key="objective.mutual_request_boost",
        config_type=ConfigType.FLOAT,
        required=True,
        description=(
            "Multiplier applied to bunk_with requests when both directions exist "
            "(A→B AND B→A both filed as bunk_with). Always on; set to 1.0 to disable "
            "the boost without removing the code path. Stacks multiplicatively with "
            "source_multipliers and diminishing-returns weights."
        ),
        # Hard floor at 1.0 — values below 1.0 would inversely *downweight*
        # reciprocated requests vs. one-way ones, the opposite of the
        # feature's intent. Disable is "set to 1.0", not "set to 0.0".
        min_value=1.0,
        max_value=10.0,
    ),
}


def get_all_required_keys() -> list[str]:
    """
    Get all required configuration keys.

    Returns:
        List of key names that must exist in database
    """
    return [key for key, schema in CONFIG_SCHEMA.items() if schema.required]
