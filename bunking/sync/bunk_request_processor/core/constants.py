"""System constants for bunk request processing.

These constants define configuration values and mappings that are
used throughout the system."""

# Priority keywords that indicate high importance
# These should match the keywords in ai_config.json priority_overrides.keywords
# plus common variations that parents use
#
# All entries are matched case-insensitively (lowercased before scan).
# Exception: "IMPORTANT" (all-caps) is handled separately in _has_priority_keyword
# as a case-sensitive guard — lowercase "important" is too common a word to trigger.
PRIORITY_KEYWORDS: tuple[str, ...] = (
    # Original keywords
    "must have",
    "very important",
    "top priority",
    "essential",
    "critical",
    "urgent",
    "first choice",
    "most important",
    "must be with",  # Config: must_be_with
    "#1",  # Config: hashtag_one
    # OBR-validated additions (corpus mining: docs/plans/obr-priority-mining.md)
    "highest priority",  # "1) Olivia Chen (highest priority) 2) Liam Garcia…"
    "biggest request",  # "Her biggest request is to not be in the same bunk…"
    "only request",  # "our only request would be that she's with a few other kiddos…"
    "(priority)",  # "(priority)" inline after a name in ranked list
)

# DEFAULT_AGE_SPREAD_MONTHS deleted in Age Spread Phase 2 — use
# bunking.solver.constants.MAX_AGE_SPREAD_MONTHS (the single source of truth).

# Confidence thresholds
# These define base confidence values for match types and status thresholds.
# Status determination:
#   >= auto_accept (0.95): resolved, high confidence (shown with ✓✓ in UI)
#   >= resolved (0.85): resolved, standard confidence (shown with ✓ in UI)
#   < resolved (0.85): pending, needs manual review
CONFIDENCE_THRESHOLDS = {
    # Match type base scores
    "exact_match": 1.0,
    "nickname_match": 0.9,
    "fuzzy_match": 0.8,
    "phonetic_match": 0.7,
    # Boost values (added to base confidence)
    "social_graph_boost": 0.1,
    "same_school_boost": 0.05,
    # Status thresholds
    "auto_accept": 0.95,  # High confidence, no staff review needed
    "resolved": 0.85,  # Standard confidence, staff may spot-check
}
