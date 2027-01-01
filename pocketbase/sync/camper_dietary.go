package sync

import (
	"context"
	"fmt"
	"log/slog"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Column name constants for camper_dietary table.
//
// These name THIS table's columns. `allergy_info` is also a column on
// family_camp_medical -- a different table, created by a different migration and
// written by a different service. The two names collide by coincidence, so that
// table's copy must not be pointed at these constants; fusing them would make a
// rename of one silently rewrite the other (kindred#2665).
const (
	colHasDietaryNeeds    = "has_dietary_needs"
	colDietaryExplanation = "dietary_explanation"
	colHasAllergies       = "has_allergies"
	colAllergyInfo        = "allergy_info"
	colAdditionalMedical  = "additional_medical"
)

// camperDietaryCompareFields lists the fields to compare for idempotency checks.
// Only these fields are checked when deciding whether an existing record needs updating.
// Excludes PocketBase-managed fields (id, created, updated, collectionId, collectionName).
//
// This list and the data map Sync builds are compared against each other by
// recordNeedsUpdate, so a name that appears in one and not the other silently
// stops being compared -- the field would never be seen as changed and the row
// would never be updated. Both sides now read the constants above, so they cannot
// drift; person_id and year stay spelled out because they are the universal sync
// key columns rather than part of this table's own field vocabulary.
var camperDietaryCompareFields = []string{
	"person_id", "year",
	colHasDietaryNeeds, colDietaryExplanation,
	colHasAllergies, colAllergyInfo, colAdditionalMedical,
}

// CamperDietarySync extracts Family Medical-* custom fields for campers.
// This service reads from person_custom_values and populates the camper_dietary table.
//
// Unique key: (person_id, year) - one record per camper per year
// No stored attendee link -- see loadPersonsWithAttendee (kindred#2265).
//
// Field mapping:
// - Family Medical-Dietary Needs -> has_dietary_needs (bool)
// - Family Medical-Dietary Explain -> dietary_explanation
// - Family Medical-Allergies -> has_allergies (bool)
// - Family Medical-Allergy Info -> allergy_info
// - Family Medical-Additional -> additional_medical
//
// Rows persist after a camper cancels; this table is never swept by deletion. A future reader
// (e.g. a staff dashboard) must filter by active enrollment for the view's own year -- an
// `attendees` row with status_id = 2 for that person and year -- and must not filter across
// years. See "Reading Derived Informational Tables (Active-Enrollment Filtering)" in
// docs/architecture/sync-layer.md.
type CamperDietarySync struct {
	// closedSeasonMode: a run of a closed season creates but never updates (closed_season_create_only.go).
	closedSeasonMode

	App    core.App
	Year   int
	DryRun bool
	Debug  bool
	Stats  Stats
	// SyncSuccessful reports whether this run's extraction produced any rows.
	// Set immediately after extraction, NOT at the end of Sync(), because its
	// one consumer is the orphan sweep, which runs before Sync() returns.
	SyncSuccessful bool
}

// NewCamperDietarySync creates a new camper dietary sync service
func NewCamperDietarySync(app core.App) *CamperDietarySync {
	return &CamperDietarySync{
		App:    app,
		Year:   0,
		DryRun: false,
	}
}

// GetStats returns the current stats
func (s *CamperDietarySync) GetStats() Stats {
	return s.Stats
}

// SetDebug enables or disables debug logging
func (s *CamperDietarySync) SetDebug(debug bool) {
	s.Debug = debug
}

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2334) so a
// unified sync run with dry_run=true reaches the DryRun field that this service's
// Sync() already checks before it writes.
func (s *CamperDietarySync) SetDryRun(dryRun bool) {
	s.DryRun = dryRun
}

// SetYear sets the year for this sync service
func (s *CamperDietarySync) SetYear(year int) {
	s.Year = year
}

// DebugLog logs a message at INFO level only when Debug is enabled
func (s *CamperDietarySync) DebugLog(msg string, args ...any) {
	if s.Debug {
		slog.Info(msg, args...)
	}
}

// camperDietaryRecord holds the extracted dietary info for a camper
type camperDietaryRecord struct {
	personID int
	year     int

	hasDietaryNeeds    bool
	dietaryExplanation string
	hasAllergies       bool
	allergyInfo        string
	additionalMedical  string
}

// Sync executes the camper dietary extraction
func (s *CamperDietarySync) Sync(ctx context.Context) error {
	s.Stats = Stats{}
	s.SyncSuccessful = false

	// Determine year
	year := s.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			return fmt.Errorf("year resolution failed: %w", err)
		}
	}

	// Validate year
	if year < 2017 || year > 2099 {
		return fmt.Errorf("invalid year %d: must be between 2017 and 2099", year)
	}

	slog.Info("Starting camper dietary extraction",
		"year", year,
		"dry_run", s.DryRun,
		"debug", s.Debug,
	)

	// Step 1: Build field name mapping (field_definition PB ID -> field name)
	fieldNameMap, err := s.loadFieldDefinitions(ctx)
	if err != nil {
		return fmt.Errorf("loading field definitions: %w", err)
	}
	slog.Info("Loaded field definitions", "count", len(fieldNameMap))

	// Step 2: Load the admission set (person CM IDs with any attendees row this year)
	personHasAttendee, err := s.loadPersonsWithAttendee(ctx, year)
	if err != nil {
		return fmt.Errorf("loading persons with an attendee row: %w", err)
	}
	slog.Info("Loaded admission set", "count", len(personHasAttendee))

	// Step 3: Load person custom values (Family Medical-* fields)
	records, err := s.loadPersonCustomValues(ctx, year, fieldNameMap, personHasAttendee)
	if err != nil {
		return fmt.Errorf("loading person custom values: %w", err)
	}
	slog.Info("Extracted camper dietary records", "count", len(records))

	// The extraction finished without error, so len(records) is now a fact about
	// the SOURCE rather than about whether this run worked. Gate the sweep on it:
	// a year in which nobody answered is a legitimately empty upstream, not a
	// collapse, and refusing there wedged the table -- a refused sweep never
	// clears the rows, so `existing` stayed high and every later run refused
	// again. This is the policy BaseSyncService.DeleteOrphans already applies
	// ("Only delete orphans if the sync was successful", with SyncSuccessful set
	// mid-fetch and gated on rows arriving); these four declared their own
	// SyncSuccessful at the END of Sync(), where it was always false during
	// their own sweep and nothing ever read it (kindred#2283).
	s.SyncSuccessful = len(records) > 0

	// A closed season's dry run goes on to the comparison, so its forecast is the diff the real
	// run would make (closed_season_create_only.go); an open season's stays the crude count.
	if s.DryRun && !s.closedSeasonRun {
		slog.Info("Dry run mode - extracted but not writing",
			"records", len(records),
		)
		s.Stats.Created = len(records)
		return nil
	}

	// Step 4: Load existing records for upsert comparison
	existingRecords, err := s.loadExistingRecords(ctx, year)
	if err != nil {
		return fmt.Errorf("loading existing records: %w", err)
	}
	slog.Info("Loaded existing records", "count", len(existingRecords))

	// Step 5: Upsert records
	created, updated, skipped, errors := s.upsertRecords(ctx, records, existingRecords, year)
	s.Stats.Created = created
	s.Stats.Updated = updated
	s.Stats.Skipped = skipped
	s.Stats.Errors = errors

	// Step 6: Delete orphans
	deleted, orphanErr := s.deleteOrphans(ctx, records, existingRecords, year)
	s.Stats.Deleted = deleted
	if s.closedSeasonRun {
		logClosedSeasonUpdatesLeft("camper_dietary", year, s.Stats.WouldUpdate)
	}

	// WAL checkpoint BEFORE the error return below -- upsertRecords has already
	// written by this point, and the refusal path can fire on a non-empty
	// computed set (a PARTIAL collapse), which is exactly the case where writes
	// already happened.
	if !s.DryRun && (s.Stats.Created > 0 || s.Stats.Updated > 0 || s.Stats.Deleted > 0) {
		if err := s.forceWALCheckpoint(); err != nil {
			slog.Warn("WAL checkpoint failed", "error", err)
		}
	}

	if orphanErr != nil {
		return wrapOrphanSweepError(orphanErr)
	}
	// The writes stop quietly when the run is cancelled or out of time, and a closed season or an
	// empty table never reaches the sweep's own check.
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("writing camper dietary rows interrupted: %w", err)
	}

	slog.Info("Camper dietary extraction completed",
		"year", year,
		"created", s.Stats.Created,
		"updated", s.Stats.Updated,
		"skipped", s.Stats.Skipped,
		"deleted", s.Stats.Deleted,
		"errors", s.Stats.Errors,
	)

	return nil
}

// loadFieldDefinitions builds a map of field_definition PB ID -> field name
// Only loads Family Medical-* prefixed fields we care about
func (s *CamperDietarySync) loadFieldDefinitions(_ context.Context) (map[string]string, error) {
	result := make(map[string]string)

	records, err := s.App.FindRecordsByFilter("custom_field_defs", "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("querying field definitions: %w", err)
	}

	for _, record := range records {
		name := normalizeFieldName(record.GetString("name"))
		if isCamperDietaryField(name) {
			result[record.Id] = name
		}
	}

	return result, nil
}

// isCamperDietaryField checks if a field is relevant for camper dietary
func isCamperDietaryField(name string) bool {
	switch name {
	case "Family Medical-Dietary Needs",
		"Family Medical-Dietary Explain",
		"Family Medical-Allergies",
		"Family Medical-Allergy Info",
		"Family Medical-Additional":
		return true
	}
	return false
}

// loadPersonsWithAttendee returns the set of person CM IDs holding at least one
// `attendees` row for the year.
//
// It used to return person -> attendee PB ID, and that map did two jobs: admit a
// person into the table, and supply a stored `attendee` relation. The relation is
// gone (kindred#2265). It could never answer the question a reader would ask it --
// kindred#2159 requires enrollment to be established by joining `(person_id, year)`
// on `status_id = 2`, not by traversing a link -- so picking one of a camper's
// several attendee rows was both arbitrary and unusable. Measured on the
// production snapshot, more than a quarter of the rows pointed at a non-enrolled
// attendee, and about a fifth of those discarded an enrolled candidate.
//
// The ADMISSION half is preserved exactly, and here that matters more than it does
// for Quest: a few dozen people a year (2024-2026) hold Family Medical-* values with no
// attendees row, so dropping the filter alongside the link would silently widen this
// table. Whether they belong here is a real question, but it is kindred#2306's
// question and not this change's.
//
// Membership is order-independent by construction: a set has no first element, so
// the empty `sort` argument below can no longer decide anything.
func (s *CamperDietarySync) loadPersonsWithAttendee(
	ctx context.Context, year int,
) (map[int]bool, error) {
	hasAttendee := make(map[int]bool)

	// NG-02: a retired enrollment reads as a deleted one did, so it admits nobody.
	filter := liveRowsFilter(fmt.Sprintf("year = %d", year))
	page := 1
	perPage := 500

	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		default:
		}

		records, err := s.App.FindRecordsByFilter("attendees", filter, sortByID, perPage, (page-1)*perPage)
		if err != nil {
			return nil, fmt.Errorf("querying attendees page %d: %w", page, err)
		}

		for _, record := range records {
			if personID := record.GetInt("person_id"); personID > 0 {
				hasAttendee[personID] = true
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return hasAttendee, nil
}

type dietaryValueEntry struct {
	personID  int
	fieldName string
	value     string
}

// loadPersonCustomValues loads person custom values for Family Medical-* fields
func (s *CamperDietarySync) loadPersonCustomValues(
	ctx context.Context, year int, fieldNameMap map[string]string, personHasAttendee map[int]bool,
) (map[string]*camperDietaryRecord, error) {
	// Collect all values first
	var entries []dietaryValueEntry

	// Cache for person PB ID -> CM ID lookups
	personCache := make(map[string]int)

	filter := fmt.Sprintf("year = %d", year)
	page := 1
	perPage := 500

	for {
		select {
		case <-ctx.Done():
			return nil, fmt.Errorf("custom values query cancelled: %w", ctx.Err())
		default:
		}

		records, err := s.App.FindRecordsByFilter("person_custom_values", filter, sortByID, perPage, (page-1)*perPage)
		if err != nil {
			return nil, fmt.Errorf("querying person custom values page %d: %w", page, err)
		}

		for _, record := range records {
			fieldDefID := record.GetString("field_definition")
			fieldName, ok := fieldNameMap[fieldDefID]
			if !ok {
				continue // Not a dietary field
			}

			// person_custom_values has "person" relation field (PB ID), not "person_id"
			personPBID := record.GetString("person")
			if personPBID == "" {
				continue
			}

			// Look up CM ID from cache or persons table
			personID := 0
			if cached, ok := personCache[personPBID]; ok {
				personID = cached
			} else {
				persons, err := s.App.FindRecordsByFilter("persons", "id = {:id}", "", 1, 0,
					dbx.Params{"id": personPBID})
				if err != nil {
					return nil, fmt.Errorf("looking up person %s: %w", personPBID, err)
				}
				if len(persons) > 0 {
					if cmID, ok := persons[0].Get("cm_id").(float64); ok {
						personID = int(cmID)
						personCache[personPBID] = personID
					}
				}
			}

			value := record.GetString("value")

			if personID > 0 && value != "" {
				entries = append(entries, dietaryValueEntry{
					personID:  personID,
					fieldName: fieldName,
					value:     value,
				})
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return aggregateDietaryEntries(entries, year, personHasAttendee), nil
}

// aggregateDietaryEntries folds Family Medical-* custom values into one record
// per person-year.
//
// Pure, and the real seam: the tests that previously covered this shape drove
// buildDietaryRecords, a reimplementation living in the _test file, so they could
// not fail when this code changed.
//
// `personHasAttendee` is an ADMISSION filter and nothing more -- see
// loadPersonsWithAttendee. Because it is a set rather than a chosen row, the result
// cannot depend on the order entries arrive in.
func aggregateDietaryEntries(
	entries []dietaryValueEntry, year int, personHasAttendee map[int]bool,
) map[string]*camperDietaryRecord {
	result := make(map[string]*camperDietaryRecord)

	for _, entry := range entries {
		if !personHasAttendee[entry.personID] {
			continue
		}

		key := makeCamperDietaryKey(entry.personID, year)
		rec := result[key]
		if rec == nil {
			rec = &camperDietaryRecord{
				personID: entry.personID,
				year:     year,
			}
			result[key] = rec
		}

		mapDietaryFieldToRecord(rec, entry.fieldName, entry.value)
	}

	return result
}

// mapDietaryFieldToRecord maps a Family Medical-* field to the record
func mapDietaryFieldToRecord(rec *camperDietaryRecord, fieldName, value string) {
	column := MapDietaryFieldToColumn(fieldName)
	if column == "" {
		return
	}

	switch column {
	case colHasDietaryNeeds:
		rec.hasDietaryNeeds = parseDietaryBoolValue(value)
	case colDietaryExplanation:
		if rec.dietaryExplanation == "" {
			rec.dietaryExplanation = value
		}
	case colHasAllergies:
		rec.hasAllergies = parseDietaryBoolValue(value)
	case colAllergyInfo:
		if rec.allergyInfo == "" {
			rec.allergyInfo = value
		}
	case colAdditionalMedical:
		if rec.additionalMedical == "" {
			rec.additionalMedical = value
		}
	}
}

// MapDietaryFieldToColumn maps CampMinder field names to database column names
func MapDietaryFieldToColumn(fieldName string) string {
	switch fieldName {
	case "Family Medical-Dietary Needs":
		return colHasDietaryNeeds
	case "Family Medical-Dietary Explain":
		return colDietaryExplanation
	case "Family Medical-Allergies":
		return colHasAllergies
	case "Family Medical-Allergy Info":
		return colAllergyInfo
	case "Family Medical-Additional":
		return colAdditionalMedical
	}
	return ""
}

// parseDietaryBoolValue parses Yes/No values to boolean
func parseDietaryBoolValue(value string) bool {
	lower := strings.ToLower(strings.TrimSpace(value))
	switch lower {
	case boolYes, boolTrue, "1", "y":
		return true
	}
	return false
}

// makeCamperDietaryKey creates the composite key for upsert logic
func makeCamperDietaryKey(personID, year int) string {
	return fmt.Sprintf("%d|%d", personID, year)
}

// recordNeedsUpdate checks if any compared field differs between existing record and new data.
// Uses compareFields (inclusion list): only the listed fields are checked for changes.
// Delegates to the shared compareRecordNeedsUpdate in base_sync.go.
func (s *CamperDietarySync) recordNeedsUpdate(record *core.Record, data map[string]any, compareFields []string) bool {
	return compareRecordNeedsUpdate(record, data, compareFields)
}

// loadExistingRecords loads existing camper_dietary records for a year
func (s *CamperDietarySync) loadExistingRecords(ctx context.Context, year int) (map[string]string, error) {
	result := make(map[string]string) // compositeKey -> PB ID

	filter := fmt.Sprintf("year = %d", year)
	page := 1
	perPage := 500

	for {
		select {
		case <-ctx.Done():
			return nil, fmt.Errorf("loading existing dietary records cancelled: %w", ctx.Err())
		default:
		}

		records, err := s.App.FindRecordsByFilter("camper_dietary", filter, sortByID, perPage, (page-1)*perPage)
		if err != nil {
			return nil, fmt.Errorf("querying camper_dietary page %d: %w", page, err)
		}

		for _, record := range records {
			personID := record.GetInt("person_id")
			key := makeCamperDietaryKey(personID, year)
			result[key] = record.Id
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return result, nil
}

// upsertRecords creates or updates camper dietary records
func (s *CamperDietarySync) upsertRecords(
	ctx context.Context,
	records map[string]*camperDietaryRecord,
	existingRecords map[string]string,
	year int,
) (created, updated, skipped, errors int) {
	col, err := s.App.FindCollectionByNameOrId("camper_dietary")
	if err != nil {
		slog.Error("Error finding camper_dietary collection", "error", err)
		return 0, 0, 0, len(records)
	}

	for _, rec := range records {
		select {
		case <-ctx.Done():
			return created, updated, skipped, errors
		default:
		}

		key := makeCamperDietaryKey(rec.personID, year)
		existingID, exists := existingRecords[key]

		// Build data map for comparison
		data := map[string]any{
			"person_id":           rec.personID,
			"year":                rec.year,
			colHasDietaryNeeds:    rec.hasDietaryNeeds,
			colDietaryExplanation: rec.dietaryExplanation,
			colHasAllergies:       rec.hasAllergies,
			colAllergyInfo:        rec.allergyInfo,
			colAdditionalMedical:  rec.additionalMedical,
		}

		var record *core.Record
		if exists {
			record, err = s.App.FindRecordById("camper_dietary", existingID)
			if err != nil {
				slog.Error("Error finding existing record", "id", existingID, "error", err)
				errors++
				continue
			}

			// Check if update is actually needed
			if !s.recordNeedsUpdate(record, data, camperDietaryCompareFields) {
				s.DebugLog("Skipping unchanged dietary record", "person_id", rec.personID, "year", year)
				skipped++
				continue
			}
			if s.closedSeasonRun { // stays as stored (closed_season_create_only.go)
				s.Stats.WouldUpdate++
				continue
			}
			s.DebugLog("Updating dietary record", "person_id", rec.personID, "year", year)
		} else {
			record = core.NewRecord(col)
		}

		// Set all fields
		for field, value := range data {
			record.Set(field, value)
		}

		if s.DryRun { // only a closed season's dry run gets here: it counts, it never writes
			if exists {
				updated++
			} else {
				created++
			}
			continue
		}

		if err := s.App.Save(record); err != nil {
			slog.Error("Error saving camper_dietary record",
				"person_id", rec.personID,
				"year", rec.year,
				"error", err,
			)
			errors++
			continue
		}

		if exists {
			updated++
		} else {
			created++
		}
	}

	return created, updated, skipped, errors
}

// deleteOrphans removes records that exist in DB but not in computed set.
//
// Refuses when the computed set is too small to be believed against the rows
// on disk: that combination is always a broken input, and sweeping on it
// deletes the year and reports success (kindred#2257, kindred#2283). The rule
// lives in OrphanSweepGuard so there is one implementation, not an eighth copy.
func (s *CamperDietarySync) deleteOrphans(
	ctx context.Context,
	records map[string]*camperDietaryRecord,
	existingRecords map[string]string,
	year int,
) (int, error) {
	// An empty source is not a collapse. Sync() sets SyncSuccessful from the
	// size of this run's extraction, so a year nobody answered skips the sweep
	// and succeeds rather than refusing forever (kindred#2283). The guard below
	// still owns the case that matters: a source that came back SHORT.
	if !s.SyncSuccessful {
		slog.Info("Skipping orphan deletion: the source returned no rows for this year",
			"entity", "camper_dietary", "year", year)
		return 0, nil
	}

	guard := OrphanSweepGuard{
		Entity:   "camper_dietary",
		Year:     year,
		Computed: len(records),
		Hint:     "check that the attendee mapping and the dietary field definitions still exist upstream",
	}
	if err := guard.Check(len(existingRecords)); err != nil {
		return 0, err
	}

	// A closed season keeps every row its re-read no longer computes, and counts them
	// (closed_season_create_only.go). The guard above still refuses a collapsed computed set.
	if s.closedSeasonRun {
		logReplayKeptOrphans("camper_dietary", s.SyncSuccessful, func() (int, error) {
			return countKeysMissingFrom(existingRecords, records), nil
		})
		return 0, nil
	}

	deleted := 0

	for key, recordID := range existingRecords {
		select {
		case <-ctx.Done():
			return deleted, ctx.Err()
		default:
		}

		if _, exists := records[key]; !exists {
			record, err := s.App.FindRecordById("camper_dietary", recordID)
			if err != nil {
				slog.Warn("Error finding orphan record", "id", recordID, "error", err)
				continue
			}

			if err := s.App.Delete(record); err != nil {
				slog.Error("Error deleting orphan record", "id", recordID, "error", err)
				s.Stats.Errors++
				continue
			}
			deleted++
		}
	}

	return deleted, nil
}

// forceWALCheckpoint forces a SQLite WAL checkpoint
func (s *CamperDietarySync) forceWALCheckpoint() error {
	db := s.App.DB()
	if db == nil {
		return fmt.Errorf("unable to get database connection")
	}

	_, err := db.NewQuery("PRAGMA wal_checkpoint(FULL)").Execute()
	if err != nil {
		return fmt.Errorf("WAL checkpoint failed: %w", err)
	}

	return nil
}
