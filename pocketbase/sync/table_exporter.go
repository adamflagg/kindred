package sync

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/tools/types"
)

// FieldType defines how a column value should be transformed
type FieldType int

// Field type constants for column configuration
const (
	FieldTypeText FieldType = iota
	FieldTypeNumber
	FieldTypeDate
	FieldTypeJSON
	FieldTypeRelation
	FieldTypeMultiRelation
	FieldTypeMultiSelect // For multi-select fields (not relations) - joins values with comma
	FieldTypeBool        // Boolean field (exports as true/false)
	// New types for FK resolution
	FieldTypeForeignKeyID    // Resolve relation to cm_id (not display name)
	FieldTypeNestedField     // Resolve relation to specific nested property (e.g., person → first_name)
	FieldTypeWriteInOverride // Check write_in field first, fallback to standard field
	FieldTypeDoubleFKResolve // Resolve through two relations (position → program_area → name)
	FieldTypeCMIDLookup      // Lookup by CM ID rather than PB ID (for self-references like parent_id)
	FieldTypeMountainInstant // A stored UTC instant shown as CampMinder's Mountain wall clock
	FieldTypeCampDay         // A stored UTC instant shown as the camp-local DAY (YYYY-MM-DD)
)

// Boolean string constants
const (
	boolTrue     = "true" // used in switch cases across sync services
	boolTrueStr  = "true" // used in string comparisons
	boolFalseStr = "false"
)

// SyncJobToCollections maps sync job names to their PocketBase collections.
// Some syncs populate multiple collections (e.g., persons → persons + households).
// This mapping is used by the export skip optimization to determine which sheets
// can be skipped when their corresponding sync had no changes.
var SyncJobToCollections = map[string][]string{
	// Year-scoped syncs
	"sessions":                {"camp_sessions"},
	"attendees":               {"attendees"},
	"persons":                 {"persons", "households"},
	"bunks":                   {"bunks"},
	"bunk_plans":              {"bunk_plans"},
	"bunk_assignments":        {"bunk_assignments"},
	"staff":                   {"staff"},
	"financial_transactions":  {"financial_transactions"},
	"person_custom_values":    {"person_custom_values"},
	"household_custom_values": {"household_custom_values"},
	"session_groups":          {"session_groups"},
	// Bounded daily family-camp instances (kindred#2489) of the two jobs directly above --
	// same collections, distinct registered name (kindred#2491: a mutual-exclusion guard,
	// phase enumeration, and log label all had this identical gap for the same reason).
	// recordBatchChange resolves each completed job's collections by its registered name, so
	// without these the bounded pass's real writes were silently dropped from the export
	// skip-optimization and the daily cron's fresh data never got exported.
	"person_custom_values_family_camp":    {"person_custom_values"},
	"household_custom_values_family_camp": {"household_custom_values"},
	// Derived tables
	"family_camp_derived": {"family_camp_adults", "family_camp_registrations", "family_camp_medical"},
	// Assignment ingest. Present so the export-skip optimisation knows which
	// collections this job writes -- NOT an export. None of these collections
	// appears in GetReadableYearExports(), and lodging_medical_narrative_test.go asserts that.
	"lodging_assignments": {
		"lodging_assignments", "lodging_assignment_history", "lodging_ingest_issues",
	},
	"staff_skills":               {"staff_skills"},
	"financial_aid_applications": {"financial_aid_applications"},
	"aid_postings":               {"aid_postings", "aid_sources", "aid_household_links"},
	"household_demographics":     {"household_demographics"},
	"camper_dietary":             {"camper_dietary"},
	"camper_transportation":      {"camper_transportation"},
	"quest_registrations":        {"quest_registrations"},
	"staff_applications":         {"staff_applications"},
	"staff_vehicle_info":         {"staff_vehicle_info"},
	"normalize_geographic":       {"normalized_mappings"},
	"enrollment_snapshots":       {"enrollment_snapshots"},
	// kindred#2759. In this map ONLY so the export skip optimisation knows what
	// it writes; deliberately absent from every export config -- these tables
	// hold every Jotform answer, medical included.
	"jotform_submissions": {"jotform_forms", "jotform_submissions", "jotform_answers"},
	// The adult aid Google Form mirror. In this map ONLY so the export skip optimisation knows
	// what it writes; it must never reach a sheet or any other export -- it holds aid figures
	// and POC, race/ethnicity and gender answers (TestAidCollectionsAreNeverExportedToSheets).
	"aid_google_form_responses": {"aid_google_forms", "aid_form_responses"},
	// Global syncs
	"person_tag_defs":   {"person_tag_defs"},
	"custom_field_defs": {"custom_field_defs"},
	"financial_lookups": {"financial_categories"},
	"divisions":         {"divisions"},
}

// ColumnConfig defines a single column mapping for export
type ColumnConfig struct {
	Field        string    // PocketBase field name
	Header       string    // Sheet column header
	Type         FieldType // How to transform the value
	RelatedCol   string    // For relations: target collection
	RelatedField string    // For relations: display field (e.g., "name")

	// Extended fields for advanced resolution
	NestedField      string // For FieldTypeNestedField: specific field to extract (e.g., "first_name")
	WriteInField     string // For FieldTypeWriteInOverride: override field name
	IntermediateCol  string // For FieldTypeDoubleFKResolve: second lookup collection
	IntermediateLink string // For FieldTypeDoubleFKResolve: field linking to intermediate collection
}

// ExportConfig defines how a table exports to Google Sheets
type ExportConfig struct {
	Collection string         // PocketBase collection name
	SheetName  string         // Sheet name (supports {year} placeholder)
	IsGlobal   bool           // If true, no year filter
	Filter     string         // Additional PB filter (optional)
	Columns    []ColumnConfig // Column definitions
}

// GetResolvedSheetName replaces {year} placeholder with actual year
func (c *ExportConfig) GetResolvedSheetName(year int) string {
	return strings.ReplaceAll(c.SheetName, "{year}", fmt.Sprintf("%d", year))
}

// FieldResolver handles relation lookups and value transformations
type FieldResolver struct {
	lookupCache      map[string]map[string]string // collection → pbID → displayValue
	cmidLookupCache  map[string]map[string]int    // collection → pbID → cmID
	nestedFieldCache map[string]map[string]string // "collection.field" → pbID → fieldValue
	doubleFKCache    map[string]map[string]string // "collection.link" → pbID → intermediateID
	cmidIndexedCache map[string]map[int]string    // collection → cmID → displayValue
}

// NewFieldResolver creates a new FieldResolver
func NewFieldResolver() *FieldResolver {
	return &FieldResolver{
		lookupCache:      make(map[string]map[string]string),
		cmidLookupCache:  make(map[string]map[string]int),
		nestedFieldCache: make(map[string]map[string]string),
		doubleFKCache:    make(map[string]map[string]string),
		cmidIndexedCache: make(map[string]map[int]string),
	}
}

// SetLookupData sets the lookup data for a collection
func (r *FieldResolver) SetLookupData(collection string, data map[string]string) {
	r.lookupCache[collection] = data
}

// LookupValue looks up a display value for a relation
func (r *FieldResolver) LookupValue(collection, pbID string) string {
	if collData, ok := r.lookupCache[collection]; ok {
		if val, ok := collData[pbID]; ok {
			return val
		}
	}
	return ""
}

// SetCMIDLookupData sets CM ID lookup data (pbID → cmID)
func (r *FieldResolver) SetCMIDLookupData(collection string, data map[string]int) {
	r.cmidLookupCache[collection] = data
}

// SetNestedFieldLookupData sets nested field lookup data
func (r *FieldResolver) SetNestedFieldLookupData(collection, field string, data map[string]string) {
	key := collection + "." + field
	r.nestedFieldCache[key] = data
}

// SetDoubleFKLookupData sets double FK lookup data (first hop: pbID → intermediate pbID)
func (r *FieldResolver) SetDoubleFKLookupData(collection, linkField string, data map[string]string) {
	key := collection + "." + linkField
	r.doubleFKCache[key] = data
}

// SetCMIDIndexedLookup sets lookup data indexed by CM ID (for self-references)
func (r *FieldResolver) SetCMIDIndexedLookup(collection string, data map[int]string) {
	r.cmidIndexedCache[collection] = data
}

// ResolveWriteInOverride resolves write-in override fields
// Returns write_in value if non-empty, otherwise standard field value
func (r *FieldResolver) ResolveWriteInOverride(record map[string]any, col *ColumnConfig) string {
	// Check write-in field first
	writeIn := safeString(record[col.WriteInField])
	if writeIn != "" {
		return writeIn
	}
	// Fall back to standard field
	return safeString(record[col.Field])
}

// LookupCMID looks up a CM ID for a PB ID
func (r *FieldResolver) LookupCMID(collection, pbID string) (int, bool) {
	if collData, ok := r.cmidLookupCache[collection]; ok {
		if val, ok := collData[pbID]; ok {
			return val, true
		}
	}
	return 0, false
}

// LookupNestedField looks up a nested field value
func (r *FieldResolver) LookupNestedField(collection, field, pbID string) string {
	key := collection + "." + field
	if collData, ok := r.nestedFieldCache[key]; ok {
		if val, ok := collData[pbID]; ok {
			return val
		}
	}
	return ""
}

// LookupDoubleFKIntermediate looks up the intermediate ID for double FK resolution
func (r *FieldResolver) LookupDoubleFKIntermediate(collection, linkField, pbID string) string {
	key := collection + "." + linkField
	if collData, ok := r.doubleFKCache[key]; ok {
		if val, ok := collData[pbID]; ok {
			return val
		}
	}
	return ""
}

// LookupByCMID looks up display value by CM ID
func (r *FieldResolver) LookupByCMID(collection string, cmID int) string {
	if collData, ok := r.cmidIndexedCache[collection]; ok {
		if val, ok := collData[cmID]; ok {
			return val
		}
	}
	return ""
}

// ResolveValue transforms a raw value based on column configuration
func (r *FieldResolver) ResolveValue(value any, col *ColumnConfig) any {
	if value == nil {
		return ""
	}

	switch col.Type {
	case FieldTypeText:
		return safeString(value)

	case FieldTypeNumber:
		if f, ok := value.(float64); ok {
			return int(f)
		}
		return value

	case FieldTypeDate:
		return safeString(value)

	case FieldTypeMountainInstant:
		return mountainWallClock(value)

	case FieldTypeCampDay:
		return campDay(value)

	case FieldTypeJSON:
		// For JSON fields, return as-is or stringify
		return safeString(value)

	case FieldTypeMultiSelect:
		// Multi-select (not a relation) - join string values with comma
		return r.resolveMultiSelect(value)

	case FieldTypeBool:
		// Boolean field - export as true/false
		if b, ok := value.(bool); ok {
			if b {
				return boolTrueStr
			}
			return boolFalseStr
		}
		return ""

	case FieldTypeRelation:
		// Single relation - lookup the display value
		pbID := safeString(value)
		if pbID == "" {
			return ""
		}
		// Fallback to raw ID if no display value resolves
		return cmp.Or(r.LookupValue(col.RelatedCol, pbID), pbID)

	case FieldTypeMultiRelation:
		// Multi-relation - lookup all values and join with comma
		return r.resolveMultiRelation(value, col) // col is already *ColumnConfig

	case FieldTypeForeignKeyID:
		// Resolve relation to CM ID (not display name)
		pbID := safeString(value)
		if pbID == "" {
			return ""
		}
		if cmID, ok := r.LookupCMID(col.RelatedCol, pbID); ok {
			return cmID
		}
		return "" // Unknown ID returns empty

	case FieldTypeNestedField:
		// Resolve relation to specific nested property
		pbID := safeString(value)
		if pbID == "" {
			return ""
		}
		return r.LookupNestedField(col.RelatedCol, col.NestedField, pbID)

	case FieldTypeDoubleFKResolve:
		// Resolve through two relations (e.g., position → program_area → name)
		pbID := safeString(value)
		if pbID == "" {
			return ""
		}
		// First hop: get intermediate ID
		intermediateID := r.LookupDoubleFKIntermediate(col.RelatedCol, col.IntermediateLink, pbID)
		if intermediateID == "" {
			return ""
		}
		// Second hop: get display value from intermediate collection
		return r.LookupValue(col.IntermediateCol, intermediateID)

	case FieldTypeCMIDLookup:
		// Lookup by CM ID rather than PB ID (for self-references like parent_id)
		var cmID int
		switch v := value.(type) {
		case float64:
			cmID = int(v)
		case int:
			cmID = v
		case int64:
			cmID = int(v)
		default:
			return ""
		}
		if cmID == 0 {
			return ""
		}
		return r.LookupByCMID(col.RelatedCol, cmID)

	case FieldTypeWriteInOverride:
		// Check write_in field first, fallback to standard field resolution
		return safeString(value)

	default:
		return safeString(value)
	}
}

// resolveMultiRelation handles multi-select relation fields
func (r *FieldResolver) resolveMultiRelation(value any, col *ColumnConfig) string {
	// Handle nil
	if value == nil {
		return ""
	}

	// Convert to slice of IDs
	var ids []string
	switch v := value.(type) {
	case []any:
		for _, item := range v {
			if s := safeString(item); s != "" {
				ids = append(ids, s)
			}
		}
	case []string:
		ids = v
	default:
		return ""
	}

	if len(ids) == 0 {
		return ""
	}

	// Resolve each ID to its display value
	var values []string
	for _, id := range ids {
		resolved := r.LookupValue(col.RelatedCol, id)
		if resolved != "" {
			values = append(values, resolved)
		}
	}

	// Sort for consistent output
	slices.Sort(values)
	return strings.Join(values, ", ")
}

// mountainWallClock renders a stored UTC instant as CampMinder's Mountain wall clock
// (America/Denver, MST or MDT for that date), in the layout DateTime.String() produces.
//
// Financial transactions' post_date and reversal_date are stored as true UTC since campership
// SP1 (design §6.2). Before that they held the Mountain wall clock read as UTC, and that is
// what staff saw in Sheets, trailing "Z" included. Rendering back in Mountain keeps the
// exported values where they were while the stored data stays correct. A string PocketBase
// cannot parse comes back as a zero DateTime and is exported blank; no value is invented.
func mountainWallClock(value any) string {
	s := safeString(value)
	if s == "" {
		return ""
	}
	dt, err := types.ParseDateTime(s)
	if err != nil {
		return s
	}
	if dt.IsZero() {
		return ""
	}
	return dt.Time().In(campMinderLocation).Format(types.DefaultDateLayout)
}

// campDay renders a stored UTC instant as its date in camp's timezone, so a stamp made at
// 05:00 UTC reads as the evening before in Pacific rather than the next day.
// A live row (empty) returns before the zone is loaded: campLocation reads tzdata on every call.
func campDay(value any) string {
	if safeString(value) == "" {
		return ""
	}
	return campDayIn(value, campLocation())
}

// campDayIn is campDay for an explicit zone.
func campDayIn(value any, loc *time.Location) string {
	s := safeString(value)
	if s == "" {
		return ""
	}
	dt, err := types.ParseDateTime(s)
	if err != nil {
		return s
	}
	if dt.IsZero() {
		return ""
	}
	return dt.Time().In(loc).Format("2006-01-02")
}

// resolveMultiSelect handles multi-select fields (non-relation) by joining values
func (r *FieldResolver) resolveMultiSelect(value any) string {
	if value == nil {
		return ""
	}

	var values []string
	switch v := value.(type) {
	case []any:
		for _, item := range v {
			if s := safeString(item); s != "" {
				values = append(values, s)
			}
		}
	case []string:
		values = v
	default:
		return ""
	}

	if len(values) == 0 {
		return ""
	}

	slices.Sort(values)
	return strings.Join(values, ", ")
}

// BuildDataMatrix converts records to a 2D array for Google Sheets
// First row contains headers, subsequent rows contain data
func BuildDataMatrix(
	records []map[string]any,
	columns []ColumnConfig,
	resolver *FieldResolver,
) [][]any {
	// Preallocate: 1 header row + data rows
	data := make([][]any, 0, 1+len(records))

	// Build header row (use index to avoid copying 136-byte struct)
	headers := make([]any, len(columns))
	for i := range columns {
		headers[i] = columns[i].Header
	}
	data = append(data, headers)

	// Build data rows (use index to avoid copying 136-byte struct)
	for _, record := range records {
		row := make([]any, len(columns))
		for i := range columns {
			col := &columns[i]
			// WriteInOverride needs access to full record
			if col.Type == FieldTypeWriteInOverride {
				row[i] = resolver.ResolveWriteInOverride(record, col)
			} else {
				rawValue := record[col.Field]
				row[i] = resolver.ResolveValue(rawValue, col)
			}
		}
		data = append(data, row)
	}

	return data
}

// TableExporter exports PocketBase records to Google Sheets
type TableExporter struct {
	writer        SheetsWriter
	resolver      *FieldResolver
	spreadsheetID string
	year          int
}

// NewTableExporter creates a new TableExporter
func NewTableExporter(writer SheetsWriter, resolver *FieldResolver, spreadsheetID string, year int) *TableExporter {
	return &TableExporter{
		writer:        writer,
		resolver:      resolver,
		spreadsheetID: spreadsheetID,
		year:          year,
	}
}

// Export exports records to a Google Sheet tab
func (e *TableExporter) Export(ctx context.Context, config *ExportConfig, records []map[string]any) error {
	// Get the resolved sheet name
	sheetName := config.GetResolvedSheetName(e.year)

	// Ensure the sheet exists
	if err := e.writer.EnsureSheet(ctx, e.spreadsheetID, sheetName); err != nil {
		return fmt.Errorf("ensuring sheet %s: %w", sheetName, err)
	}

	// Build the data matrix
	data := BuildDataMatrix(records, config.Columns, e.resolver)

	// Clear existing data
	if err := e.writer.ClearSheet(ctx, e.spreadsheetID, sheetName); err != nil {
		// Log but continue - might be a new sheet
		_ = err
	}

	// Write the data
	if err := e.writer.WriteToSheet(ctx, e.spreadsheetID, sheetName, data); err != nil {
		return fmt.Errorf("writing to sheet %s: %w", sheetName, err)
	}

	return nil
}

// =============================================================================
// Multi-Workbook Export Configs (Per-Year Workbooks Feature)
// =============================================================================
// These functions return export configs with human-readable tab names for the
// multi-workbook architecture where each year has its own workbook.
// The year is identified by the workbook itself, not by tab name prefixes.

// GetReadableYearExports returns export configurations for year-scoped tables
// with human-readable tab names (no year prefix).
// Includes person_custom_values and household_custom_values (now exported per-year).
func GetReadableYearExports() []ExportConfig {
	return []ExportConfig{
		// Attendees - links persons to sessions with enrollment status
		{
			Collection: "attendees",
			SheetName:  "Attendees",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "person_id", Header: "Person ID", Type: FieldTypeNumber},
				{
					Field: "person", Header: "First Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "first_name",
				},
				{
					Field: "person", Header: "Last Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "last_name",
				},
				{
					Field: "session", Header: "Session ID", Type: FieldTypeForeignKeyID,
					RelatedCol: "camp_sessions",
				},
				{
					Field: "session", Header: "Session", Type: FieldTypeRelation,
					RelatedCol: "camp_sessions", RelatedField: "name",
				},
				{Field: "enrollment_date", Header: "Enrollment Date", Type: FieldTypeDate},
				{Field: "status", Header: "Status", Type: FieldTypeText},
				// NG-02 = D: a closed season's enrollment CampMinder stopped returning is kept and
				// stamped; empty when live. The tab keeps it, as history, and says so.
				{Field: "retired_at", Header: "No longer in CampMinder since", Type: FieldTypeDate},
			},
		},
		// Persons - demographic info, contact details, tags
		{
			Collection: "persons",
			SheetName:  "Persons",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Person ID", Type: FieldTypeNumber},
				{Field: "first_name", Header: "First Name", Type: FieldTypeText},
				{Field: "last_name", Header: "Last Name", Type: FieldTypeText},
				{Field: "preferred_name", Header: "Preferred Name", Type: FieldTypeText},
				{Field: "birthdate", Header: "Birthdate", Type: FieldTypeText},
				{Field: "age", Header: "Age", Type: FieldTypeNumber},
				{Field: "grade", Header: "Grade", Type: FieldTypeNumber},
				// kindred#2779: the number is -1..-4 below K and 0 for both K and
				// "no grade"; the name is what tells them apart.
				{Field: "grade_name", Header: "Grade Name", Type: FieldTypeText},
				{Field: "gender", Header: "Gender", Type: FieldTypeText},
				{
					Field: "gender_identity_name", Header: "Gender Identity",
					Type: FieldTypeWriteInOverride, WriteInField: "gender_identity_write_in",
				},
				{
					Field: "gender_pronoun_name", Header: "Gender Pronoun",
					Type: FieldTypeWriteInOverride, WriteInField: "gender_pronoun_write_in",
				},
				{Field: "school", Header: "School", Type: FieldTypeText},
				{Field: "years_at_camp", Header: "Years at Camp", Type: FieldTypeNumber},
				{Field: "last_year_attended", Header: "Last Year Attended", Type: FieldTypeNumber},
				{Field: "division", Header: "Division ID", Type: FieldTypeForeignKeyID, RelatedCol: "divisions"},
				{Field: "division", Header: "Division", Type: FieldTypeRelation, RelatedCol: "divisions", RelatedField: "name"},
				{Field: "household_id", Header: "Household ID", Type: FieldTypeNumber},
				{Field: "lead_date", Header: "Lead Date", Type: FieldTypeText},
				{Field: "is_camper", Header: "Is Camper", Type: FieldTypeBool},
				{Field: "tshirt_size", Header: "T-Shirt Size", Type: FieldTypeText},
				{Field: "tags", Header: "Tags", Type: FieldTypeMultiRelation, RelatedCol: "person_tag_defs", RelatedField: "name"},
				// OD-08 = (a): a row CampMinder stopped returning is kept and stamped; empty when live.
				{Field: "retired_at", Header: "No longer in CampMinder since", Type: FieldTypeCampDay},
			},
		},
		// Sessions - session definitions
		{
			Collection: "camp_sessions",
			SheetName:  "Sessions",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Session ID", Type: FieldTypeNumber},
				{Field: "name", Header: "Name", Type: FieldTypeText},
				{Field: "description", Header: "Description", Type: FieldTypeText},
				{Field: "session_type", Header: "Type", Type: FieldTypeText},
				{Field: "start_date", Header: "Start Date", Type: FieldTypeDate},
				{Field: "end_date", Header: "End Date", Type: FieldTypeDate},
				{Field: "is_active", Header: "Is Active", Type: FieldTypeBool},
				{Field: "parent_id", Header: "Parent ID", Type: FieldTypeNumber},
				{Field: "parent_id", Header: "Parent Session", Type: FieldTypeCMIDLookup, RelatedCol: "camp_sessions"},
				{Field: "is_day", Header: "Is Day", Type: FieldTypeBool},
				{Field: "is_residential", Header: "Is Residential", Type: FieldTypeBool},
				{Field: "is_for_children", Header: "Is For Children", Type: FieldTypeBool},
				{Field: "is_for_adults", Header: "Is For Adults", Type: FieldTypeBool},
				{Field: "start_grade_id", Header: "Start Grade", Type: FieldTypeNumber},
				{Field: "end_grade_id", Header: "End Grade", Type: FieldTypeNumber},
				{
					Field: "session_group", Header: "Session Group ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "session_groups",
				},
				{
					Field: "session_group", Header: "Session Group", Type: FieldTypeRelation,
					RelatedCol: "session_groups", RelatedField: "name",
				},
				// OD-08 = (a): a row CampMinder stopped returning is kept and stamped; empty when live.
				{Field: "retired_at", Header: "No longer in CampMinder since", Type: FieldTypeCampDay},
			},
		},
		// Staff - staff records with positions, assignments, dates
		{
			Collection: "staff",
			SheetName:  "Staff",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{
					Field: "person", Header: "Person ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "persons",
				},
				{
					Field: "person", Header: "First Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "first_name",
				},
				{
					Field: "person", Header: "Last Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "last_name",
				},
				{Field: "status", Header: "Status", Type: FieldTypeText},
				{
					Field: "position1", Header: "Position 1", Type: FieldTypeRelation,
					RelatedCol: "staff_positions", RelatedField: "name",
				},
				{
					Field: "position1", Header: "Position 1 Program Area",
					Type: FieldTypeDoubleFKResolve, RelatedCol: "staff_positions",
					IntermediateCol: "staff_program_areas", IntermediateLink: "program_area",
				},
				{
					Field: "position2", Header: "Position 2", Type: FieldTypeRelation,
					RelatedCol: "staff_positions", RelatedField: "name",
				},
				{
					Field: "position2", Header: "Position 2 Program Area",
					Type: FieldTypeDoubleFKResolve, RelatedCol: "staff_positions",
					IntermediateCol: "staff_program_areas", IntermediateLink: "program_area",
				},
				{
					Field: "organizational_category", Header: "Org Category",
					Type: FieldTypeRelation, RelatedCol: "staff_org_categories", RelatedField: "name",
				},
				{Field: "division", Header: "Division ID", Type: FieldTypeForeignKeyID, RelatedCol: "divisions"},
				{Field: "division", Header: "Division", Type: FieldTypeRelation, RelatedCol: "divisions", RelatedField: "name"},
				{Field: "bunks", Header: "Bunks", Type: FieldTypeMultiRelation, RelatedCol: "bunks", RelatedField: "name"},
				{Field: "bunk_staff", Header: "Bunk Staff", Type: FieldTypeBool},
				{Field: "years", Header: "Years", Type: FieldTypeNumber},
				{Field: "international", Header: "International", Type: FieldTypeText},
				{Field: "salary", Header: "Salary", Type: FieldTypeNumber},
				{Field: "hire_date", Header: "Hire Date", Type: FieldTypeDate},
				{Field: "employment_start_date", Header: "Employment Start", Type: FieldTypeDate},
				{Field: "employment_end_date", Header: "Employment End", Type: FieldTypeDate},
				{Field: "contract_in_date", Header: "Contract In", Type: FieldTypeDate},
				{Field: "contract_out_date", Header: "Contract Out", Type: FieldTypeDate},
				{Field: "contract_due_date", Header: "Contract Due", Type: FieldTypeDate},
			},
		},
		// Bunk Assignments - camper to bunk assignments
		{
			Collection: "bunk_assignments",
			SheetName:  "Bunk Assignments",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Assignment ID", Type: FieldTypeNumber},
				{Field: "person", Header: "Person ID", Type: FieldTypeForeignKeyID, RelatedCol: "persons"},
				{Field: "person", Header: "Person", Type: FieldTypeRelation, RelatedCol: "persons", RelatedField: "name"},
				{Field: "session", Header: "Session ID", Type: FieldTypeForeignKeyID, RelatedCol: "camp_sessions"},
				{Field: "session", Header: "Session", Type: FieldTypeRelation, RelatedCol: "camp_sessions", RelatedField: "name"},
				{Field: "bunk", Header: "Bunk ID", Type: FieldTypeForeignKeyID, RelatedCol: "bunks"},
				{Field: "bunk", Header: "Bunk", Type: FieldTypeRelation, RelatedCol: "bunks", RelatedField: "name"},
			},
		},
		// Financial Transactions - comprehensive export
		{
			Collection: "financial_transactions",
			SheetName:  "Financial Transactions",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Transaction ID", Type: FieldTypeNumber},
				{Field: "transaction_number", Header: "Transaction Number", Type: FieldTypeNumber},
				{Field: "post_date", Header: "Post Date", Type: FieldTypeMountainInstant},
				{Field: "effective_date", Header: "Effective Date", Type: FieldTypeDate},
				{Field: "service_start_date", Header: "Service Start", Type: FieldTypeDate},
				{Field: "service_end_date", Header: "Service End", Type: FieldTypeDate},
				{Field: "is_reversed", Header: "Is Reversed", Type: FieldTypeBool},
				{Field: "reversal_date", Header: "Reversal Date", Type: FieldTypeMountainInstant},
				{
					Field: "financial_category", Header: "Category ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "financial_categories",
				},
				{
					Field: "financial_category", Header: "Category", Type: FieldTypeRelation,
					RelatedCol: "financial_categories", RelatedField: "name",
				},
				{Field: "description", Header: "Description", Type: FieldTypeText},
				{Field: "transaction_note", Header: "Transaction Note", Type: FieldTypeText},
				{Field: "gl_account_note", Header: "GL Account Note", Type: FieldTypeText},
				{Field: "quantity", Header: "Quantity", Type: FieldTypeNumber},
				{Field: "unit_amount", Header: "Unit Amount", Type: FieldTypeNumber},
				{Field: "amount", Header: "Amount", Type: FieldTypeNumber},
				{Field: "recognition_gl_account_id", Header: "Recognition GL Account", Type: FieldTypeText},
				{Field: "deferral_gl_account_id", Header: "Deferral GL Account", Type: FieldTypeText},
				{
					Field: "payment_method", Header: "Payment Method ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "payment_methods",
				},
				{
					Field: "payment_method", Header: "Payment Method", Type: FieldTypeRelation,
					RelatedCol: "payment_methods", RelatedField: "name",
				},
				{
					Field: "session", Header: "Session ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "camp_sessions",
				},
				{
					Field: "session", Header: "Session", Type: FieldTypeRelation,
					RelatedCol: "camp_sessions", RelatedField: "name",
				},
				{
					Field: "session_group", Header: "Session Group ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "session_groups",
				},
				{
					Field: "session_group", Header: "Session Group", Type: FieldTypeRelation,
					RelatedCol: "session_groups", RelatedField: "name",
				},
				{
					Field: "division", Header: "Division ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "divisions",
				},
				{
					Field: "division", Header: "Division", Type: FieldTypeRelation,
					RelatedCol: "divisions", RelatedField: "name",
				},
				{
					Field: "person", Header: "Person ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "persons",
				},
				{
					Field: "person", Header: "Person First Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "first_name",
				},
				{
					Field: "person", Header: "Person Last Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "last_name",
				},
				{
					Field: "household", Header: "Household ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "households",
				},
				{
					Field: "household", Header: "Household", Type: FieldTypeRelation,
					RelatedCol: "households", RelatedField: "mailing_title",
				},
			},
		},
		// Bunks - cabin definitions
		{
			Collection: "bunks",
			SheetName:  "Bunks",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Bunk ID", Type: FieldTypeNumber},
				{Field: "name", Header: "Name", Type: FieldTypeText},
				{Field: "gender", Header: "Gender", Type: FieldTypeText},
				{Field: "is_active", Header: "Is Active", Type: FieldTypeBool},
				{Field: "area_id", Header: "Area ID", Type: FieldTypeNumber},
			},
		},
		// Households - family/household info
		{
			Collection: "households",
			SheetName:  "Households",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Household ID", Type: FieldTypeNumber},
				{Field: "mailing_title", Header: "Mailing Title", Type: FieldTypeText},
				// OD-08 = (a): a row CampMinder stopped returning is kept and stamped; empty when live.
				{Field: "retired_at", Header: "No longer in CampMinder since", Type: FieldTypeCampDay},
			},
		},
		// Session Groups - session groupings
		{
			Collection: "session_groups",
			SheetName:  "Session Groups",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Session Group ID", Type: FieldTypeNumber},
				{Field: "name", Header: "Name", Type: FieldTypeText},
				{Field: "description", Header: "Description", Type: FieldTypeText},
				{Field: "is_active", Header: "Is Active", Type: FieldTypeBool},
			},
		},
		// Staff Skills - derived table extracting Skills- fields from person_custom_values
		{
			Collection: "staff_skills",
			SheetName:  "Staff Skills",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "first_name", Header: "First Name", Type: FieldTypeText},
				{Field: "last_name", Header: "Last Name", Type: FieldTypeText},
				{Field: "skill_name", Header: "Skill", Type: FieldTypeText},
				{Field: "is_intermediate", Header: "Int.", Type: FieldTypeBool},
				{Field: "is_experienced", Header: "Exp.", Type: FieldTypeBool},
				{Field: "can_teach", Header: "Teach", Type: FieldTypeBool},
				{Field: "is_certified", Header: "Cert.", Type: FieldTypeBool},
				{Field: "raw_value", Header: "Raw Value", Type: FieldTypeText},
			},
		},
		// Financial Aid Applications - derived table extracting FA- fields from person_custom_values
		{
			Collection: "financial_aid_applications",
			SheetName:  "FA Applications",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "person_id", Header: "Person ID", Type: FieldTypeNumber},
				{
					Field: "person", Header: "First Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "first_name",
				},
				{
					Field: "person", Header: "Last Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "last_name",
				},
				{Field: "camper_name", Header: "Camper Name", Type: FieldTypeText},
				{Field: "interest_expressed", Header: "Interest", Type: FieldTypeBool},
				{Field: "contact_first_name", Header: "Contact First", Type: FieldTypeText},
				{Field: "contact_last_name", Header: "Contact Last", Type: FieldTypeText},
				{Field: "contact_email", Header: "Contact Email", Type: FieldTypeText},
				{Field: "contact_city", Header: "City", Type: FieldTypeText},
				{Field: "contact_state", Header: "State", Type: FieldTypeText},
				{Field: "summer_program", Header: "Summer Program", Type: FieldTypeText},
				{Field: "summer_amount_requested", Header: "Summer Amt Req", Type: FieldTypeNumber},
				{Field: "fc_program", Header: "FC Program", Type: FieldTypeText},
				{Field: "fc_amount_requested", Header: "FC Amt Req", Type: FieldTypeNumber},
				{Field: "tbm_program", Header: "TBM Program", Type: FieldTypeText},
				{Field: "tbm_amount_requested", Header: "TBM Amt Req", Type: FieldTypeNumber},
				{Field: "registration_request_amount", Header: "Registration Request Amt", Type: FieldTypeNumber},
				{Field: "total_gross_income", Header: "Gross Income", Type: FieldTypeNumber},
				{Field: "num_children", Header: "# Children", Type: FieldTypeNumber},
				{Field: "single_parent", Header: "Single Parent", Type: FieldTypeBool},
				{Field: "applicant_signature", Header: "Signature", Type: FieldTypeText},
			},
		},
		// Person Custom Values - custom field values for persons (now exported with per-year workbooks)
		{
			Collection: "person_custom_values",
			SheetName:  "Person Custom Values",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "person_id", Header: "Person ID", Type: FieldTypeNumber},
				{
					Field: "person", Header: "First Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "first_name",
				},
				{
					Field: "person", Header: "Last Name", Type: FieldTypeNestedField,
					RelatedCol: "persons", NestedField: "last_name",
				},
				{
					Field: "field_definition", Header: "Field Name", Type: FieldTypeRelation,
					RelatedCol: "custom_field_defs", RelatedField: "name",
				},
				{Field: "value", Header: "Value", Type: FieldTypeText},
			},
		},
		// Household Custom Values - custom field values for households (now exported with per-year workbooks)
		{
			Collection: "household_custom_values",
			SheetName:  "Household Custom Values",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "household_id", Header: "Household ID", Type: FieldTypeNumber},
				{
					Field: "household", Header: "Household", Type: FieldTypeRelation,
					RelatedCol: "households", RelatedField: "mailing_title",
				},
				{
					Field: "field_definition", Header: "Field Name", Type: FieldTypeRelation,
					RelatedCol: "custom_field_defs", RelatedField: "name",
				},
				{Field: "value", Header: "Value", Type: FieldTypeText},
			},
		},
		// Household Demographics - HH- fields from custom values, one row per
		// (household, person, year). Person ID is not decoration: since
		// kindred#2260 a household contributes one row per camper who answered,
		// so a sheet without it reads as duplicated households. Person ID 0 is
		// the household-level row carrying the _family columns.
		//
		// Person ID rather than the camper's name is a readability choice, not a
		// privacy control, and an earlier version of this comment claimed
		// otherwise. It argued that omitting the name kept the attribution
		// behind "a gate that already exists" -- but the Persons sheet in THIS
		// workbook maps the same "Person ID" header to first_name/last_name, so
		// the two are one lookup apart for anyone already holding the file.
		// There is no gate. Owner ruling 2026-08-13: the export's contents are
		// not a concern here, because the staff who can pull this workbook can
		// already read the same answers in CampMinder directly. Do not
		// reintroduce a privacy rationale for this column without revisiting
		// that ruling.
		{
			Collection: "household_demographics",
			SheetName:  "Household Demographics",
			IsGlobal:   false,
			Columns: []ColumnConfig{
				{Field: "household", Header: "Household ID", Type: FieldTypeForeignKeyID, RelatedCol: "households"},
				{
					Field: "household", Header: "Household", Type: FieldTypeRelation,
					RelatedCol: "households", RelatedField: "mailing_title",
				},
				{Field: "person_id", Header: "Person ID", Type: FieldTypeNumber},
				{Field: "year", Header: "Year", Type: FieldTypeNumber},
				// Family description
				{Field: "family_description", Header: "Family Description", Type: FieldTypeText},
				{Field: "family_description_other", Header: "Family Description Other", Type: FieldTypeText},
				// Jewish identity
				{Field: "jewish_affiliation", Header: "Jewish Affiliation", Type: FieldTypeText},
				{Field: "jewish_affiliation_other", Header: "Jewish Affiliation Other", Type: FieldTypeText},
				{Field: "jewish_identities", Header: "Jewish Identities", Type: FieldTypeText},
				// Congregation - summer vs family camp
				{Field: "congregation_summer", Header: "Congregation (Summer)", Type: FieldTypeText},
				{Field: "congregation_family", Header: "Congregation (Family)", Type: FieldTypeText},
				// JCC - summer vs family camp
				{Field: "jcc_summer", Header: "JCC (Summer)", Type: FieldTypeText},
				{Field: "jcc_family", Header: "JCC (Family)", Type: FieldTypeText},
				// Demographics
				{Field: "military_family", Header: "Military Family", Type: FieldTypeBool},
				{Field: "parent_immigrant", Header: "Parent Immigrant", Type: FieldTypeBool},
				{Field: "parent_immigrant_origin", Header: "Parent Origin Country", Type: FieldTypeText},
				// Custody - summer vs family camp
				{Field: "custody_summer", Header: "Custody (Summer)", Type: FieldTypeText},
				{Field: "custody_family", Header: "Custody (Family)", Type: FieldTypeText},
				{Field: "has_custody_considerations", Header: "Has Custody Considerations", Type: FieldTypeBool},
				// Away during camp
				{Field: "away_during_camp", Header: "Away During Camp", Type: FieldTypeBool},
				{Field: "away_location", Header: "Away Location", Type: FieldTypeText},
				{Field: "away_phone", Header: "Away Phone", Type: FieldTypeText},
				{Field: "away_from_date", Header: "Away From Date", Type: FieldTypeText},
				{Field: "away_return_date", Header: "Away Return Date", Type: FieldTypeText},
				// Metadata
				{Field: "form_filler", Header: "Form Filler", Type: FieldTypeText},
				{Field: "board_member", Header: "Board Member", Type: FieldTypeBool},
			},
		},
	}
}

// GetReadableGlobalExports returns export configurations for global tables
// with human-readable tab names (no g- prefix).
func GetReadableGlobalExports() []ExportConfig {
	return []ExportConfig{
		{
			Collection: "person_tag_defs",
			SheetName:  "Tag Definitions",
			IsGlobal:   true,
			Columns: []ColumnConfig{
				{Field: "name", Header: "Tag Name", Type: FieldTypeText},
				{Field: "is_seasonal", Header: "Seasonal", Type: FieldTypeBool},
				{Field: "is_hidden", Header: "Hidden", Type: FieldTypeBool},
			},
		},
		{
			Collection: "custom_field_defs",
			SheetName:  "Custom Field Definitions",
			IsGlobal:   true,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Field ID", Type: FieldTypeNumber},
				{Field: "name", Header: "Name", Type: FieldTypeText},
				{Field: "data_type", Header: "Data Type", Type: FieldTypeText},
				{Field: "partition", Header: "Entity Types", Type: FieldTypeMultiSelect},
				{Field: "is_seasonal", Header: "Seasonal", Type: FieldTypeBool},
				{Field: "is_array", Header: "Is Array", Type: FieldTypeBool},
				{Field: "is_active", Header: "Active", Type: FieldTypeBool},
			},
		},
		{
			Collection: "financial_categories",
			SheetName:  "Financial Categories",
			IsGlobal:   true,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Category ID", Type: FieldTypeNumber},
				{Field: "name", Header: "Name", Type: FieldTypeText},
				{Field: "is_archived", Header: "Archived", Type: FieldTypeBool},
			},
		},
		{
			Collection: "divisions",
			SheetName:  "Divisions",
			IsGlobal:   true,
			Columns: []ColumnConfig{
				{Field: "cm_id", Header: "Division ID", Type: FieldTypeNumber},
				{Field: "name", Header: "Name", Type: FieldTypeText},
				{
					Field: "parent_division", Header: "Parent Division ID",
					Type: FieldTypeForeignKeyID, RelatedCol: "divisions",
				},
				{
					Field: "parent_division", Header: "Parent Division", Type: FieldTypeRelation,
					RelatedCol: "divisions", RelatedField: "name",
				},
			},
		},
	}
}

// GetReadableYearExportSheetNames returns all sheet tab names for year exports
// (no year placeholder resolution needed - names are static)
func GetReadableYearExportSheetNames() []string {
	configs := GetReadableYearExports()
	names := make([]string, len(configs))
	for i, config := range configs {
		names[i] = config.SheetName
	}
	return names
}

// GetReadableGlobalExportSheetNames returns all sheet tab names for global exports
func GetReadableGlobalExportSheetNames() []string {
	configs := GetReadableGlobalExports()
	names := make([]string, len(configs))
	for i, config := range configs {
		names[i] = config.SheetName
	}
	return names
}
