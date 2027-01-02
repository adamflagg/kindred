"""PocketBase collection name constants.

Centralizes hardcoded collection name strings used across the API.
Import and use these instead of raw string literals.
"""

# Core data
PERSONS = "persons"
ATTENDEES = "attendees"
CAMP_SESSIONS = "camp_sessions"
BUNKS = "bunks"
BUNK_PLANS = "bunk_plans"
BUNK_ASSIGNMENTS = "bunk_assignments"
BUNK_ASSIGNMENTS_DRAFT = "bunk_assignments_draft"
STAFF = "staff"  # Who works at camp each season; its `person_id` is the CampMinder id
BUNK_REQUESTS = "bunk_requests"
ORIGINAL_BUNK_REQUESTS = "original_bunk_requests"

# "The same session in another season": staff's links, saved by the lineage edit route (no migration holds a row:
# they are private). Read through bunking/session_lineage.py's SessionLineages, never row by row.
SESSION_LINEAGES = "session_lineages"

# Solver
SOLVER_RUNS = "solver_runs"
SAVED_SCENARIOS = "saved_scenarios"
LOCKED_GROUPS = "locked_groups"
LOCKED_GROUP_MEMBERS = "locked_group_members"
LEFT_PAIRS = "left_pairs"  # Pre-Check's "Leave both": two campers, one board, what both sides said

# Metrics & snapshots
ENROLLMENT_SNAPSHOTS = "enrollment_snapshots"
ATTENDEE_STATUS_HISTORY = "attendee_status_history"
CONFIG = "config"
PERMISSION_DESCRIPTIONS = "permission_descriptions"

# Geo
NORMALIZED_MAPPINGS = "normalized_mappings"
GEO_OVERRIDES = "geo_overrides"

# Households
HOUSEHOLD_CUSTOM_VALUES = "household_custom_values"
FIELD_DEFINITIONS = "field_definitions"

# Households & family-camp derived profile data
HOUSEHOLDS = "households"
# Every households column a read may name, in PocketBase's `fields` syntax: all of them but the hidden, Camperships-only
# adults list, which only the household page asks for, for its cards and its label helper (household_labels)
# (FinancialAidRepository.fetch_households(adults=True)). The
# service reads PocketBase as a superuser, which sees hidden fields, so a whole-record read would carry it.
HOUSEHOLD_COLUMNS = (
    "id,cm_id,year,greeting,mailing_title,alternate_mailing_title,billing_mailing_title,household_phone,"
    "billing_address1,billing_address2,billing_city,billing_state,billing_postal_code,billing_country,created,updated,"
    "retired_at"
)
FAMILY_CAMP_ADULTS = "family_camp_adults"
FAMILY_CAMP_REGISTRATIONS = "family_camp_registrations"
FAMILY_CAMP_MEDICAL = "family_camp_medical"

# CampMinder custom-field values
PERSON_CUSTOM_VALUES = "person_custom_values"
CUSTOM_FIELD_DEFS = "custom_field_defs"

# Weekend lodging registry
LODGING_AREAS = "lodging_areas"
LODGING_UNITS = "lodging_units"
LODGING_UNIT_ALIASES = "lodging_unit_aliases"
# Which cabin each typed name means, one line per season and name. The Go sync
# writes it, the pages only read it (kindred#2762). Its lines must never be
# removed: see `LodgingRepository.fetch_name_meanings`.
LODGING_NAME_MEANINGS = "lodging_name_meanings"
LODGING_AVAILABILITY = "lodging_availability"
LODGING_ASSIGNMENTS = "lodging_assignments"
LODGING_ASSIGNMENT_HISTORY = "lodging_assignment_history"

# The draft grain (1500000132). Staff write THIS; the ingest keeps sole
# ownership of the row above, which stays admin-only. Same split summer draws
# between bunk_assignments and bunk_assignments_draft, and the reason scenario
# is a column here and not on the table it mirrors: scenario is a property of
# planning, not of record.
#
# `lodging_merges` and `lodging_merges_draft` no longer exist: 1500000134
# collapsed the `unit` / `merge` / `merge_draft` placement targets into one
# multi-valued `units` relation on this table and deleted both collections.
LODGING_ASSIGNMENTS_DRAFT = "lodging_assignments_draft"

# A container's override of its draw level (1500000139), at a scenario or at
# the weekend. Absent row at either tier means inherit -- see resolve_combined
# in lodging_roster_service.py. `scenario` is OPTIONAL (1500000140): `""` is
# the WEEKEND-LEVEL row, seen on the CampMinder mirror and inherited by every
# scenario, because a merge is a fact about the weekend and not only about a
# plan.
LODGING_SLOT_MERGES = "lodging_slot_merges"

# Write-in OCCUPANCY -- who is in a room that the roster does not otherwise
# know about (1500000161, kindred#2382). Split out of `lodging_availability`,
# which conflated two unrelated questions in one boolean: `family_available`
# true on a staff cabin is a staff<->family ROLE override for the weekend, and
# false is an occupancy. The owner ruled (2026-08-15) that the ROLE is NOT
# scenario-scoped -- it is an operational fact, "we're moving staff to X for
# weekend Y" -- while an occupancy IS, because not every write-in is
# non-rostered staff: some are paper registrations for families arriving with
# no children, and that is a modelling choice belonging to the scenario that
# made it.
#
# So availability keeps only the role half, and occupancy gets a live+draft
# pair beside LODGING_ASSIGNMENTS / LODGING_ASSIGNMENTS_DRAFT -- the same split
# between record and plan, and for the same reason. A nullable `scenario`
# sentinel was explicitly rejected: it is the shape lodging_assignments dropped
# because it "was dead weight that invited a `scenario != \"\"` write rule
# instead of a draft table."
LODGING_WRITE_INS = "lodging_write_ins"
LODGING_WRITE_INS_DRAFT = "lodging_write_ins_draft"

# Push-event ledger for kindred#2477 -- app-owned history, API-only access.
LODGING_WRITE_IN_PUSHES = "lodging_write_in_pushes"

# The single work queue for cabin strings ingest could not resolve. Owned and
# solely written by the ingest layer; the admin UI reads it filtered to
# kind = "unresolved_alias". Deliberately NOT a second surfaces-only collection.
LODGING_INGEST_ISSUES = "lodging_ingest_issues"

# The staff-owned weekend status (1500000142, kindred#2092). CampMinder's
# Sessions API exposes no status or registration-availability concept, so
# NOTHING SYNCS THIS -- it is the one lodging table with no upstream at all.
# Keyed on (session_cm_id, year) rather than a camp_sessions relation, so a
# weekend that drops out of a CampMinder response does not take its own
# cancellation with it. ABSENCE OF A ROW MEANS ACTIVE; the migration seeds
# nothing.
LODGING_SESSION_STATUS = "lodging_session_status"

# Staff-authored friend groups at HOUSEHOLD grain (1500000146, kindred#1913).
# No scenario dimension, unlike summer's locked_groups: a group records what
# households asked for, which is true of the weekend in every plan for it.
LODGING_FRIEND_GROUPS = "lodging_friend_groups"
LODGING_FRIEND_GROUP_MEMBERS = "lodging_friend_group_members"

# Board notes (1500000189): one staff Note per subject per session registration.
# `scenario` is an OPTIONAL relation -- '' is the standard note CampMinder live
# and every scenario show; an id is that scenario's plan-only note.
SUBJECT_NOTES = "subject_notes"

# One row per finished sync job (1500000152). Written solely by the Go
# orchestrator's `recordSyncRun`, which also prunes it to a retention window;
# nothing on this side writes it. Read here for ONE fact -- when a service's
# last successful run ended -- so a payload can carry the age of the data it
# was built from instead of leaving the browser to ask a second endpoint.
# `adminOnly` on every rule, which this API satisfies by authenticating as a
# superuser (`api/dependencies.py`); a user token cannot read it directly.
SYNC_RUNS = "sync_runs"

# Pipeline debug
DEBUG_PIPELINE_RUNS = "debug_pipeline_runs"
DEBUG_PIPELINE_SUMMARY = "debug_pipeline_summary"
DEBUG_PIPELINE_TRACES = "debug_pipeline_traces"

# Auth
SUPERUSERS = "_superusers"
USERS = "users"  # Kindred's staff accounts; the campership receipt reads display names by email (slice 1)

# Admin audit log (migration 1500000206). Superuser-only in PocketBase, written
# only by PocketBase's Go hooks; FastAPI reads it for admins and never writes.
ADMIN_AUDIT_LOG = "admin_audit_log"

# Adult-weekend Jotform pull (kindred#2759, migration 1500000180). Generic:
# every answered question, one row per submission per question. All three are
# `bunking.manage`-only in PocketBase, and every API read of them must re-check it.
JOTFORM_FORMS = "jotform_forms"
JOTFORM_SUBMISSIONS = "jotform_submissions"
JOTFORM_ANSWERS = "jotform_answers"

# Financial aid (campership). Every aid_* table has all five PocketBase rules null;
# FastAPI's superuser client, behind the financial_aid.* permissions, is the only
# reader and writer.
AID_RULES = "aid_rules"

# Campership (financial aid) intake, sub-project 5. The two synced tables are
# sub-project 1's; the aid_* tables are Kindred-owned, and ALL FIVE PocketBase
# rules on each are null (superuser only, spec 14.3) -- FastAPI's superuser
# client reads and writes them behind require_permission(financial_aid.*).
FINANCIAL_AID_APPLICATIONS = "financial_aid_applications"
FINANCIAL_TRANSACTIONS = "financial_transactions"
AID_APPLICATIONS = "aid_applications"
AID_REQUESTS = "aid_requests"
AID_APPLICATION_CORRECTIONS = "aid_application_corrections"
AID_SESSION_CAPACITY = "aid_session_capacity"
AID_PAYER_SHARES = "aid_payer_shares"
AID_REQUEST_ADDITIONS = "aid_request_additions"
# OD-19: Mark Reviewed on a Form intake gap (an enrolled session no request holds), one row per gap; undo deletes it.
AID_INTAKE_GAP_REVIEWS = "aid_intake_gap_reviews"

# Campership ledger (sub-project 4).
AID_SOURCES = "aid_sources"
AID_POSTINGS = "aid_postings"
AID_HOUSEHOLD_LINKS = "aid_household_links"
AID_ATTRIBUTION_OVERRIDES = "aid_attribution_overrides"
AID_FLAG_DISPOSITIONS = "aid_flag_dispositions"
AID_GRANTORS = "aid_grantors"
# What a fund is in a season (who-pays spec §5): one row per fund per season, read with fallback (payer.terms_for).
AID_FUND_TERMS = "aid_fund_terms"
AID_GRANTS = "aid_grants"
AID_DECISIONS = "aid_decisions"
AID_CANCELLATIONS = "aid_cancellations"
AID_HOLD_EVENTS = "aid_hold_events"
# The first day a calculator (check) hold was raised on a request (#3155): Today's Holds line clock.
AID_RAISED_HOLDS = "aid_raised_holds"
AID_GRANT_PLACEMENTS = "aid_grant_placements"
AID_SCENARIO_SNAPSHOTS = "aid_scenario_snapshots"
AID_SCENARIO_OPTIONS = "aid_scenario_options"
AID_SCENARIO_TRAIL = "aid_scenario_trail"
AID_ARRIVAL_CURVES = "aid_arrival_curves"
AID_REPORTED_HISTORY = "aid_reported_history"
AID_REPORTED_RECIPIENTS = "aid_reported_recipients"
AID_REPORT_DEFINITIONS = "aid_report_definitions"

# The adult aid Google Form mirror (adult-aid form design, PR 1). Locked; nothing reads it yet.
AID_GOOGLE_FORMS = "aid_google_forms"
AID_FORM_RESPONSES = "aid_form_responses"
