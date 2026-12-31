#!/usr/bin/env bash
# Applies pocketbase/pb_migrations to a throwaway DB and asserts the lodging
# schema.
#
# Exit codes: 0 = all assertions passed. 1 = one or more assertions FAILED.
# 2 = could not run the check at all (missing tool/binary, PocketBase never
# booted). Assertions do NOT short-circuit: note() records a failure and
# execution continues, so a run reports EVERY violation at once rather than
# stopping at the first — that is what makes the FAIL count usable as progress.
#
# Why serve-and-kill, the jsvm symlink trick, and the "0 .js migrations
# applied" smoke check all live in scripts/dev/lib/pb-harness.sh, shared with
# scripts/dev/verify-consolidation.sh and scripts/dev/verify-lodging-seed.sh.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib/pb-harness.sh
source "$HERE/lib/pb-harness.sh"

# Check tools up front so a missing one exits 2 (cannot run) rather than 127
# midway through, which would read as an assertion failure. git is in the
# list and the list runs BEFORE the first git call — checking after invoking
# it would never fire.
pb_harness_require_tools

REPO_ROOT=$(git rev-parse --show-toplevel)
PB_BIN="$REPO_ROOT/pocketbase/pocketbase"
MIG_DIR="$REPO_ROOT/pocketbase/pb_migrations"

# The registry loader (pocketbase/main.go) runs as a serve hook and ABORTS THE
# BOOT with "lodging registry file present but no season is resolvable" when it
# finds ./config/lodging_registry.json and no season. Every dev checkout that
# ran setup-local-config.sh has that symlink, so running this from the repo
# root -- the normal thing -- made the boot fail and the script exit 2 without
# checking a single field. This check is about SHAPE, not rows, so the year
# only has to exist. Same fix, same reason, as verify-lodging-seed.sh, and
# defaulted rather than forced so a caller's own season still wins.
export CAMPMINDER_SEASON_ID="${CAMPMINDER_SEASON_ID:-2026}"

# Rebuild rather than assert existence: a stale binary would let this report
# PASS against a Go model-level guard that no longer exists in the source.
# Incremental, so it is near-free on an unchanged tree. See kindred#1922.
echo ">> building pocketbase binary..."
pb_harness_build_binary "$REPO_ROOT/pocketbase" "$PB_BIN"

SCRATCH=$(mktemp -d)
# shellcheck disable=SC2016  # deliberate: $SCRATCH expands when the trap fires, not here
pb_harness_install_trap 'rm -rf "$SCRATCH"'

DB_DIR="$SCRATCH/data/pb_data"
LOG="$SCRATCH/boot.log"
pb_harness_boot "$PB_BIN" "$DB_DIR" "$MIG_DIR" "$LOG"

DB="$DB_DIR/data.db"
js_migs="$PB_HARNESS_JS_MIGRATION_COUNT"

fail=0
note() { echo "FAIL: $*" >&2; fail=1; }

for c in lodging_areas lodging_units lodging_unit_aliases lodging_name_meanings \
         lodging_availability lodging_assignments lodging_assignment_history; do
  n=$(sqlite3 "$DB" "SELECT COUNT(*) FROM _collections WHERE name = '$c'")
  [[ "$n" -eq 1 ]] || note "collection $c missing"
done

# field_prop <collection> <field> <json-path> — prints the property value, or
# empty string if the collection or field is absent. Callers compare the result.
field_prop() {
  sqlite3 "$DB" "SELECT json_extract(value, '\$.$3') FROM _collections, json_each(_collections.fields) WHERE _collections.name = '$1' AND json_extract(value, '\$.name') = '$2'"
}

# Guard against the options:{} trap — a silently-ignored max shows up as 5000.
for f in name code notes; do
  v=$(field_prop lodging_units "$f" max || true)
  [[ -n "$v" && "$v" != "5000" ]] || note "lodging_units.$f max is '$v' (expected an explicit non-default limit; 5000 means options:{} was ignored)"
done

bt=$(field_prop lodging_units bathroom values || true)
[[ "$bt" == '["none","private","shared"]' ]] || note "lodging_units.bathroom values are $bt (expected [\"none\",\"private\",\"shared\"])"

# 1500000136 renamed allocation_default. After 1500000135 the column is a ROLE,
# not a default: "default" implied an override, and the override became a rare
# per-weekend exception rather than the point.
#
# Both halves are asserted — new name present, old name gone — but be clear
# about what that does NOT establish. This script runs against a FRESH, EMPTY
# database, so a remove-and-add would satisfy both assertions exactly as an
# in-place rename does, while discarding every stored value. Nothing here can
# tell the two apart, and no assertion added to this script could: with no rows,
# there is nothing to preserve.
#
# Value preservation is verified where rows actually exist, and that check
# belongs to the migration's author rather than to this file: apply 1500000136
# to a populated database and re-count by class before and after. Independently,
# verify-lodging-seed.sh loads the private registry into a throwaway DB and
# diffs it against the file field by field, which is what pins the JSON key, the
# Go struct tag and the column name to each other.
ic=$(field_prop lodging_units inventory_class values || true)
[[ "$ic" == '["family_pool","staff_default"]' ]] || note "lodging_units.inventory_class values are $ic"
old_ad=$(field_prop lodging_units allocation_default name || true)
[[ -z "$old_ad" ]] \
  || note "lodging_units still carries allocation_default; 1500000136 renames it to inventory_class"

# Amenity columns added by 1500000131 for the inventory seed. Asserted by TYPE,
# because a bool written where a select belongs is the difference between
# "not assessed" and a confident "no" (see has_ramp below).
for f in has_heat is_weatherized has_plumbing has_space_heater \
         has_pack_play_space has_living_room has_kitchen has_lights; do
  t=$(field_prop lodging_units "$f" type || true)
  [[ "$t" == "bool" ]] || note "lodging_units.$f type is '$t' (expected bool)"
done

# has_ramp is deliberately NOT a bool. The source column is mostly blank, and a
# bool maps every unassessed cabin to "no ramp" — asserting a fact about
# step-free access that nobody checked. Empty select = not assessed, the same
# discipline as `sleeps: null` never rendering 0.
rt=$(field_prop lodging_units has_ramp type || true)
[[ "$rt" == "select" ]] || note "lodging_units.has_ramp type is '$rt' (expected select, so blank can mean 'not assessed')"
rv=$(field_prop lodging_units has_ramp values || true)
[[ "$rv" == '["yes","no","partial"]' ]] || note "lodging_units.has_ramp values are $rv (expected [\"yes\",\"no\",\"partial\"])"
rr=$(field_prop lodging_units has_ramp required || true)
[[ "$rr" != "1" && "$rr" != "true" ]] || note "lodging_units.has_ramp is required (must be optional: blank means not assessed)"

# shareability is deliberately NOT a bool, and deliberately NOT required —
# kindred#2026, migration 1500000145. Same discipline as has_ramp above and for
# a sharper reason: a bool collapses "nobody has classified this cabin" into
# "one family only", and a REQUIRED select makes that third state
# unrepresentable altogether. Unrecorded must never read as permission to
# double-book, and must equally never read as a ruling. Both halves are pinned
# here because a later migration flipping either would ship green otherwise —
# the Go table test only exercises the rule in memory and never sees the schema.
st=$(field_prop lodging_units shareability type || true)
[[ "$st" == "select" ]] || note "lodging_units.shareability type is '$st' (expected select, so blank can mean 'not classified')"
sv=$(field_prop lodging_units shareability values || true)
[[ "$sv" == '["shareable","single_party"]' ]] || note "lodging_units.shareability values are $sv (expected [\"shareable\",\"single_party\"])"
sr=$(field_prop lodging_units shareability required || true)
[[ "$sr" != "1" && "$sr" != "true" ]] || note "lodging_units.shareability is required (must be optional: blank means not classified)"

# max_beds is the sheet's total sleeping spots. It is NOT sleeps, which is a
# staff judgement for the session type and disagrees with it on most units —
# HANDOFF §6, spaces not beds. Both columns exist precisely so neither
# overwrites the other.
mb=$(field_prop lodging_units max_beds type || true)
[[ "$mb" == "number" ]] || note "lodging_units.max_beds type is '$mb' (expected number)"
mbi=$(field_prop lodging_units max_beds onlyInt || true)
[[ "$mbi" == "1" || "$mbi" == "true" ]] || note "lodging_units.max_beds onlyInt is '$mbi' (expected true)"
mbx=$(field_prop lodging_units max_beds max || true)
[[ -z "$mbx" || "$mbx" == "null" ]] || note "lodging_units.max_beds max is '$mbx' (expected null for unbounded)"

# 1500000135 collapsed the three-value `state` enum to one explicit boolean.
# reserved_staff / reserved_other / released_to_family were REASONS, not
# states: the resolved question is binary, and each value only meant anything
# read against the unit's role, so `released_to_family` on a family_pool unit
# was storable and meaningless. The reason survives as display-only `note`.
st=$(field_prop lodging_availability state name || true)
[[ -z "$st" ]] \
  || note "lodging_availability still carries a state field; 1500000135 collapses it to family_available"

fa=$(field_prop lodging_availability family_available type || true)
[[ "$fa" == "bool" ]] || note "lodging_availability.family_available type is '$fa' (expected bool)"

# REQUIRED:FALSE IS LOAD-BEARING, and this is the assertion that pins it.
# PocketBase reads `required: true` on a bool as "must be TRUE", not "must be
# present", so a required family_available would reject every reservation --
# which is most of the writes this column exists for.
far=$(field_prop lodging_availability family_available required || true)
[[ "$far" != "1" && "$far" != "true" ]] \
  || note "lodging_availability.family_available is required -- on a PB bool that means 'must be TRUE', which rejects every reservation"

# The display text the badge reads. Kept as `note` rather than renamed to
# `reason`: identical semantics, one less schema change on an empty table, and
# set_availability already wrote it. The API field IS called `reason`; the
# translation lives in exactly two places (set_availability on write,
# _build_units on read).
nt=$(field_prop lodging_availability note type || true)
[[ "$nt" == "text" ]] || note "lodging_availability.note type is '$nt' (expected text)"

# WHO is in the room (1500000148, kindred#2078). A hold IS a write-in, so the
# row that closes a cabin also names its occupant. Untranslated: the column and
# the API field share one name, unlike note/reason above.
on=$(field_prop lodging_availability occupant_name type || true)
[[ "$on" == "text" ]] || note "lodging_availability.occupant_name type is '$on' (expected text)"

# NOT required, and that is load-bearing twice over: a required text field
# would have refused every pre-1500000148 row before the backfill could fill
# it, and the release branch (a staff cabin opened to families) has no occupant
# to name at all.
onr=$(field_prop lodging_availability occupant_name required || true)
[[ "$onr" != "1" && "$onr" != "true" ]] \
  || note "lodging_availability.occupant_name is required -- the release branch names no occupant"

# Unbounded numbers must be null, not 0 (0 would reject positive values).
mx=$(field_prop lodging_units sleeps max || true)
[[ -z "$mx" || "$mx" == "null" ]] || note "lodging_units.sleeps max is '$mx' (expected null for unbounded)"

# Aliases bind 2+ units, so member_units must be multi-select.
ms=$(field_prop lodging_unit_aliases member_units maxSelect || true)
[[ -n "$ms" && "$ms" != "1" ]] || note "lodging_unit_aliases.member_units maxSelect is '$ms' (expected >1 or null)"

# 1500000134 collapsed unit/merge/merge_draft into this one multi-valued
# relation: a placement can name a SET of rooms instead of joining a merge
# table. maxSelect 20 carries over the merge tables' own member cap (see the
# field definition in pb_migrations/1500000134_lodging_units_relation.js);
# cascadeDelete is false so deleting a unit does not silently shrink a
# placement out from under staff -- guardUnitDelete's doc comment in
# pocketbase/lodging/hooks.go spells out what that would cost; required is
# false because an empty set is a real state -- an orphan on the truth table,
# the "took this party off the board" tombstone on the draft.
for c in lodging_assignments lodging_assignments_draft; do
  ms=$(field_prop "$c" units maxSelect || true)
  [[ "$ms" == "20" ]] || note "$c.units maxSelect is '$ms' (expected 20)"
  casc=$(field_prop "$c" units cascadeDelete || true)
  [[ "$casc" == "0" || "$casc" == "false" ]] \
    || note "$c.units cascadeDelete is '$casc' (expected false)"
  req=$(field_prop "$c" units required || true)
  [[ "$req" == "0" || "$req" == "false" || -z "$req" ]] \
    || note "$c.units required is '$req' (expected false)"
done

# Dual-grain uniqueness: the live-row partial indexes must gate on `> 0`, never
# on `!= ''`. PocketBase numbers are `NUMERIC DEFAULT 0 NOT NULL` and SQLite
# evaluates `0 != ''` as TRUE, so `!= ''` would capture every person-grain row
# (household_cm_id = 0), collide them, and permit only ONE adult assignment per
# session. This assertion exists because that bug was caught in review.
for idx in idx_lodging_assign_hh_live idx_lodging_assign_person_live; do
  sql=$(sqlite3 "$DB" "SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='index' AND name='$idx'" || true)
  if [[ -z "$sql" ]]; then
    note "index $idx missing"
  elif [[ "$sql" == *"!= ''"* ]]; then
    note "index $idx uses \"!= ''\" — must be \"> 0\" (0 != '' is TRUE in SQLite; see plan Task 5)"
  elif [[ "$sql" != *"> 0"* ]]; then
    note "index $idx predicate lacks \"> 0\": $sql"
  fi
done

for c in lodging_ingest_issues lodging_field_mappings; do
  n=$(sqlite3 "$DB" "SELECT COUNT(*) FROM _collections WHERE name = '$c'")
  [[ "$n" -eq 1 ]] || note "collection $c missing"
done

# Pinned exactly, and in order: kind is a SELECT, so this list -- not the Go
# constants in lodging_issues.go -- is what PocketBase validates writes against.
# A constant added on the Go side without the matching migration fails at save
# time in production and nowhere else, because the test fixture models kind as a
# plain text field. unknown_party and write_failed arrived in 1500000125,
# cabin_conflict in 1500000264.
ik=$(field_prop lodging_ingest_issues kind values || true)
want_ik='["unresolved_alias","ambiguous_alias","ambiguous_session","no_session","field_zero_values","unknown_party","write_failed","cabin_conflict"]'
[[ "$ik" == "$want_ik" ]] \
  || note "lodging_ingest_issues.kind values are $ik, want $want_ik"

# The dedup index is what keeps a backfill from writing one issue per row.
# Assert its COLUMNS, not just its name: an index that keeps the name but loses a
# key column (dropping `year` would merge every season's queue into one row)
# passes a name-only check while silently breaking dedup. These six must stay in
# step with Issue.dedupKey() in sync/lodging_issues.go.
idx=$(sqlite3 "$DB" "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_lodging_issues_dedup'")
if [[ "$idx" -ne 1 ]]; then
  note "idx_lodging_issues_dedup missing"
else
  dedup_sql=$(sqlite3 "$DB" "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_lodging_issues_dedup'")
  [[ "$dedup_sql" == *UNIQUE* ]] || note "idx_lodging_issues_dedup is not UNIQUE: $dedup_sql"
  for col in year kind raw_value source_field household_cm_id person_cm_id; do
    [[ "$dedup_sql" == *"\`$col\`"* ]] || note "idx_lodging_issues_dedup missing column $col"
  done
fi

fm=$(sqlite3 "$DB" "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_lodging_field_map_cmid'")
[[ "$fm" -eq 1 ]] || note "idx_lodging_field_map_cmid missing"

# Same options:{} trap as above, on the new collections: a silently-ignored max
# shows up as 5000. raw_value is deliberately 500 (wider than alias_string's 300)
# so a truncated request text still fits.
rv=$(field_prop lodging_ingest_issues raw_value max || true)
[[ "$rv" == "500" ]] || note "lodging_ingest_issues.raw_value max is '$rv' (expected 500)"
fn=$(field_prop lodging_field_mappings field_name max || true)
[[ "$fn" == "200" ]] || note "lodging_field_mappings.field_name max is '$fn' (expected 200)"

# Plan 3 links a resolved alias item back to the alias row staff created from it.
ra=$(field_prop lodging_ingest_issues resolved_alias cascadeDelete || true)
[[ "$ra" == "0" || "$ra" == "false" ]] || note "lodging_ingest_issues.resolved_alias cascadeDelete is '$ra' (expected false)"

# kindred#1879: a camp_session vanishing from one CampMinder response must never
# silently take its lodging rows with it. Orphan deletion is year-scoped
# (sessions.go builds "year = N" and passes it to DeleteOrphans), so the exposure
# is the CURRENT sync year only -- but within that year the loss is total and
# silent. session is required on all three, so cascadeDelete = false makes
# PocketBase refuse the parent delete with a 400 instead of cascading.
for c in lodging_availability lodging_assignments lodging_assignments_draft; do
  casc=$(field_prop "$c" session cascadeDelete || true)
  [[ "$casc" == "0" || "$casc" == "false" ]] \
    || note "$c.session cascadeDelete is '$casc' (expected false; see kindred#1879)"
  req=$(field_prop "$c" session required || true)
  [[ "$req" == "1" || "$req" == "true" ]] \
    || note "$c.session required is '$req' -- cascadeDelete=false only blocks the delete while the relation is required"
done

# Each YEAR gets its own camp_sessions row (unique on cm_id + year), so a program
# returning after a gap comes back with a different PB record id. Cross-year
# questions ("same cabin as last year") can only be joined on the CampMinder id,
# which is why the durable key sits beside the relation rather than replacing it.
#
# The required-ness is asymmetric on purpose and has to be checked, not assumed:
# the three placement tables require the durable key so the assignment sync fails
# loudly rather than writing rows that cannot survive a session being recreated,
# while lodging_assignment_history leaves it optional because an audit row is
# meant to outlive its session. A migration flipping either way would otherwise
# pass this verifier in silence.
for c in lodging_availability lodging_assignments lodging_assignment_history \
         lodging_assignments_draft; do
  [[ "$(field_prop "$c" session_cm_id onlyInt || true)" == "1" ]] \
    || note "$c.session_cm_id missing or not onlyInt (see kindred#1879)"

  # PocketBase renders this as a JSON boolean, so json_extract yields 1/0 -- but
  # a false is sometimes omitted from the serialized field entirely, which comes
  # back empty. Treat empty as false rather than as a mismatch.
  req_cm=$(field_prop "$c" session_cm_id required || true)
  if [[ "$c" == "lodging_assignment_history" ]]; then
    [[ "$req_cm" == "0" || "$req_cm" == "false" || -z "$req_cm" ]] \
      || note "$c.session_cm_id required is '$req_cm'; the audit trail must outlive its session (see kindred#1879)"
  else
    [[ "$req_cm" == "1" || "$req_cm" == "true" ]] \
      || note "$c.session_cm_id required is '$req_cm', want required (see kindred#1879)"
  fi
done

# ------------------------------------------------------------- the draft grain
#
# 1500000132. The board writes a DRAFT; the ingest keeps sole ownership of the
# synced record of truth. Summer settled this shape long ago -- staff write
# bunk_assignments_draft and have never held a write on bunk_assignments -- and
# these assertions are what stop lodging drifting off it.
#
# scenario is a property of PLANNING, not of record, so it lives only on the
# draft. Both truth grains carried a dead scenario column (all 67 assignment
# rows had scenario = ''); 1500000132 drops it. The alternative -- widening the
# truth table and scoping staff to non-empty scenarios via a `scenario != ""`
# write rule -- is a guard by convention, one string edit from opening the
# synced rows, and it makes every reader responsible for a filter.

n=$(sqlite3 "$DB" "SELECT COUNT(*) FROM _collections WHERE name = 'lodging_assignments_draft'")
[[ "$n" -eq 1 ]] || note "collection lodging_assignments_draft missing"

# Gone from the truth grain.
sc=$(field_prop lodging_assignments scenario name || true)
[[ -z "$sc" ]] \
  || note "lodging_assignments still carries a scenario field; 1500000132 drops it -- scenario belongs to the draft"

# Present on the draft, which is what scenario-scoped PLANNING is written to.
sc=$(field_prop lodging_assignments_draft scenario name || true)
[[ "$sc" == "scenario" ]] || note "lodging_assignments_draft must carry a scenario field"

# GONE from lodging_availability. 1500000132 kept it there, reasoning that
# nothing syncs into availability so there was no record of truth to protect.
# That argued only that a draft TWIN was unnecessary -- it did not establish
# that availability varies by scenario, and it does not: a burst pipe closes a
# cabin in every plan for that weekend. 1500000135 deletes the dimension rather
# than mirroring it, which is what removes the last overlay in the lodging
# model. This assertion is what stops it being reintroduced.
sc=$(field_prop lodging_availability scenario name || true)
[[ -z "$sc" ]] \
  || note "lodging_availability still carries a scenario field; 1500000135 deletes the dimension -- availability is a fact about the weekend, not the plan"

# Deleting a saved scenario sweeps its drafts server-side. bunk_assignments_draft
# was created with cascadeDelete false and flipped precisely because the client
# was carrying an N+1 pre-delete loop to compensate; do not repeat that.
casc=$(field_prop lodging_assignments_draft scenario cascadeDelete || true)
[[ "$casc" == "1" || "$casc" == "true" ]] \
  || note "lodging_assignments_draft.scenario cascadeDelete is '$casc' (expected true so deleting a scenario sweeps its drafts)"

# The live indexes lose `scenario` and keep `> 0`. Both halves matter: an index
# naming a dropped column cannot be created at all, and the predicate is the
# 0 != '' trap documented at idx_lodging_assign_hh_live above.
for idx in idx_lodging_assign_hh_live idx_lodging_assign_person_live; do
  sql=$(sqlite3 "$DB" "SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='index' AND name='$idx'" || true)
  [[ "$sql" != *scenario* ]] || note "index $idx still keys on scenario: $sql"
done

# The draft's uniqueness is the summer shape carried onto the dual grain: one
# row per party per session PER SCENARIO. The `> 0` predicate is required for
# the same reason as on the truth table -- a person-grain draft row still
# stores household_cm_id = 0, and `!= ''` would collide every one of them.
for idx in idx_lodging_draft_hh idx_lodging_draft_person; do
  sql=$(sqlite3 "$DB" "SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='index' AND name='$idx'" || true)
  if [[ -z "$sql" ]]; then
    note "index $idx missing"
  else
    [[ "$sql" == *UNIQUE* ]] || note "index $idx is not UNIQUE: $sql"
    [[ "$sql" != *"!= ''"* ]] || note "index $idx uses \"!= ''\" -- must be \"> 0\" (0 != '' is TRUE in SQLite)"
    [[ "$sql" == *"> 0"* ]] || note "index $idx predicate lacks \"> 0\": $sql"
    [[ "$sql" == *'`scenario`'* ]] || note "index $idx must key on scenario: $sql"
  fi
done

# Availability's uniqueness, rebuilt by 1500000135 without scenario. This is
# the half of the collapse a dropped COLUMN alone would not give: with the old
# four-column index still in place a unit could carry one row per scenario, and
# "is this cabin available this weekend?" would stop being a question with an
# answer.
sql=$(sqlite3 "$DB" "SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='index' AND name='idx_lodging_avail_unique'" || true)
if [[ -z "$sql" ]]; then
  note "index idx_lodging_avail_unique missing"
else
  [[ "$sql" == *UNIQUE* ]] || note "index idx_lodging_avail_unique is not UNIQUE: $sql"
  [[ "$sql" != *scenario* ]] || note "index idx_lodging_avail_unique still keys on scenario: $sql"
  for col in session_cm_id year unit; do
    [[ "$sql" == *"\`$col\`"* ]] || note "index idx_lodging_avail_unique must key on $col: $sql"
  done
fi

# kindred#2042 / 1500000147: every lodging unique index keys on the DURABLE
# CampMinder id, never on the `session` relation.
#
# CLAUDE.md section 1 -- cross-table relationships use CampMinder ids. The four
# lodging tables carry both, and the PB record id is the one that is replaced
# when a camp_sessions record is RECREATED rather than updated: the rows
# survive (cascadeDelete false, #1879) but stop being reachable through a
# relation-keyed filter, while session_cm_id beside them still names the right
# weekend.
#
# The two globs distinguish correctly BECAUSE they are backtick-delimited:
# `session_cm_id` does not match the literal \`session\`.
for idx in idx_lodging_assign_hh_live idx_lodging_assign_person_live \
           idx_lodging_draft_hh idx_lodging_draft_person \
           idx_lodging_slot_merge_unique idx_lodging_avail_unique; do
  sql=$(sqlite3 "$DB" "SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='index' AND name='$idx'" || true)
  if [[ -z "$sql" ]]; then
    note "index $idx missing"
  else
    [[ "$sql" == *'`session_cm_id`'* ]] \
      || note "index $idx must key on session_cm_id, not the session relation (kindred#2042): $sql"
    [[ "$sql" != *'`session`'* ]] \
      || note "index $idx still keys on the session relation (kindred#2042): $sql"
  fi
done

# -------------------------------------------------------------- season scoping
#
# 1500000141. year on lodging_units and lodging_areas turns the registry from
# a timeless table into a per-season one; `code` becomes the cross-year
# identity thread.
#
# The year column and the composite code index. A fresh DB can prove SHAPE
# only: with no rows, a remove-and-add is indistinguishable from a rename, so
# nothing asserted here can speak to value preservation. That check runs
# against a prod-seeded copy — see the plan's Task 1.
for table in lodging_units lodging_areas; do
  if ! sqlite3 "$DB" "PRAGMA table_info($table);" | grep -q '|year|'; then
    note "$table has no year column"
  fi
  req=$(field_prop "$table" year required || true)
  [[ "$req" == "1" || "$req" == "true" ]] \
    || note "$table.year required is '$req' (expected true)"
done

for table in lodging_units lodging_areas; do
  idx="idx_${table}_code"

  # Ask SQLite what columns the index actually covers (pragma_index_info),
  # rather than substring-matching the stored CREATE INDEX text. Two traps
  # rule that out: the index's own NAME already contains "code"
  # (idx_lodging_units_code), so a *code*year* substring check on the whole
  # statement is satisfied by a column list of (`year`) alone; and
  # PocketBase pretty-prints a multi-column list across lines --
  # `(\n  \`code\`,\n  \`year\`\n)` -- so even a literal '(`code`, `year`)'
  # match on one line never fires. pragma_index_info sidesteps both.
  #
  # The comparison is against a column SET: pb_harness_index_columns sorts, so
  # (year, code) passes too. Order is not this check's business -- see
  # kindred#2032 and that function's header.
  cols=$(pb_harness_index_columns "$DB" "$idx")
  [[ "$cols" == "code,year" ]] \
    || note "$idx does not key on {code, year}: columns are '$cols'"

  # ...and separately, that it is UNIQUE. pragma_index_info answers only which
  # columns an index spans, so a plain (code, year) index satisfies the check
  # above while permitting exactly what 1500000141 exists to forbid: two rows
  # for one building in one season. The whole (code, year) identity model
  # rests on this constraint, and nothing else here would notice its absence.
  uniq=$(sqlite3 "$DB" "SELECT \"unique\" FROM pragma_index_list('$table') WHERE name = '$idx';")
  [[ "$uniq" == "1" ]] \
    || note "$idx is not UNIQUE (unique flag '$uniq') -- duplicate (code, year) rows would be accepted"
done

# Write access, read from the APPLIED schema rather than from the migration
# text. The drafts and the planning tables are what staff write; the synced
# record of truth, its append-only audit trail and the ingest's field map stay
# admin-only. A single loop over both lists is what makes an accidental
# widening fail here instead of in production.
rule_of() { sqlite3 "$DB" "SELECT COALESCE($2,'') FROM _collections WHERE name = '$1'"; }

BUNKING_MANAGE_RULE='@request.auth.is_admin = true || @request.auth.cached_permissions ~ "bunking.manage"'
ADMIN_ONLY_RULE='@request.auth.is_admin = true'
AUTHED_READ_RULE='@request.auth.id != ""'

for c in lodging_assignments_draft lodging_availability \
         lodging_areas lodging_units lodging_unit_aliases \
         lodging_session_status; do
  for r in createRule updateRule deleteRule; do
    got=$(rule_of "$c" "$r" || true)
    [[ "$got" == "$BUNKING_MANAGE_RULE" ]] \
      || note "$c.$r is '$got', want the canonical bunking.manage rule"
  done
done

# The ingest queue (1500000284): the sync writes rows, staff only review them.
# Create is admin-only; a non-admin update may not name a column the sync observed.
got=$(rule_of lodging_ingest_issues createRule || true)
[[ "$got" == "$ADMIN_ONLY_RULE" ]] || note "lodging_ingest_issues.createRule is '$got', want admin-only"
got=$(rule_of lodging_ingest_issues deleteRule || true)
[[ "$got" == "$BUNKING_MANAGE_RULE" ]] || note "lodging_ingest_issues.deleteRule is '$got', want the canonical bunking.manage rule"
got=$(rule_of lodging_ingest_issues updateRule || true)
# Every column is locked for staff except the four the review screens send. The
# list comes from the migrated schema, so a column a later migration adds fails
# here until it is either locked in the rule or named as a review column.
INGEST_REVIEW_COLUMNS=" is_resolved resolved_alias confirmed_session_cm_id resolution_note "
ingest_cols=$(sqlite3 "$DB" "SELECT json_extract(value, '\$.name') FROM _collections, json_each(_collections.fields)
  WHERE _collections.name = 'lodging_ingest_issues'
    AND json_extract(value, '\$.name') <> 'id' AND json_extract(value, '\$.type') <> 'autodate'")
[[ -n "$ingest_cols" ]] || note "lodging_ingest_issues has no columns to check"
for col in $ingest_cols; do
  [[ "$INGEST_REVIEW_COLUMNS" == *" $col "* ]] && continue
  [[ "$got" == *"@request.body.$col:isset = false"* ]] \
    || note "lodging_ingest_issues.updateRule does not lock $col for staff: '$got'"
done

for c in lodging_assignments lodging_assignment_history lodging_field_mappings; do
  for r in createRule updateRule deleteRule; do
    got=$(rule_of "$c" "$r" || true)
    [[ "$got" == "$ADMIN_ONLY_RULE" ]] \
      || note "$c.$r is '$got', want admin-only -- the ingest keeps sole ownership of the record of truth"
  done
done

# Who reads over PocketBase's own API (1500000301). The board gets its names and
# cabins from the API server, never from these, so closing one blanks no board.
# The cancelled flag is the exception: Camperships reads it for everyone.
for r in listRule viewRule; do
  got=$(rule_of lodging_session_status "$r" || true)
  [[ "$got" == "$AUTHED_READ_RULE" ]] || note "lodging_session_status.$r is '$got', want $AUTHED_READ_RULE"
done

# A plan that is not final, as summer's bunk_assignments_draft; what Weekend
# Setup shows; and the tables staff type notes into (1500000290).
for c in lodging_assignments_draft \
         lodging_areas lodging_units lodging_unit_aliases lodging_ingest_issues \
         lodging_availability lodging_write_ins lodging_write_ins_draft; do
  for r in listRule viewRule; do
    got=$(rule_of "$c" "$r" || true)
    [[ "$got" == "$BUNKING_MANAGE_RULE" ]] \
      || note "$c.$r is '$got', want the canonical bunking.manage rule"
  done
done

# No page reads these.
for c in lodging_assignments lodging_assignment_history lodging_field_mappings \
         lodging_friend_groups lodging_friend_group_members lodging_slot_merges; do
  for r in listRule viewRule; do
    got=$(rule_of "$c" "$r" || true)
    [[ "$got" == "$ADMIN_ONLY_RULE" ]] || note "$c.$r is '$got', want admin-only"
  done
done

# Which cabin a typed name means (1500000298): only the server reads or writes
# it, so every rule is NULL. rule_of cannot say so: it prints '' for NULL and for
# '', and '' is PUBLIC.
for r in listRule viewRule createRule updateRule deleteRule; do
  n=$(sqlite3 "$DB" "SELECT COUNT(*) FROM _collections WHERE name = 'lodging_name_meanings' AND $r IS NULL")
  [[ "$n" -eq 1 ]] || note "lodging_name_meanings.$r is not null; only the server may use this table"
done
v=$(field_prop lodging_name_meanings lookup_key max || true)
[[ "$v" == "$(field_prop lodging_unit_aliases alias_string max || true)" ]] \
  || note "lodging_name_meanings.lookup_key max is '$v', want lodging_unit_aliases.alias_string's"
key_cols=$(sqlite3 "$DB" "SELECT group_concat(name) FROM (SELECT name FROM pragma_index_info('idx_lodging_name_meanings_year_key') ORDER BY seqno)")
[[ "$key_cols" == "year,lookup_key" ]] || note "idx_lodging_name_meanings_year_key covers '$key_cols', want year,lookup_key"

# ---------------------------------------------------------------------------
# lodging_session_status (1500000142) -- the staff-owned cancelled flag.
#
# The one lodging collection with NO SYNC SOURCE: CampMinder's Sessions API has
# no status concept, so nothing upstream can supply or correct this. Two
# properties are load-bearing and both fail silently if the migration drifts.
#
# 1. The unique key is the PAIR (session_cm_id, year). CampMinder REUSES session
#    ids across years, so a key on session_cm_id alone would let a 2026
#    cancellation apply to the 2027 weekend that inherited the id -- and the
#    only symptom would be a board quietly disappearing off next year's lander.
# 2. There is NO `session` relation. lodging_availability and the two assignment
#    tables carry one at cascadeDelete:false so a vanishing session errors
#    instead of silently deleting placements. That is wrong here: a cancelled
#    weekend is precisely the one CampMinder may stop returning, and a required
#    relation would make SessionsSync's orphan cleanup fail on it every run.
n=$(sqlite3 "$DB" "SELECT COUNT(*) FROM _collections WHERE name = 'lodging_session_status'")
if [[ "$n" -ne 1 ]]; then
  note "collection lodging_session_status missing"
else
  sv=$(field_prop lodging_session_status status values || true)
  want_sv='["active","cancelled"]'
  [[ "$sv" == "$want_sv" ]]     || note "lodging_session_status.status values are $sv, want $want_sv"

  [[ "$(field_prop lodging_session_status status type || true)" == "select" ]]     || note "lodging_session_status.status is not a select -- widening it later must be a value addition, not a type migration"

  for f in session_cm_id year; do
    req=$(field_prop lodging_session_status "$f" required || true)
    [[ "$req" == "1" || "$req" == "true" ]]       || note "lodging_session_status.$f required is '$req' (expected true) -- the key is the pair"
    [[ "$(field_prop lodging_session_status "$f" onlyInt || true)" == "1" ]]       || note "lodging_session_status.$f is not onlyInt"
  done

  rel=$(field_prop lodging_session_status session type || true)
  [[ -z "$rel" ]]     || note "lodging_session_status has a 'session' field ($rel); it must key on session_cm_id alone so orphan cleanup of a cancelled weekend does not fail"

  key_sql=$(sqlite3 "$DB" "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_lodging_session_status_key'")
  if [[ -z "$key_sql" ]]; then
    note "idx_lodging_session_status_key missing"
  else
    [[ "$key_sql" == *UNIQUE* ]] || note "idx_lodging_session_status_key is not UNIQUE: $key_sql"
    # pragma_index_info rather than substring matching: the index NAME contains
    # "status", and PocketBase pretty-prints a multi-column list across lines.
    cols=$(sqlite3 "$DB" "SELECT group_concat(name, ',') FROM pragma_index_info('idx_lodging_session_status_key')")
    [[ "$cols" == "session_cm_id,year" ]]       || note "idx_lodging_session_status_key covers ($cols), want (session_cm_id,year)"
  fi

  # NO SEED, deliberately: absence of a row means active, so a backfill would
  # write a second spelling of a state the empty table already expresses.
  rows=$(sqlite3 "$DB" "SELECT COUNT(*) FROM lodging_session_status")
  [[ "$rows" -eq 0 ]]     || note "lodging_session_status was seeded with $rows row(s); absence of a row means active and 1500000142 must seed nothing"
fi

if [[ "$fail" -ne 0 ]]; then echo "verify-lodging-schema: FAILED" >&2; exit 1; fi
echo "verify-lodging-schema: OK ($js_migs js migrations applied)"
