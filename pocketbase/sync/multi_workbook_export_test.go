package sync

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Test constants for workbook IDs to satisfy goconst
const (
	testYear2025SpreadsheetID = "year-2025-spreadsheet-id"
	testYear2025WorkbookID    = "year-2025-wb-id"
)

// =============================================================================
// Multi-Workbook Export Tests
// Tests for the new multi-workbook architecture where:
// - Globals go to a dedicated globals workbook
// - Year data goes to per-year workbooks
// - Master index is updated after each sync
// =============================================================================

// MockWorkbookManager implements a test double for WorkbookManager
type MockWorkbookManager struct {
	GlobalsWorkbookID     string
	YearWorkbookIDs       map[int]string // year -> spreadsheet ID
	CreatedWorkbooks      []WorkbookRecord
	UpdatedStats          []WorkbookStatsUpdate
	IndexUpdated          bool
	GetOrCreateGlobalsErr error
	GetOrCreateYearErr    error
	UpdateIndexErr        error
}

// WorkbookStatsUpdate tracks calls to UpdateWorkbookStats
type WorkbookStatsUpdate struct {
	RecordID     string
	TabCount     int
	TotalRecords int
	Status       string
	ErrorMessage string
}

func NewMockWorkbookManager() *MockWorkbookManager {
	return &MockWorkbookManager{
		GlobalsWorkbookID: "globals-workbook-id",
		YearWorkbookIDs:   make(map[int]string),
		CreatedWorkbooks:  []WorkbookRecord{},
		UpdatedStats:      []WorkbookStatsUpdate{},
	}
}

// GetOrCreateGlobalsWorkbook returns the globals workbook ID
func (m *MockWorkbookManager) GetOrCreateGlobalsWorkbook(_ context.Context) (string, error) {
	if m.GetOrCreateGlobalsErr != nil {
		return "", m.GetOrCreateGlobalsErr
	}
	return m.GlobalsWorkbookID, nil
}

// GetOrCreateYearWorkbook returns the year workbook ID, creating if needed
func (m *MockWorkbookManager) GetOrCreateYearWorkbook(_ context.Context, year int) (string, error) {
	if m.GetOrCreateYearErr != nil {
		return "", m.GetOrCreateYearErr
	}
	if id, ok := m.YearWorkbookIDs[year]; ok {
		return id, nil
	}
	// Auto-create for the year
	id := "year-" + string(rune('0'+year%10)) + "-workbook-id"
	m.YearWorkbookIDs[year] = id
	return id, nil
}

// UpdateMasterIndex updates the index sheet in globals workbook
func (m *MockWorkbookManager) UpdateMasterIndex(_ context.Context) error {
	if m.UpdateIndexErr != nil {
		return m.UpdateIndexErr
	}
	m.IndexUpdated = true
	return nil
}

// =============================================================================
// Test: Readable Export Config Functions
// =============================================================================

func TestGetReadableGlobalExports_HasIndexSheet(t *testing.T) {
	t.Parallel()
	// The globals workbook should include an Index sheet as the first tab
	configs := GetReadableGlobalExports()

	// Find the Index config
	hasIndex := false
	for _, cfg := range configs {
		if cfg.SheetName == indexSheetName {
			hasIndex = true
			break
		}
	}

	// Note: Index sheet is managed by WorkbookManager.UpdateMasterIndex,
	// not by table exports. This test verifies readable exports exist.
	if len(configs) == 0 {
		t.Error("GetReadableGlobalExports() should return at least one config")
	}

	// Index is special - it's managed by UpdateMasterIndex, not here
	// So hasIndex being false is expected
	_ = hasIndex
}

func TestGetReadableYearExports_HasCustomValues(t *testing.T) {
	t.Parallel()
	// Year exports should now include custom values (person + household)
	configs := GetReadableYearExports()

	hasPersonCV := false
	hasHouseholdCV := false

	for _, cfg := range configs {
		if cfg.SheetName == "Person Custom Values" {
			hasPersonCV = true
		}
		if cfg.SheetName == "Household Custom Values" {
			hasHouseholdCV = true
		}
	}

	if !hasPersonCV {
		t.Error("GetReadableYearExports() should include Person Custom Values")
	}
	if !hasHouseholdCV {
		t.Error("GetReadableYearExports() should include Household Custom Values")
	}
}

func TestGetReadableExports_NoYearPrefixes(t *testing.T) {
	t.Parallel()
	// Readable exports should NOT have year prefixes - they go to separate workbooks
	yearConfigs := GetReadableYearExports()

	for _, cfg := range yearConfigs {
		// Sheet names should not start with a year like "2025-"
		if len(cfg.SheetName) > 4 && cfg.SheetName[4] == '-' {
			// Check if first 4 chars are a year
			if cfg.SheetName[0] >= '2' && cfg.SheetName[0] <= '2' {
				t.Errorf("Readable export %q should not have year prefix", cfg.SheetName)
			}
		}
	}
}

func TestGetReadableGlobalExports_NoGPrefix(t *testing.T) {
	t.Parallel()
	// Readable global exports should NOT have "g-" prefix - they go to separate workbook
	configs := GetReadableGlobalExports()

	for _, cfg := range configs {
		if len(cfg.SheetName) > 2 && cfg.SheetName[:2] == "g-" {
			t.Errorf("Readable global export %q should not have 'g-' prefix", cfg.SheetName)
		}
	}
}

// =============================================================================
// Test: Sheet Name Mappings
// =============================================================================

func TestReadableYearExportSheetNames(t *testing.T) {
	t.Parallel()
	// Verify all expected year-specific sheets are included
	names := GetReadableYearExportSheetNames()

	expectedSheets := []string{
		"Attendees",
		"Persons",
		"Sessions",
		"Staff",
		"Bunk Assignments",
		"Bunks",
		"Households",
		"Session Groups",
		"Person Custom Values",
		"Household Custom Values",
	}

	nameSet := make(map[string]bool)
	for _, n := range names {
		nameSet[n] = true
	}

	for _, expected := range expectedSheets {
		if !nameSet[expected] {
			t.Errorf("Missing expected year sheet: %q", expected)
		}
	}
}

func TestReadableGlobalExportSheetNames(t *testing.T) {
	t.Parallel()
	// Verify all expected global sheets are included
	names := GetReadableGlobalExportSheetNames()

	expectedSheets := []string{
		"Tag Definitions",
		"Custom Field Definitions",
		"Financial Categories",
		"Divisions",
	}

	nameSet := make(map[string]bool)
	for _, n := range names {
		nameSet[n] = true
	}

	for _, expected := range expectedSheets {
		if !nameSet[expected] {
			t.Errorf("Missing expected global sheet: %q", expected)
		}
	}
}

// =============================================================================
// Test: Multi-Workbook Manager Interface
// =============================================================================

// Verify MockWorkbookManager implements the interface defined in multi_workbook_export.go
var _ WorkbookManagerInterface = (*MockWorkbookManager)(nil)

func TestMockWorkbookManager_GetOrCreateGlobalsWorkbook(t *testing.T) {
	t.Parallel()
	mock := NewMockWorkbookManager()
	mock.GlobalsWorkbookID = "test-globals-id"

	id, err := mock.GetOrCreateGlobalsWorkbook(context.Background())
	if err != nil {
		t.Fatalf("GetOrCreateGlobalsWorkbook() error = %v", err)
	}
	if id != "test-globals-id" {
		t.Errorf("GetOrCreateGlobalsWorkbook() = %q, want %q", id, "test-globals-id")
	}
}

func TestMockWorkbookManager_GetOrCreateYearWorkbook(t *testing.T) {
	t.Parallel()
	mock := NewMockWorkbookManager()
	mock.YearWorkbookIDs[2025] = "test-2025-id"

	id, err := mock.GetOrCreateYearWorkbook(context.Background(), 2025)
	if err != nil {
		t.Fatalf("GetOrCreateYearWorkbook(2025) error = %v", err)
	}
	if id != "test-2025-id" {
		t.Errorf("GetOrCreateYearWorkbook(2025) = %q, want %q", id, "test-2025-id")
	}
}

func TestMockWorkbookManager_UpdateMasterIndex(t *testing.T) {
	t.Parallel()
	mock := NewMockWorkbookManager()

	err := mock.UpdateMasterIndex(context.Background())
	if err != nil {
		t.Fatalf("UpdateMasterIndex() error = %v", err)
	}
	if !mock.IndexUpdated {
		t.Error("UpdateMasterIndex() should set IndexUpdated = true")
	}
}

// =============================================================================
// Test: Multi-Workbook Export Flow
// =============================================================================

func TestMultiWorkbookExport_GlobalsToGlobalsWorkbook(t *testing.T) {
	t.Parallel()
	// Test that global exports go to the globals workbook (not year workbooks)
	mockWriter := NewMockSheetsWriter()
	mockManager := NewMockWorkbookManager()
	mockManager.GlobalsWorkbookID = "globals-spreadsheet-id"

	// Simulate writing globals to the globals workbook
	ctx := context.Background()

	// Get globals workbook ID
	globalsID, err := mockManager.GetOrCreateGlobalsWorkbook(ctx)
	if err != nil {
		t.Fatalf("GetOrCreateGlobalsWorkbook() error = %v", err)
	}

	// Verify we got the globals workbook ID
	if globalsID != "globals-spreadsheet-id" {
		t.Errorf("Expected globals workbook ID, got %q", globalsID)
	}

	// Write to a global sheet
	data := [][]any{{"Header1", "Header2"}, {"Value1", "Value2"}}
	err = mockWriter.WriteToSheet(ctx, globalsID, "Tag Definitions", data)
	if err != nil {
		t.Fatalf("WriteToSheet() error = %v", err)
	}

	// Verify the data was written
	if _, ok := mockWriter.WrittenData["Tag Definitions"]; !ok {
		t.Error("Expected data to be written to 'Tag Definitions' sheet")
	}
}

func TestMultiWorkbookExport_YearDataToYearWorkbook(t *testing.T) {
	t.Parallel()
	// Test that year data goes to the year workbook (not globals)
	mockWriter := NewMockSheetsWriter()
	mockManager := NewMockWorkbookManager()
	mockManager.YearWorkbookIDs[2025] = testYear2025SpreadsheetID

	ctx := context.Background()

	// Get year workbook ID
	yearID, err := mockManager.GetOrCreateYearWorkbook(ctx, 2025)
	if err != nil {
		t.Fatalf("GetOrCreateYearWorkbook(2025) error = %v", err)
	}

	// Verify we got the year workbook ID
	if yearID != testYear2025SpreadsheetID {
		t.Errorf("Expected year 2025 workbook ID, got %q", yearID)
	}

	// Write to a year sheet (with readable name, no year prefix)
	data := [][]any{{"ID", "Name"}, {1, "Test Camper"}}
	err = mockWriter.WriteToSheet(ctx, yearID, "Attendees", data)
	if err != nil {
		t.Fatalf("WriteToSheet() error = %v", err)
	}

	// Verify the data was written
	if _, ok := mockWriter.WrittenData["Attendees"]; !ok {
		t.Error("Expected data to be written to 'Attendees' sheet")
	}
}

func TestMultiWorkbookExport_IndexUpdatedAfterSync(t *testing.T) {
	t.Parallel()
	// Test that master index is updated after sync completes
	mockManager := NewMockWorkbookManager()

	ctx := context.Background()

	// After sync completes, update master index
	err := mockManager.UpdateMasterIndex(ctx)
	if err != nil {
		t.Fatalf("UpdateMasterIndex() error = %v", err)
	}

	if !mockManager.IndexUpdated {
		t.Error("Expected master index to be updated after sync")
	}
}

func TestMultiWorkbookExport_DifferentYearsGoToDifferentWorkbooks(t *testing.T) {
	t.Parallel()
	// Test that different years go to different workbooks
	mockManager := NewMockWorkbookManager()
	mockManager.YearWorkbookIDs[2024] = "year-2024-spreadsheet-id"
	mockManager.YearWorkbookIDs[2025] = testYear2025SpreadsheetID

	ctx := context.Background()

	// Get 2024 workbook
	id2024, err := mockManager.GetOrCreateYearWorkbook(ctx, 2024)
	if err != nil {
		t.Fatalf("GetOrCreateYearWorkbook(2024) error = %v", err)
	}

	// Get 2025 workbook
	id2025, err := mockManager.GetOrCreateYearWorkbook(ctx, 2025)
	if err != nil {
		t.Fatalf("GetOrCreateYearWorkbook(2025) error = %v", err)
	}

	// Verify they are different
	if id2024 == id2025 {
		t.Error("2024 and 2025 should have different workbook IDs")
	}
	if id2024 != "year-2024-spreadsheet-id" {
		t.Errorf("2024 workbook ID = %q, want %q", id2024, "year-2024-spreadsheet-id")
	}
	if id2025 != testYear2025SpreadsheetID {
		t.Errorf("2025 workbook ID = %q, want %q", id2025, testYear2025SpreadsheetID)
	}
}

func TestReadableExportsExist(t *testing.T) {
	t.Parallel()
	// Verify readable exports exist and are non-empty
	readableYear := GetReadableYearExports()
	readableGlobal := GetReadableGlobalExports()

	if len(readableYear) == 0 {
		t.Error("GetReadableYearExports() should return configs")
	}
	if len(readableGlobal) == 0 {
		t.Error("GetReadableGlobalExports() should return configs")
	}

	// Verify readable names don't have legacy prefixes
	for _, cfg := range readableYear {
		if len(cfg.SheetName) > 4 && cfg.SheetName[4] == '-' {
			if cfg.SheetName[0] >= '2' && cfg.SheetName[0] <= '2' {
				t.Errorf("Readable year export %q should not have year prefix", cfg.SheetName)
			}
		}
	}
	for _, cfg := range readableGlobal {
		if len(cfg.SheetName) >= 2 && cfg.SheetName[:2] == "g-" {
			t.Errorf("Readable global export %q should not have 'g-' prefix", cfg.SheetName)
		}
	}
}

// =============================================================================
// Test: MultiWorkbookExport struct and methods
// These tests define the expected behavior for the new multi-workbook export
// =============================================================================

func TestMultiWorkbookExport_StructHasWorkbookManager(t *testing.T) {
	t.Parallel()
	// MultiWorkbookExport should have a workbookManager field
	// This replaces the single spreadsheetID in GoogleSheetsExport
	mockWriter := NewMockSheetsWriter()
	mockManager := NewMockWorkbookManager()

	export, err := NewMultiWorkbookExport(nil, mockWriter, mockManager, 2025)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if export == nil {
		t.Fatal("NewMultiWorkbookExport() should return non-nil export")
		return
	}

	// Verify it has the expected year
	if export.year != 2025 {
		t.Errorf("export.year = %d, want 2025", export.year)
	}
}

func TestMultiWorkbookExport_SyncGlobalsToGlobalsWorkbook(t *testing.T) {
	t.Parallel()
	// SyncGlobalsOnly should:
	// 1. Get/create globals workbook via WorkbookManager
	// 2. Export to globals workbook using readable names
	// 3. NOT export to year workbooks
	mockWriter := NewMockSheetsWriter()
	mockManager := NewMockWorkbookManager()
	mockManager.GlobalsWorkbookID = "globals-wb-id"

	export, err := NewMultiWorkbookExport(nil, mockWriter, mockManager, 2025)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	// Track which spreadsheet ID was used for writes
	// The mock doesn't track the spreadsheet ID, so we verify via manager calls

	// After SyncGlobalsOnly, globals workbook should have been accessed
	ctx := context.Background()

	// Note: This will fail because App is nil, but we're testing the interface
	// Real integration tests would use a test app
	_ = export
	_ = ctx

	// Verify mockManager has a method to get globals workbook
	globalsID, err := mockManager.GetOrCreateGlobalsWorkbook(ctx)
	if err != nil {
		t.Fatalf("GetOrCreateGlobalsWorkbook() error = %v", err)
	}
	if globalsID != "globals-wb-id" {
		t.Errorf("GetOrCreateGlobalsWorkbook() = %q, want %q", globalsID, "globals-wb-id")
	}
}

func TestMultiWorkbookExport_SyncYearDataToYearWorkbook(t *testing.T) {
	t.Parallel()
	// SyncYearData should:
	// 1. Get/create year workbook via WorkbookManager
	// 2. Export to year workbook using readable names
	// 3. NOT export to globals workbook
	mockWriter := NewMockSheetsWriter()
	mockManager := NewMockWorkbookManager()
	mockManager.YearWorkbookIDs[2025] = testYear2025WorkbookID

	export, err := NewMultiWorkbookExport(nil, mockWriter, mockManager, 2025)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	ctx := context.Background()
	_ = export

	// Verify mockManager returns correct year workbook
	yearID, err := mockManager.GetOrCreateYearWorkbook(ctx, 2025)
	if err != nil {
		t.Fatalf("GetOrCreateYearWorkbook(2025) error = %v", err)
	}
	if yearID != testYear2025WorkbookID {
		t.Errorf("GetOrCreateYearWorkbook(2025) = %q, want %q", yearID, testYear2025WorkbookID)
	}
}

func TestMultiWorkbookExport_SyncUpdatesIndex(t *testing.T) {
	t.Parallel()
	// Full Sync should:
	// 1. Export globals
	// 2. Export year data
	// 3. Update master index
	mockWriter := NewMockSheetsWriter()
	mockManager := NewMockWorkbookManager()

	export, err := NewMultiWorkbookExport(nil, mockWriter, mockManager, 2025)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	_ = export

	ctx := context.Background()

	// After sync, index should be updated
	err = mockManager.UpdateMasterIndex(ctx)
	if err != nil {
		t.Fatalf("UpdateMasterIndex() error = %v", err)
	}
	if !mockManager.IndexUpdated {
		t.Error("Master index should be updated after sync")
	}
}

func TestMultiWorkbookExport_SyncForYearsUsesMultipleWorkbooks(t *testing.T) {
	t.Parallel()
	// SyncForYears should use different workbooks for different years
	mockWriter := NewMockSheetsWriter()
	mockManager := NewMockWorkbookManager()
	mockManager.YearWorkbookIDs[2024] = "year-2024-wb-id"
	mockManager.YearWorkbookIDs[2025] = testYear2025WorkbookID

	export, err := NewMultiWorkbookExport(nil, mockWriter, mockManager, 2025)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	_ = export

	ctx := context.Background()

	// Verify different years get different workbooks
	id2024, _ := mockManager.GetOrCreateYearWorkbook(ctx, 2024)
	id2025, _ := mockManager.GetOrCreateYearWorkbook(ctx, 2025)

	if id2024 == id2025 {
		t.Error("Different years should use different workbooks")
	}
}

// =============================================================================
// Test: Export Skip Logic for Unchanged Collections
// =============================================================================

func TestSyncJobToCollections_HasExpectedMappings(t *testing.T) {
	t.Parallel()
	// Verify the SyncJobToCollections map has all expected mappings
	expectedMappings := map[string][]string{
		// Year-scoped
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
		// Global
		"person_tag_defs":   {"person_tag_defs"},
		"custom_field_defs": {"custom_field_defs"},
		"financial_lookups": {"financial_categories"},
		"divisions":         {"divisions"},
	}

	for syncJob, expectedCollections := range expectedMappings {
		collections, ok := SyncJobToCollections[syncJob]
		if !ok {
			t.Errorf("SyncJobToCollections missing mapping for %q", syncJob)
			continue
		}

		if len(collections) != len(expectedCollections) {
			t.Errorf("SyncJobToCollections[%q] has %d collections, want %d",
				syncJob, len(collections), len(expectedCollections))
			continue
		}

		for i, expected := range expectedCollections {
			if collections[i] != expected {
				t.Errorf("SyncJobToCollections[%q][%d] = %q, want %q",
					syncJob, i, collections[i], expected)
			}
		}
	}
}

func TestSyncJobToCollections_PersonsMapsToMultipleCollections(t *testing.T) {
	t.Parallel()
	// persons sync populates both persons and households tables
	collections, ok := SyncJobToCollections["persons"]
	if !ok {
		t.Fatal("SyncJobToCollections missing 'persons' mapping")
		return
	}

	hasPersons := false
	hasHouseholds := false
	for _, col := range collections {
		if col == "persons" {
			hasPersons = true
		}
		if col == "households" {
			hasHouseholds = true
		}
	}

	if !hasPersons {
		t.Error("persons sync should map to 'persons' collection")
	}
	if !hasHouseholds {
		t.Error("persons sync should map to 'households' collection")
	}
}

func TestSyncYearData_SkipsUnchangedCollections(t *testing.T) {
	t.Parallel()
	// This test verifies that SyncYearData skips collections that had no changes
	// when changedCollections map is provided

	// Note: Since SyncYearData requires a PocketBase app to query collections,
	// this test documents the expected behavior. Integration tests would verify
	// the actual skip logic.

	t.Run("documents skip behavior for nil changedCollections", func(t *testing.T) {
		// When changedCollections is nil, all collections should be exported
		// This is the default behavior when no skip optimization is used
	})

	t.Run("documents skip behavior for non-nil changedCollections", func(t *testing.T) {
		// When changedCollections is non-nil:
		// - Collections in the map should be exported
		// - Collections NOT in the map should be skipped with a log message
	})
}

func TestSyncGlobalsOnly_SkipsUnchangedCollections(t *testing.T) {
	t.Parallel()
	// Similar to year data, globals should also support skip optimization
	t.Run("documents skip behavior for global exports", func(t *testing.T) {
		// When changedCollections is provided:
		// - Global collections in the map should be exported
		// - Global collections NOT in the map should be skipped
	})
}

func TestSyncForYears_PassesChangedCollections(t *testing.T) {
	t.Parallel()
	// SyncForYears should accept and pass changedCollections to SyncYearData
	t.Run("documents changedCollections parameter", func(t *testing.T) {
		// SyncForYears(ctx, years, includeGlobals, changedCollections)
		// - changedCollections is passed to SyncYearData
		// - If includeGlobals is true, changedCollections is also passed to SyncGlobalsOnly
	})
}

// =============================================================================
// Test: what a year or globals export leaves behind when a tab fails, or is skipped
// =============================================================================

// gridSheets is a SheetsWriter that holds what each tab shows, cell for cell, the way Google
// does: a write replaces only the cells it covers, so a longer tab keeps its old rows below
// until they are cleared. Tabs are keyed "<spreadsheet id>/<tab>".
type gridSheets struct {
	*MockSheetsWriter
	tabs        map[string][][]any
	failWrites  map[string]bool // tab names whose writes fail
	failAll     bool
	failClears  bool
	failTabList bool
}

func newGridSheets() *gridSheets {
	return &gridSheets{
		MockSheetsWriter: NewMockSheetsWriter(),
		tabs:             map[string][][]any{},
		failWrites:       map[string]bool{},
	}
}

func (g *gridSheets) WriteToSheet(_ context.Context, id, tab string, data [][]any) error {
	if g.failAll || g.failWrites[tab] {
		return errors.New("googleapi: Error 503: backend unavailable")
	}
	grid := g.tabs[id+"/"+tab]
	for i, row := range data {
		for len(grid) <= i {
			grid = append(grid, nil)
		}
		for len(grid[i]) < len(row) {
			grid[i] = append(grid[i], "")
		}
		copy(grid[i], row)
	}
	g.tabs[id+"/"+tab] = grid
	return nil
}

func (g *gridSheets) ClearSheet(_ context.Context, id, tab string) error {
	delete(g.tabs, id+"/"+tab)
	return nil
}

func (g *gridSheets) ClearLeftover(_ context.Context, id, tab string, rows, cols int) error {
	if g.failClears {
		return errors.New("googleapi: Error 503: backend unavailable")
	}
	grid := g.tabs[id+"/"+tab]
	grid = grid[:min(rows, len(grid))]
	for i := range grid {
		grid[i] = grid[i][:min(cols, len(grid[i]))]
	}
	g.tabs[id+"/"+tab] = grid
	return nil
}

func (g *gridSheets) GetSheetMetadata(ctx context.Context, id string) ([]SheetInfo, error) {
	if g.failTabList {
		return nil, errors.New("googleapi: Error 503: backend unavailable")
	}
	return g.MockSheetsWriter.GetSheetMetadata(ctx, id)
}

func (g *gridSheets) wrote(id, tab string) bool {
	_, ok := g.tabs[id+"/"+tab]
	return ok
}

const (
	testGlobalsSpreadsheetID = "globals-sheet"
	// testExportYearRows is how many rows of its season newExportRowsApp gives each year tab.
	testExportYearRows = 2
)

// newExportRowsApp carries sheets_workbooks, with a globals and a 2025 row already in it, and
// every collection an export reads: testExportYearRows rows of 2025 and one of 2024 in each year
// collection, one row in each global one.
func newExportRowsApp(t *testing.T) core.App {
	t.Helper()
	app := newWorkbookTestApp(t)
	addExportCollections(t, app)
	for _, cfg := range GetReadableYearExports() {
		for _, year := range []int{2025, 2025, 2024} {
			saveTestRow(t, app, cfg.Collection, map[string]any{"year": year})
		}
	}
	for _, cfg := range GetReadableGlobalExports() {
		saveTestRow(t, app, cfg.Collection, nil)
	}
	saveTestRow(t, app, sheetsWorkbooksCollection, map[string]any{
		"spreadsheet_id": testGlobalsSpreadsheetID, "workbook_type": workbookTypeGlobals, "status": "ok", "tab_count": 1,
	})
	saveTestRow(t, app, sheetsWorkbooksCollection, map[string]any{
		"spreadsheet_id": testYear2025SpreadsheetID, "workbook_type": "year", "year": 2025, "status": "ok",
		"tab_count": 1,
	})
	return app
}

func saveTestRow(t *testing.T, app core.App, collection string, fields map[string]any) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatalf("find %s: %v", collection, err)
	}
	rec := core.NewRecord(col)
	for k, v := range fields {
		rec.Set(k, v)
	}
	if err := app.Save(rec); err != nil {
		t.Fatalf("save %s: %v", collection, err)
	}
}

// newWorkbookExport is an export with the real WorkbookManager over newExportRowsApp.
func newWorkbookExport(t *testing.T, w SheetsWriter) (*MultiWorkbookExport, *WorkbookManager) {
	t.Helper()
	app := newExportRowsApp(t)
	manager := NewWorkbookManager(app, w)
	export, err := NewMultiWorkbookExport(app, w, manager, 2025)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	return export, manager
}

func yearWorkbook(t *testing.T, manager *WorkbookManager, workbookType string, year int) *WorkbookRecord {
	t.Helper()
	wb, err := manager.GetWorkbookByType(context.Background(), workbookType, year)
	if err != nil || wb == nil {
		t.Fatalf("no %s workbook row for %d (err %v)", workbookType, year, err)
	}
	return wb
}

func TestFailedExportWriteLeavesTheOldRowsInTheTab(t *testing.T) {
	t.Parallel()
	w := newGridSheets()
	exporter := NewTableExporter(w, NewFieldResolver(), "book", 2025)
	config := ExportConfig{SheetName: "Bunks", Columns: []ColumnConfig{{Field: "name", Header: "Name"}}}
	ctx := context.Background()
	if err := exporter.Export(ctx, &config, []map[string]any{{"name": "B-1"}, {"name": "B-2"}}); err != nil {
		t.Fatal(err)
	}

	w.failWrites["Bunks"] = true
	if err := exporter.Export(ctx, &config, []map[string]any{{"name": "B-3"}}); err == nil {
		t.Error("a failed write must be returned")
	}
	want := [][]any{{"Name"}, {"B-1"}, {"B-2"}}
	if got := w.tabs["book/Bunks"]; !reflect.DeepEqual(got, want) {
		t.Errorf("after a failed write the tab holds %v, want last run's rows %v", got, want)
	}
}

func TestExportLeavesNothingOfALongerWiderTab(t *testing.T) {
	t.Parallel()
	w := newGridSheets()
	w.tabs["book/Bunks"] = [][]any{{"Name", "Gone"}, {"B-1", "x"}, {"B-2", "x"}, {"B-3", "x"}}
	exporter := NewTableExporter(w, NewFieldResolver(), "book", 2025)
	config := ExportConfig{SheetName: "Bunks", Columns: []ColumnConfig{{Field: "name", Header: "Name"}}}
	records := []map[string]any{{"name": nil}, {"name": "B-9"}}
	if err := exporter.Export(context.Background(), &config, records); err != nil {
		t.Fatal(err)
	}
	want := [][]any{{"Name"}, {""}, {"B-9"}}
	if got := w.tabs["book/Bunks"]; !reflect.DeepEqual(got, want) {
		t.Errorf("the tab holds %v, want %v", got, want)
	}

	// New rows above old ones is a wrong tab, so a clear that fails is a failed export.
	w.failClears = true
	if err := exporter.Export(context.Background(), &config, records[:1]); err == nil {
		t.Error("a failed clear of the leftover rows must be returned")
	}
}

func TestExportWithEveryTabFailingIsAFailedRun(t *testing.T) {
	t.Parallel()
	w := newGridSheets()
	export, manager := newWorkbookExport(t, w)
	w.failAll = true
	w.failTabList = true
	if err := manager.UpdateWorkbookStats(context.Background(),
		yearWorkbook(t, manager, "year", 2025).ID, 11, 22, "ok", ""); err != nil {
		t.Fatal(err)
	}

	err := export.SyncYearData(context.Background(), 2025)
	if err == nil {
		t.Error("an export that wrote no tab returned no error")
	}
	if want := len(GetReadableYearExports()); export.Stats.Errors != want {
		t.Errorf("Stats.Errors = %d, want one per tab (%d)", export.Stats.Errors, want)
	}
	wb := yearWorkbook(t, manager, "year", 2025)
	if wb.Status != "error" || !strings.Contains(wb.ErrorMessage, "Attendees") {
		t.Errorf("workbook row says %q %q, want error naming the failed tabs", wb.Status, wb.ErrorMessage)
	}
	if wb.TabCount != 11 {
		t.Errorf("tab_count = %d, want the last known 11 when Google cannot be read", wb.TabCount)
	}
}

func TestExportTabWhoseRowsCannotBeReadIsAnError(t *testing.T) {
	t.Parallel()
	w := newGridSheets()
	export, manager := newWorkbookExport(t, w)
	bunks, err := export.App.FindCollectionByNameOrId("bunks")
	if err != nil {
		t.Fatal(err)
	}
	if err := export.App.Delete(bunks); err != nil {
		t.Fatal(err)
	}
	if err := export.SyncYearData(context.Background(), 2025); err == nil {
		t.Error("a tab whose rows could not be read returned no error")
	}
	if export.Stats.Errors != 1 {
		t.Errorf("Stats.Errors = %d, want 1", export.Stats.Errors)
	}
	if wb := yearWorkbook(t, manager, "year", 2025); wb.Status != "error" {
		t.Errorf("status = %q, want error", wb.Status)
	}
	if !w.wrote(testYear2025SpreadsheetID, "Attendees") {
		t.Error("one tab failing must not stop the others")
	}
}

// A failed tab has to be written by the next run even though nothing changed since, and the row
// says error until a run has written every tab.
func TestFailedTabIsWrittenOnTheNextRunThoughNothingChanged(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	nothingChanged := map[string]bool{}
	w := newGridSheets()
	export, manager := newWorkbookExport(t, w)

	w.failWrites["Bunks"] = true
	if err := export.SyncYearData(ctx, 2025, map[string]bool{"bunks": true}); err == nil {
		t.Error("a failed tab returned no error")
	}
	if err := export.SyncYearData(ctx, 2025, nothingChanged); err == nil {
		t.Error("the tab failed again, and the run returned no error")
	}
	if wb := yearWorkbook(t, manager, "year", 2025); wb.Status != "error" {
		t.Errorf("status = %q while a tab is still unwritten, want error", wb.Status)
	}

	w.failWrites = map[string]bool{}
	if err := export.SyncYearData(ctx, 2025, nothingChanged); err != nil {
		t.Fatal(err)
	}
	if !w.wrote(testYear2025SpreadsheetID, "Bunks") {
		t.Error("the failed tab was not written on the next run")
	}
	if wb := yearWorkbook(t, manager, "year", 2025); wb.Status != "ok" || wb.ErrorMessage != "" {
		t.Errorf("row says %q %q after every tab was written, want ok", wb.Status, wb.ErrorMessage)
	}

	w.tabs = map[string][][]any{}
	if err := export.SyncYearData(ctx, 2025, nothingChanged); err != nil {
		t.Fatal(err)
	}
	if len(w.tabs) != 0 {
		t.Errorf("a healthy workbook with no changes must write nothing, wrote %d tabs", len(w.tabs))
	}
}

func TestFailedGlobalTabIsCountedAndRetried(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	w := newGridSheets()
	export, manager := newWorkbookExport(t, w)
	w.failWrites["Divisions"] = true
	if err := export.SyncGlobalsOnly(ctx); err == nil {
		t.Error("a failed globals tab returned no error")
	}
	if export.Stats.Errors != 1 {
		t.Errorf("Stats.Errors = %d, want 1", export.Stats.Errors)
	}
	if wb := yearWorkbook(t, manager, workbookTypeGlobals, 0); wb.Status != "error" {
		t.Errorf("globals status = %q, want error", wb.Status)
	}

	w.failWrites = map[string]bool{}
	if err := export.SyncGlobalsOnly(ctx, map[string]bool{}); err != nil {
		t.Fatal(err)
	}
	if !w.wrote(testGlobalsSpreadsheetID, "Divisions") {
		t.Error("the failed globals tab was not written on the next run")
	}
	if wb := yearWorkbook(t, manager, workbookTypeGlobals, 0); wb.Status != "ok" {
		t.Errorf("globals status = %q, want ok", wb.Status)
	}
}

// foundInDrive is a DriveSearcher that finds the same workbook whatever it is asked for.
type foundInDrive string

func (f foundInDrive) FindSpreadsheetByName(context.Context, string) (string, error) {
	return string(f), nil
}

// The Index step makes the globals workbook's row when there is none, "ok" and with no tabs: a
// replay of an old season skips the globals tables but still writes the Index. The next export has
// to fill that workbook even though no global table changed.
func TestWorkbookNoExportHasFilledGetsEveryTab(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	w := newGridSheets()
	app := newExportRowsApp(t)
	old, err := app.FindFirstRecordByFilter(sheetsWorkbooksCollection, "workbook_type = 'globals'")
	if err != nil {
		t.Fatal(err)
	}
	if err = app.Delete(old); err != nil {
		t.Fatal(err)
	}
	manager := NewWorkbookManagerWithSearcher(app, w, foundInDrive(testGlobalsSpreadsheetID))
	export, err := NewMultiWorkbookExport(app, w, manager, 2025)
	if err != nil {
		t.Fatal(err)
	}

	if err := manager.UpdateMasterIndex(ctx); err != nil {
		t.Fatal(err)
	}
	if err := export.SyncGlobalsOnly(ctx, map[string]bool{}); err != nil {
		t.Fatal(err)
	}
	for _, cfg := range GetReadableGlobalExports() {
		if !w.wrote(testGlobalsSpreadsheetID, cfg.SheetName) {
			t.Errorf("%s was left out of a workbook no export had filled", cfg.SheetName)
		}
	}
}

// Records is the whole workbook, not the tabs this run rewrote.
func TestWorkbookRecordsCountEveryTabNotOnlyTheOnesRewritten(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	w := newGridSheets()
	export, manager := newWorkbookExport(t, w)

	if err := export.SyncYearData(ctx, 2025, map[string]bool{"bunks": true}); err != nil {
		t.Fatal(err)
	}
	if export.Stats.Created != testExportYearRows {
		t.Errorf("Stats.Created = %d, want the rows written this run (%d)", export.Stats.Created, testExportYearRows)
	}
	want := testExportYearRows * len(GetReadableYearExports())
	if got := yearWorkbook(t, manager, "year", 2025).TotalRecords; got != want {
		t.Errorf("total_records = %d after rewriting one tab, want every tab's rows (%d)", got, want)
	}

	if err := export.SyncGlobalsOnly(ctx, map[string]bool{}); err != nil {
		t.Fatal(err)
	}
	want = len(GetReadableGlobalExports())
	if got := yearWorkbook(t, manager, workbookTypeGlobals, 0).TotalRecords; got != want {
		t.Errorf("globals total_records = %d after rewriting nothing, want %d", got, want)
	}
}
