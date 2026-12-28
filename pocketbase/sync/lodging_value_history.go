package sync

import (
	"fmt"
	"log/slog"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// Cabin-value change capture (kindred#2482).
//
// WHY THIS TABLE EXISTS
//
// `Family Camp Cabin` (cm_id 218072) is a HOUSEHOLD-grain custom field holding
// exactly one value per household per YEAR -- family_camp_registrations is
// UNIQUE on (household, year). A household attending two family weekends
// therefore has one slot for two answers, so when staff type the second
// weekend's cabin the first weekend's is gone. The assignment ingest cannot tell
// which weekend a string belongs to and files `ambiguous_session` rather than
// guessing (lodging_assignments_sync.go, "flag, do not guess (spec 3.6)").
//
// This table keeps what the source overwrites, so the question "which cabin was
// in effect for THIS weekend" becomes answerable from recorded observations
// instead of a timestamp heuristic. The write side is recordLodgingValueChange
// below. The read side is loadValueHistory, which hands the assignment ingest
// each party's timeline; the rule that turns a timeline into a weekend's cabin
// is attributeFromHistory (lodging_session_attribution.go, kindred#2784), and it
// lives only there -- displays read the per-weekend rows the ingest writes and
// never re-derive attribution.
//
// WHY NOT lodging_assignment_history
//
// It is already a per-change table, and it cannot serve this: ingestValue
// returns on `attr.Reason != attrSingleSession` BEFORE every writeHistory call,
// so it is blind in exactly the ambiguous case that needs it, and its organizing
// key is `session` -- the unknown. This table sits UPSTREAM of attribution.
//
// SHAPE NOTES (each a deliberate departure from attendee_status_history)
//
//   - No `session` column. It is required there; here it is the unknown.
//   - old_value/new_value are TEXT, not select. The cabin strings are typed by
//     hand and vary across the years; a select would reject the first
//     unanticipated name and lose the change at the moment it matters. The same
//     reasoning is already written down for lodging_assignment_history's
//     old_unit/new_unit.
//   - Dual clock. source_changed_at is CampMinder's own last_updated;
//     observed_at is when this sync saw it. They are different facts, and the
//     retroactive-entry case needs both (some of 2025's household cabin values
//     were last edited in December, after every 2025 weekend).
//   - The create branch writes too, as is_genesis. The first observed cabin is a
//     fact worth keeping; attendee_status_history logs only transitions.

// lodgingValueHistoryCollection is the append-only capture table created by
// pb_migrations/1500000168_lodging_value_history.js.
const lodgingValueHistoryCollection = "lodging_value_history"

// lodgingRetainedHistoryFields is the RETENTION SCOPE, ruled as cabin fields
// only: `Family Camp Cabin` (household grain) and `Reportable Family Camp Cabin`
// (person grain). The value is the display name stamped into source_field.
//
// The other lodging source fields -- bathroom, CPAP, infant, opt-out
// (lodging_fields.go) -- are held out NOT on the merits but because they are
// medical-adjacent, and api/routers/lodging.py records a deliberate ruling that
// that surface has no access log and that one was removed on purpose. Reversing
// that as a side effect of a cabin-attribution change would be the wrong way to
// reverse it. Dietary and transport answers are consumed once, when they are
// relevant; where people slept is the field with a historical question attached.
//
// Widening the scope later is an edit to THIS map. It needs no migration.
var lodgingRetainedHistoryFields = map[int]string{
	cmIDFamilyCampCabin:           fieldNameFamilyCampCabin,
	cmIDReportableFamilyCampCabin: fieldNameReportableFamilyCampCabin,
}

// lodgingValueObservation is one observed cabin-value change, on either grain.
// Exactly one of HouseholdCMID / PersonCMID is set; the other stays 0, which is
// what keeps the two grains in one table without a nullable relation.
type lodgingValueObservation struct {
	Year          int
	FieldCMID     int
	HouseholdCMID int
	PersonCMID    int

	OldValue string
	NewValue string

	// SourceChangedAt is CampMinder's last_updated for the value, verbatim. It
	// is stored as text rather than parsed: CampMinder free-text date handling
	// elsewhere in this repo has produced 7+ formats, and a strict parse that
	// fails would discard the change rather than the timestamp. The one entry
	// that is not CampMinder's is a swept clear: an answer it stopped returning
	// has no change time, so that is when the sync asked and found it gone.
	SourceChangedAt string

	// IsGenesis marks the first observation of a value rather than a transition.
	//
	// It means "the first observation THIS TABLE HOLDS for this key", NOT "no
	// earlier value existed", and a reader must not collapse the two. When
	// CampMinder stops returning the field entry for a party, the orphan sweep
	// deletes the custom-values row and records the clear (cabinClears.deleteRow);
	// a later re-entry then reaches the create branch and is stamped IsGenesis
	// with an empty OldValue even though a different cabin really did precede
	// it. Clears swept before that recording existed left no entry at all. A
	// genesis row is a floor on what is known, in the same sense the whole
	// table is a floor rather than a history.
	IsGenesis bool
}

// recordLodgingValueChange appends one observation to lodging_value_history.
//
// It is a no-op for a field outside the retention scope, and for a genesis
// observation of an empty value (a household with no cabin recorded yet is not a
// fact about where anyone slept; a change TO empty still is, and takes the
// transition path).
//
// Re-observing the same change is idempotent: the table carries a unique index
// on (year, field_cm_id, household_cm_id, person_cm_id, source_changed_at,
// old_value, new_value), and this checks for the row before inserting so a
// re-run neither duplicates nor produces a constraint error to swallow. Keep
// this predicate and that index in step -- the migration header explains why
// old_value is load-bearing rather than decorative.
func recordLodgingValueChange(app core.App, obs *lodgingValueObservation) error {
	sourceField, retained := lodgingRetainedHistoryFields[obs.FieldCMID]
	if !retained {
		return nil
	}
	if obs.IsGenesis && obs.NewValue == "" {
		return nil
	}

	collection, err := app.FindCollectionByNameOrId(lodgingValueHistoryCollection)
	if err != nil {
		return fmt.Errorf("finding %s collection: %w", lodgingValueHistoryCollection, err)
	}

	// The two text halves of the dedupe key can legitimately be EMPTY, and a
	// bound `field = {:param}` carrying "" does NOT match a stored empty string
	// in PocketBase -- it has to be written as the literal `field = ''`.
	// Getting this wrong is quiet in the worst way: the check misses its own
	// row, the insert is re-attempted on every sync run, and the unique index
	// turns that into a swallowed error logged forever. Both cases are real --
	// `source_changed_at` is empty whenever CampMinder returns no `lastUpdated`
	// (the transform only sets the field when it is present and non-empty), and
	// `new_value` is empty when staff CLEAR a cabin, which is a transition this
	// table exists to record.
	dedupe := "year = {:year} && field_cm_id = {:field} && household_cm_id = {:household} && " +
		"person_cm_id = {:person}"
	params := map[string]any{
		"year": obs.Year, "field": obs.FieldCMID,
		"household": obs.HouseholdCMID, "person": obs.PersonCMID,
	}
	if obs.SourceChangedAt == "" {
		dedupe += " && source_changed_at = ''"
	} else {
		dedupe += " && source_changed_at = {:changed}"
		params["changed"] = obs.SourceChangedAt
	}
	if obs.NewValue == "" {
		dedupe += " && new_value = ''"
	} else {
		dedupe += " && new_value = {:new}"
		params["new"] = obs.NewValue
	}
	// old_value is part of the key, not just of the payload. Without it, an
	// empty source_changed_at degenerates the key to
	// (year, field, household, person, '', new_value), and a cabin that goes
	// A -> B -> A has its third observation matched against the first and
	// silently dropped.
	if obs.OldValue == "" {
		dedupe += " && old_value = ''"
	} else {
		dedupe += " && old_value = {:old}"
		params["old"] = obs.OldValue
	}

	existing, err := app.FindRecordsByFilter(lodgingValueHistoryCollection, dedupe, "", 1, 0, params)
	if err != nil {
		return fmt.Errorf("checking for an existing %s row: %w", lodgingValueHistoryCollection, err)
	}
	if len(existing) > 0 {
		return nil
	}

	record := core.NewRecord(collection)
	record.Set("year", obs.Year)
	record.Set("field_cm_id", obs.FieldCMID)
	record.Set("household_cm_id", obs.HouseholdCMID)
	record.Set("person_cm_id", obs.PersonCMID)
	record.Set("source_field", sourceField)
	record.Set("old_value", obs.OldValue)
	record.Set("new_value", obs.NewValue)
	record.Set("source_changed_at", obs.SourceChangedAt)
	record.Set("observed_at", time.Now().UTC().Format("2006-01-02 15:04:05.000Z"))
	record.Set("is_genesis", obs.IsGenesis)

	if err := app.Save(record); err != nil {
		return fmt.Errorf("saving %s row: %w", lodgingValueHistoryCollection, err)
	}
	return nil
}

// logLodgingValueChange is the call-site wrapper: capture is non-critical, so a
// failure is logged and the custom-values sync carries on, mirroring how
// attendees.go treats logStatusChange.
//
// DryRun is honored STRUCTURALLY rather than by a flag check here -- both call
// sites sit after the custom-values App.Save, which DryRun returns before, so a
// dry run cannot reach this at all.
func logLodgingValueChange(app core.App, obs *lodgingValueObservation) {
	if err := recordLodgingValueChange(app, obs); err != nil {
		slog.Warn("Failed to record lodging value change",
			"field_cm_id", obs.FieldCMID,
			"household_cm_id", obs.HouseholdCMID,
			"person_cm_id", obs.PersonCMID,
			"year", obs.Year,
			"is_genesis", obs.IsGenesis,
			"error", err)
	}
}

// valueHistoryKey addresses one party's captured writes to one cabin field.
// Exactly one of the two party ids is set, as in the table itself.
type valueHistoryKey struct {
	FieldCMID     int
	HouseholdCMID int
	PersonCMID    int
}

// valueHistoryIndex is every captured cabin write for one season, per party,
// in the order the table returned them. attributeFromHistory sorts by time, so
// the order here carries no meaning.
type valueHistoryIndex map[valueHistoryKey][]valueWrite

// loadValueHistory reads one season's lodging_value_history into a per-party
// timeline index.
//
// THE CLOCK IS CAMPMINDER'S. Each write is timed by source_changed_at -- when
// staff made the edit -- not by observed_at, when our daily sync saw it. The
// difference is the whole point: an edit typed the evening before arrival can
// be observed the next morning, after the weekend's cutoff, and only the source
// time keeps it on the right side.
//
// observed_at is the fallback only when source_changed_at cannot be parsed, and
// every fallback is logged: it is our clock standing in for theirs, and it can
// only ever be LATER than the real edit, which can push a value onto a later
// weekend. A row with neither clock is skipped, also logged -- a write that
// cannot be placed in time cannot be placed in a timeline.
//
// A genesis row is read like any other write: it is the earliest thing this
// table knows, which is exactly what makes it the knowledge floor
// (lodgingValueObservation.IsGenesis explains why it is a floor and not proof
// that nothing came before). A row whose new_value is empty is kept: staff
// cleared the cabin, and a weekend that started then had none.
//
// A season holds few rows, so one unpaged read of the year is the whole cost.
func loadValueHistory(app core.App, year int, loc *time.Location) (valueHistoryIndex, error) {
	rows, err := findAllRecords(app, lodgingValueHistoryCollection, fmt.Sprintf("year = %d", year))
	if err != nil {
		return nil, fmt.Errorf("reading %s for %d: %w", lodgingValueHistoryCollection, year, err)
	}

	out := make(valueHistoryIndex)
	for _, r := range rows {
		key := valueHistoryKey{
			FieldCMID:     r.GetInt("field_cm_id"),
			HouseholdCMID: r.GetInt("household_cm_id"),
			PersonCMID:    r.GetInt("person_cm_id"),
		}
		source := r.GetString("source_changed_at")
		when, ok := parseSourceChangeTime(source, loc)
		if !ok {
			when = r.GetDateTime("observed_at").Time()
			if when.IsZero() {
				slog.Warn("lodging_value_history: row has no usable clock; left out of the timeline",
					"id", r.Id, "field_cm_id", key.FieldCMID,
					"household_cm_id", key.HouseholdCMID, "person_cm_id", key.PersonCMID,
					"source_changed_at", source)
				continue
			}
			slog.Warn("lodging_value_history: source_changed_at unparseable; timing the write by observed_at",
				"id", r.Id, "field_cm_id", key.FieldCMID,
				"household_cm_id", key.HouseholdCMID, "person_cm_id", key.PersonCMID,
				"source_changed_at", source, "observed_at", when.Format(time.RFC3339))
		}
		out[key] = append(out[key], valueWrite{At: when, Value: r.GetString("new_value")})
	}
	return out, nil
}

// retainedFieldCMID maps a source field's display name back to its CampMinder
// id -- the key lodging_value_history rows carry -- for the two cabin fields in
// the retention scope.
func retainedFieldCMID(sourceField string) (int, bool) {
	for cmID, name := range lodgingRetainedHistoryFields {
		if name == sourceField {
			return cmID, true
		}
	}
	return 0, false
}
