package sync

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// staffSkillsCompareFields lists the fields to compare for idempotency checks.
// Only these fields are checked when deciding whether an existing record needs updating.
// Excludes unique key fields (person_id, skill_cm_id, year) and PocketBase-managed fields.
var staffSkillsCompareFields = []string{
	"skill_name", "is_intermediate", "is_experienced", "can_teach",
	"is_certified", "raw_value", "first_name", "last_name", "person",
}

// partitionStaff is the partition value for staff-related custom fields
const partitionStaff = "Staff"

// staffSkillPrefix marks a question as a staff skill, so a new skill appears by itself.
const staffSkillPrefix = "Skills-"

// StaffSkillsSync extracts Skills- fields from person_custom_values
// into a normalized staff_skills table for activity assignment queries.
//
// This is a derived table sync - reads from PocketBase collections
// (person_custom_values, custom_field_defs, persons) and writes to staff_skills.
//
// Proficiency levels parsed from pipe-delimited multi-select:
//   - Int. = Intermediate
//   - Exp. = Experienced
//   - Teach = Can teach
//   - Cert. = Certified
type StaffSkillsSync struct {
	// closedSeasonMode: a run of a closed season creates but never updates (closed_season_create_only.go).
	closedSeasonMode

	App           core.App
	Year          int
	DryRun        bool
	Debug         bool
	Stats         Stats
	ProcessedKeys map[string]bool
}

// NewStaffSkillsSync creates a new staff skills sync service
func NewStaffSkillsSync(app core.App) *StaffSkillsSync {
	return &StaffSkillsSync{
		App:           app,
		Year:          0,
		DryRun:        false,
		ProcessedKeys: make(map[string]bool),
	}
}

// GetStats returns the current stats
func (s *StaffSkillsSync) GetStats() Stats {
	return s.Stats
}

// SetDebug enables or disables debug logging
func (s *StaffSkillsSync) SetDebug(debug bool) {
	s.Debug = debug
}

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2334) so a
// unified sync run with dry_run=true reaches the DryRun field that this service's
// Sync() already checks before it writes.
func (s *StaffSkillsSync) SetDryRun(dryRun bool) {
	s.DryRun = dryRun
}

// SetYear sets the year for this sync service
func (s *StaffSkillsSync) SetYear(year int) {
	s.Year = year
}

// DebugLog logs a message at INFO level only when Debug is enabled
func (s *StaffSkillsSync) DebugLog(msg string, args ...any) {
	if s.Debug {
		slog.Info(msg, args...)
	}
}

// skillDefinition holds a skill field definition
type skillDefinition struct {
	pbID  string // PocketBase record ID
	cmID  int    // CampMinder custom field ID
	name  string // Field name (e.g., "Skills-Archery")
	skill string // Skill name without prefix (e.g., "Archery")
}

// staffSkillRecord holds data for one staff-skill record
type staffSkillRecord struct {
	personCMID     int
	personPBID     string
	skillCMID      int
	skillName      string
	isIntermediate bool
	isExperienced  bool
	canTeach       bool
	isCertified    bool
	rawValue       string
}

// Sync executes the staff skills extraction
func (s *StaffSkillsSync) Sync(ctx context.Context) error {
	s.Stats = Stats{}
	s.ProcessedKeys = make(map[string]bool)

	// Determine year
	year := s.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			return fmt.Errorf("year resolution failed: %w", err)
		}
	}

	slog.Info("Starting staff skills extraction",
		"year", year,
		"dry_run", s.DryRun,
		"debug", s.Debug,
	)

	// Step 1: Load Skills- field definitions with Staff partition
	skillDefs, err := s.loadSkillDefinitions(ctx)
	if err != nil {
		return fmt.Errorf("loading skill definitions: %w", err)
	}

	if len(skillDefs) == 0 {
		slog.Info("No Skills- field definitions found with Staff partition")
		return nil
	}

	slog.Info("Loaded skill definitions", "count", len(skillDefs))

	// Build maps for lookups
	skillDefByPBID := make(map[string]skillDefinition)
	for _, sd := range skillDefs {
		skillDefByPBID[sd.pbID] = sd
	}

	// Step 2: Load person_custom_values for these skill fields
	skillValues, err := s.loadSkillValues(ctx, skillDefByPBID, year)
	if err != nil {
		return fmt.Errorf("loading skill values: %w", err)
	}

	// No values this run: nothing to write, and the rows already stored stay (no sweep).
	if len(skillValues) == 0 {
		slog.Info("No skill values found for year", "year", year)
		return nil
	}

	slog.Info("Loaded skill values", "count", len(skillValues))

	// Extract unique person IDs for demographics lookup
	personCMIDSet := make(map[int]bool)
	for _, sv := range skillValues {
		personCMIDSet[sv.personCMID] = true
	}

	// Step 3: Load person demographics
	demographics, err := s.loadStaffDemographics(ctx, personCMIDSet, year)
	if err != nil {
		return fmt.Errorf("loading staff demographics: %w", err)
	}

	slog.Info("Loaded staff demographics", "count", len(demographics))

	// Step 4: Write records. A closed season's dry run goes on to the comparison, so its forecast
	// is the diff the real run would make (closed_season_create_only.go); an open season's stays
	// the crude count.
	if s.DryRun && !s.closedSeasonRun {
		slog.Info("Dry run mode - not writing", "records", len(skillValues))
		s.Stats.Created = len(skillValues)
		return nil
	}

	// Preload existing records for upsert
	existingRecords, err := s.preloadExistingRecords(year)
	if err != nil {
		return fmt.Errorf("preloading existing records: %w", err)
	}

	// Get collection
	col, err := s.App.FindCollectionByNameOrId("staff_skills")
	if err != nil {
		return fmt.Errorf("finding staff_skills collection: %w", err)
	}

	// Process records
	for _, sv := range skillValues {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		// Build composite key
		key := fmt.Sprintf("%d:%d|%d", sv.personCMID, sv.skillCMID, year)

		// Skip duplicates
		if s.ProcessedKeys[key] {
			continue
		}
		s.ProcessedKeys[key] = true

		// Get demographics
		demo := demographics[sv.personCMID]

		// Build record data
		recordData := map[string]any{
			"person_id":       sv.personCMID,
			"skill_cm_id":     sv.skillCMID,
			"skill_name":      sv.skillName,
			"is_intermediate": sv.isIntermediate,
			"is_experienced":  sv.isExperienced,
			"can_teach":       sv.canTeach,
			"is_certified":    sv.isCertified,
			"raw_value":       sv.rawValue,
			"year":            year,
			"first_name":      demo.firstName,
			"last_name":       demo.lastName,
		}

		// Add optional relation
		if sv.personPBID != "" {
			recordData["person"] = sv.personPBID
		}

		// Upsert
		existing := existingRecords[key]

		if existing != nil {
			if s.recordNeedsUpdate(existing, recordData, staffSkillsCompareFields) {
				if s.closedSeasonRun { // stays as stored (closed_season_create_only.go)
					s.Stats.WouldUpdate++
					continue
				}
				for field, value := range recordData {
					existing.Set(field, value)
				}
				if err := s.App.Save(existing); err != nil {
					slog.Error("Error updating staff_skills record",
						"personCMID", sv.personCMID,
						"skillCMID", sv.skillCMID,
						"error", err)
					s.Stats.Errors++
					continue
				}
				s.Stats.Updated++
			} else {
				s.Stats.Skipped++
			}
		} else {
			record := core.NewRecord(col)
			for field, value := range recordData {
				record.Set(field, value)
			}
			if s.DryRun { // only a closed season's dry run gets here: it counts, it never writes
				s.Stats.Created++
				continue
			}
			if err := s.App.Save(record); err != nil {
				slog.Error("Error creating staff_skills record",
					"personCMID", sv.personCMID,
					"skillCMID", sv.skillCMID,
					"error", err)
				s.Stats.Errors++
				continue
			}
			s.Stats.Created++
		}
	}

	// No orphan sweep, deliberately (owner ruling OD-05 = B, PM-7 = A): a row this run did not
	// find -- a staff member CampMinder stopped returning, fired or not -- keeps its last values,
	// so Staff Analysis can still look back at them.
	if s.closedSeasonRun {
		logClosedSeasonUpdatesLeft("staff_skills", year, s.Stats.WouldUpdate)
	}
	if !s.DryRun && (s.Stats.Created > 0 || s.Stats.Updated > 0) {
		if err := s.forceWALCheckpoint(); err != nil {
			slog.Warn("WAL checkpoint failed", "error", err)
		}
	}

	slog.Info("Staff skills extraction completed",
		"year", year,
		"created", s.Stats.Created,
		"updated", s.Stats.Updated,
		"skipped", s.Stats.Skipped,
		"errors", s.Stats.Errors,
	)

	return nil
}

// SyncForYear extracts skills for a specific year
func (s *StaffSkillsSync) SyncForYear(ctx context.Context, year int) error {
	s.Year = year
	return s.Sync(ctx)
}

// loadSkillDefinitions loads Skills- field definitions with Staff partition
func (s *StaffSkillsSync) loadSkillDefinitions(_ context.Context) ([]skillDefinition, error) {
	var result []skillDefinition

	// Find all custom field definitions
	records, err := s.App.FindRecordsByFilter("custom_field_defs", "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("querying custom_field_defs: %w", err)
	}

	for _, record := range records {
		name := normalizeFieldName(record.GetString("name"))

		// Filter: must be Skills- field with Staff partition
		if !strings.HasPrefix(name, staffSkillPrefix) {
			continue
		}
		// Use Get() for partition - PocketBase stores select fields as JSON arrays
		if !s.containsStaffPartitionFromRaw(record.Get("partition")) {
			continue
		}

		cmID := 0
		if id, ok := record.Get("cm_id").(float64); ok {
			cmID = int(id)
		}
		if cmID == 0 {
			continue
		}

		// Extract skill name (strip "Skills-" prefix)
		skillName := strings.TrimPrefix(name, staffSkillPrefix)

		result = append(result, skillDefinition{
			pbID:  record.Id,
			cmID:  cmID,
			name:  name,
			skill: skillName,
		})
		s.DebugLog("Found staff skill definition", "name", name, "skill", skillName, "cm_id", cmID)
	}

	return result, nil
}

// containsStaffPartitionFromRaw checks if partition contains "Staff".
// PocketBase stores select fields as JSON arrays, so record.Get() returns
// []any, not a comma-separated string.
func (s *StaffSkillsSync) containsStaffPartitionFromRaw(rawValue any) bool {
	if rawValue == nil {
		return false
	}

	// Handle as []any (JSON array from record.Get())
	if arr, ok := rawValue.([]any); ok {
		for _, v := range arr {
			if str, ok := v.(string); ok && str == partitionStaff {
				return true
			}
		}
		return false
	}

	// Handle as []string (alternative array type)
	if arr, ok := rawValue.([]string); ok {
		for _, v := range arr {
			if v == partitionStaff {
				return true
			}
		}
		return false
	}

	// Fallback to string handling (comma-separated, legacy)
	if str, ok := rawValue.(string); ok {
		if str == "" {
			return false
		}
		parts := strings.Split(str, ",")
		for _, p := range parts {
			if strings.TrimSpace(p) == partitionStaff {
				return true
			}
		}
	}

	return false
}

// loadSkillValues loads person_custom_values for skill fields
func (s *StaffSkillsSync) loadSkillValues(
	ctx context.Context,
	skillDefByPBID map[string]skillDefinition,
	year int,
) ([]staffSkillRecord, error) {
	var result []staffSkillRecord

	// Build field definition IDs for filter
	fieldIDs := make([]string, 0, len(skillDefByPBID))
	for pbID := range skillDefByPBID {
		fieldIDs = append(fieldIDs, pbID)
	}

	if len(fieldIDs) == 0 {
		return result, nil
	}

	fieldFilter, fieldParams := equalsAnyFilter("field_definition", fieldIDs)
	filter := fmt.Sprintf("%s && year = %d", fieldFilter, year)

	page := 1
	perPage := 500

	// Cache person lookups
	personCache := make(map[string]struct {
		cmID int
	})

	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		default:
		}

		records, err := s.App.FindRecordsByFilter(
			"person_custom_values",
			filter,
			"-created",
			perPage,
			(page-1)*perPage,
			fieldParams,
		)
		if err != nil {
			return nil, fmt.Errorf("querying person_custom_values page %d: %w", page, err)
		}

		for _, record := range records {
			value := record.GetString("value")
			if value == "" {
				continue
			}

			fieldDefPBID := record.GetString("field_definition")
			skillDef, ok := skillDefByPBID[fieldDefPBID]
			if !ok {
				continue
			}

			personPBID := record.GetString("person")
			if personPBID == "" {
				continue
			}

			// Get person CM ID
			personCMID := 0
			if cached, ok := personCache[personPBID]; ok {
				personCMID = cached.cmID
			} else {
				persons, err := s.App.FindRecordsByFilter("persons", "id = {:id}", "", 1, 0,
					dbx.Params{"id": personPBID})
				if err != nil {
					return nil, fmt.Errorf("looking up person %s: %w", personPBID, err)
				}
				if len(persons) > 0 {
					if cmID, ok := persons[0].Get("cm_id").(float64); ok {
						personCMID = int(cmID)
						personCache[personPBID] = struct{ cmID int }{personCMID}
					}
				}
			}

			if personCMID == 0 {
				continue
			}

			// Parse proficiency values
			intermediate, experienced, canTeach, certified := s.parseProficiency(value)

			result = append(result, staffSkillRecord{
				personCMID:     personCMID,
				personPBID:     personPBID,
				skillCMID:      skillDef.cmID,
				skillName:      skillDef.skill,
				isIntermediate: intermediate,
				isExperienced:  experienced,
				canTeach:       canTeach,
				isCertified:    certified,
				rawValue:       value,
			})
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return result, nil
}

// parseProficiency parses pipe-delimited proficiency string
func (s *StaffSkillsSync) parseProficiency(rawValue string) (intermediate, experienced, canTeach, certified bool) {
	parts := strings.Split(rawValue, "|")
	for _, p := range parts {
		switch strings.TrimSpace(p) {
		case "Int.":
			intermediate = true
		case "Exp.":
			experienced = true
		case "Teach":
			canTeach = true
		case "Cert.":
			certified = true
		}
	}
	return
}

// staffDemographics holds basic person info for denormalization
type staffDemographics struct {
	firstName string
	lastName  string
}

// loadStaffDemographics loads person demographics
func (s *StaffSkillsSync) loadStaffDemographics(
	ctx context.Context,
	personCMIDs map[int]bool,
	year int,
) (map[int]staffDemographics, error) {
	result := make(map[int]staffDemographics)

	if len(personCMIDs) == 0 {
		return result, nil
	}

	// Convert to slice for batching
	ids := make([]int, 0, len(personCMIDs))
	for cmID := range personCMIDs {
		ids = append(ids, cmID)
	}

	// Process in batches.
	// batchSize bounds PocketBase filter-string length — each ID concatenates
	// into a `cm_id = X || ...` filter, so keep small to avoid SQLite filter
	// overflow. Distinct from the larger CampMinder API batches (500).
	const batchSize = 100
	for batch := range slices.Chunk(ids, batchSize) {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		default:
		}

		// Build OR filter
		conditions := make([]string, len(batch))
		for j, cmID := range batch {
			conditions[j] = fmt.Sprintf("cm_id = %d", cmID)
		}
		filter := fmt.Sprintf("(%s) && year = %d", strings.Join(conditions, " || "), year)

		records, err := s.App.FindRecordsByFilter("persons", filter, "", 0, 0)
		if err != nil {
			return nil, fmt.Errorf("loading persons: %w", err)
		}

		for _, record := range records {
			cmID := 0
			if id, ok := record.Get("cm_id").(float64); ok {
				cmID = int(id)
			}
			if cmID == 0 {
				continue
			}

			result[cmID] = staffDemographics{
				firstName: record.GetString("first_name"),
				lastName:  record.GetString("last_name"),
			}
		}
	}

	return result, nil
}

// preloadExistingRecords loads existing staff_skills records for upsert
func (s *StaffSkillsSync) preloadExistingRecords(year int) (map[string]*core.Record, error) {
	result := make(map[string]*core.Record)

	filter := fmt.Sprintf("year = %d", year)
	page := 1
	perPage := 500

	for {
		records, err := s.App.FindRecordsByFilter(
			"staff_skills",
			filter,
			"-created",
			perPage,
			(page-1)*perPage,
		)
		if err != nil {
			return nil, fmt.Errorf("querying existing records page %d: %w", page, err)
		}

		for _, record := range records {
			personCMID := 0
			if pid, ok := record.Get("person_id").(float64); ok {
				personCMID = int(pid)
			}
			skillCMID := 0
			if sid, ok := record.Get("skill_cm_id").(float64); ok {
				skillCMID = int(sid)
			}

			if personCMID > 0 && skillCMID > 0 {
				key := fmt.Sprintf("%d:%d|%d", personCMID, skillCMID, year)
				result[key] = record
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	slog.Info("Loaded existing staff_skills records", "count", len(result), "year", year)
	return result, nil
}

// recordNeedsUpdate checks if any compared field differs between existing record and new data.
// Uses compareFields (inclusion list): only the listed fields are checked for changes.
// Delegates to the shared compareRecordNeedsUpdate in base_sync.go.
func (s *StaffSkillsSync) recordNeedsUpdate(
	existing *core.Record, newData map[string]any, compareFields []string,
) bool {
	return compareRecordNeedsUpdate(existing, newData, compareFields)
}

// forceWALCheckpoint forces a SQLite WAL checkpoint
func (s *StaffSkillsSync) forceWALCheckpoint() error {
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
