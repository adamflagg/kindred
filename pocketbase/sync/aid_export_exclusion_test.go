package sync

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"sort"
	"strings"
	"testing"
)

// TestAidCollectionsAreNeverExportedToSheets: no aid_ collection reaches a
// Google Sheet -- not as a tab, and not as a lookup a column resolves through
// (campership spec §14.3). The Exports folder's audience is deliberately wider
// than finance (workbook_manager.go), so a family's aid there would be a leak.
// Matched by prefix so an aid_ table a later sub-project adds is covered.
func TestAidCollectionsAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	configs := append(GetReadableYearExports(), GetReadableGlobalExports()...)
	if len(configs) == 0 {
		t.Fatal("no export configs found; this test would prove nothing")
	}
	isAid := func(name string) bool { return strings.HasPrefix(strings.ToLower(name), "aid_") }
	for _, cfg := range configs {
		if isAid(cfg.Collection) {
			t.Errorf("sheet %q exports %s; aid_ collections must never reach Sheets", cfg.SheetName, cfg.Collection)
		}
		for _, col := range cfg.Columns {
			for _, ref := range []string{col.RelatedCol, col.IntermediateCol} {
				if isAid(ref) {
					t.Errorf("sheet %q column %q resolves through %s; aid_ collections must never reach Sheets",
						cfg.SheetName, col.Header, ref)
				}
			}
		}
	}
}

// TestFinancialTransactionsAreNeverExportedToSheets: the raw CampMinder ledger
// (every Financial Assistance and Family Incentive credit, by household and
// person) must not reach the Exports folder, whose audience is wider than the
// aid roles that guard it in Camperships (owner ruling 2026-12-10, CSTATE-MGL-G3).
// Neither a tab of its own nor a lookup a column resolves through.
func TestFinancialTransactionsAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	assertNeverExported(t, "financial_transactions", "Financial Transactions")
}

// TestFinancialAidApplicationsAreNeverExportedToSheets: the per-household aid
// applications (income, requested amounts, contact details) must not reach the
// Exports folder either (owner ruling 2026-12-10, completing kindred#2836's
// first half). Neither a tab nor a lookup a column resolves through.
func TestFinancialAidApplicationsAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	assertNeverExported(t, "financial_aid_applications", "FA Applications")
}

// TestCustomValuesAreNeverExportedToSheets: those two tabs copied every custom answer, unfiltered,
// aid income, health and old staff pay included, to an audience wider than any permission that
// guards the same answers in Kindred (owner ruling 2026-12-23: "drop them", kindred#2836).
func TestCustomValuesAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	assertNeverExported(t, "person_custom_values", "Person Custom Values")
	assertNeverExported(t, "household_custom_values", "Household Custom Values")
}

// TestHouseholdDemographicsAreNeverExportedToSheets: that tab held what families answered about
// their home and background, and no page in Kindred reads that table (owner ruling 2026-12-26,
// kindred#2836). The answers stay stored in Kindred.
func TestHouseholdDemographicsAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	assertNeverExported(t, "household_demographics", "Household Demographics")
}

func assertNeverExported(t *testing.T, banned, bannedSheet string) {
	t.Helper()
	configs := append(GetReadableYearExports(), GetReadableGlobalExports()...)
	if len(configs) == 0 {
		t.Fatal("no export configs found; this test would prove nothing")
	}
	for _, cfg := range configs {
		if cfg.Collection == banned {
			t.Errorf("sheet %q exports %s; it must never reach Sheets", cfg.SheetName, banned)
		}
		for i := range cfg.Columns {
			col := &cfg.Columns[i]
			for _, ref := range []string{col.RelatedCol, col.IntermediateCol} {
				if ref == banned {
					t.Errorf("sheet %q column %q resolves through %s; it must never reach Sheets",
						cfg.SheetName, col.Header, banned)
				}
			}
		}
	}
	for _, name := range exportSheetNames(GetReadableYearExports()) {
		if name == bannedSheet {
			t.Errorf("year export sheet names still list %q", name)
		}
	}
}

// TestRetiredExportTabs pins the explicit list of tabs removed from existing
// workbooks. Exact names only: the delete must never be a pattern.
func TestRetiredExportTabs(t *testing.T) {
	t.Parallel()
	want := []string{
		"Financial Transactions", "FA Applications", "Person Custom Values", "Household Custom Values",
		"Household Demographics",
	}
	if len(retiredExportTabs) != len(want) {
		t.Fatalf("retiredExportTabs = %v, want %v", retiredExportTabs, want)
	}
	for i, name := range want {
		if retiredExportTabs[i] != name {
			t.Errorf("retiredExportTabs[%d] = %q, want %q", i, retiredExportTabs[i], name)
		}
	}
}

func TestDeleteRetiredTabs_DeletesOnlyListedTabs(t *testing.T) {
	t.Parallel()
	w := NewMockSheetsWriter()
	w.ExistingTabs = map[string]bool{
		"Financial Transactions": true, "FA Applications": true,
		"Person Custom Values": true, "Household Custom Values": true, "Custom Field Definitions": true,
		"Household Demographics": true, "Households": true,
		"Attendees": true, "Financial Categories": true, "FA Applications 2": true, "Sheet1": true,
	}
	deleteRetiredTabs(context.Background(), w, "wb-1")
	got := append([]string(nil), w.DeletedSheets...)
	sort.Strings(got)
	want := []string{
		"FA Applications", "Financial Transactions", "Household Custom Values", "Household Demographics",
		"Person Custom Values",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("deleted %v, want exactly %v", got, want)
	}
	for _, keep := range []string{
		"Attendees", "Custom Field Definitions", "Financial Categories", "FA Applications 2", "Households", "Sheet1",
	} {
		if !w.ExistingTabs[keep] {
			t.Errorf("tab %q was removed; only the retired list may be", keep)
		}
	}
}

func TestDeleteRetiredTabs_AbsentTabsAreANoOp(t *testing.T) {
	t.Parallel()
	w := NewMockSheetsWriter()
	w.ExistingTabs = map[string]bool{"Attendees": true}
	deleteRetiredTabs(context.Background(), w, "wb-1")
	if !w.ExistingTabs["Attendees"] || len(w.ExistingTabs) != 1 {
		t.Errorf("existing tabs changed: %v", w.ExistingTabs)
	}
}

func TestDeleteRetiredTabs_ErrorDoesNotAbortTheRest(t *testing.T) {
	t.Parallel()
	w := &failFirstDeleteWriter{MockSheetsWriter: NewMockSheetsWriter()}
	deleteRetiredTabs(context.Background(), w, "wb-1")
	if !reflect.DeepEqual(w.attempted, retiredExportTabs) {
		t.Fatalf("attempted %v after the first delete failed, want every retired tab %v", w.attempted, retiredExportTabs)
	}
}

// failFirstDeleteWriter records every delete it is asked for and fails the first.
type failFirstDeleteWriter struct {
	*MockSheetsWriter
	attempted []string
}

func (f *failFirstDeleteWriter) DeleteSheet(_ context.Context, _, tab string) error {
	f.attempted = append(f.attempted, tab)
	if len(f.attempted) == 1 {
		return errors.New("boom")
	}
	return nil
}

func TestDeleteRetiredTabs_NeverTouchesTheDefaultTab(t *testing.T) {
	t.Parallel()
	for _, name := range retiredExportTabs {
		if name == "Sheet1" {
			t.Fatal("the default Sheet1 is handled by its own deletion, not the retired list")
		}
	}
}

// TestNoTabCarriesStaffPay: what staff are paid reaches no Google Sheet, under any header (owner
// ruling 2026-12-23), and nothing the export still writes is on the list of columns it deletes.
func TestNoTabCarriesStaffPay(t *testing.T) {
	t.Parallel()
	want := []retiredExportColumn{{Tab: "Staff", Header: "Salary"}}
	if !slices.Equal(retiredExportColumns, want) {
		t.Errorf("retiredExportColumns = %v, want %v", retiredExportColumns, want)
	}
	staffTabs := 0
	for _, cfg := range GetReadableYearExports() {
		if cfg.Collection == "staff" {
			staffTabs++
		}
		for _, col := range cfg.Columns {
			if col.Field == "salary" || col.NestedField == "salary" || col.RelatedField == "salary" {
				t.Errorf("the %s tab exports pay as %q", cfg.SheetName, col.Header)
			}
			if slices.Contains(retiredExportColumns, retiredExportColumn{Tab: cfg.SheetName, Header: col.Header}) {
				t.Errorf("the %s tab still writes %q, which every export then deletes", cfg.SheetName, col.Header)
			}
		}
	}
	if staffTabs != 1 {
		t.Errorf("found %d staff tabs, want 1: this test would prove nothing", staffTabs)
	}
}

// bookShelf is a SheetsWriter that keeps each workbook's tabs apart, by spreadsheet id.
type bookShelf struct {
	*MockSheetsWriter
	tabs       map[string][]string
	staff      map[string][]string // the Staff tab's header row
	unreadable string              // a workbook whose tabs cannot be listed
	lockedCols string              // a workbook whose columns cannot be deleted
	onDelete   func(id string)
}

func (b *bookShelf) GetSheetMetadata(_ context.Context, id string) ([]SheetInfo, error) {
	if id == b.unreadable {
		return nil, errors.New("googleapi: Error 503: backend unavailable")
	}
	infos := make([]SheetInfo, 0, len(b.tabs[id]))
	for _, tab := range b.tabs[id] {
		infos = append(infos, SheetInfo{Title: tab})
	}
	return infos, nil
}

func (b *bookShelf) DeleteSheet(_ context.Context, id, tab string) error {
	if b.onDelete != nil {
		b.onDelete(id)
	}
	b.tabs[id] = slices.DeleteFunc(b.tabs[id], func(have string) bool { return have == tab })
	return nil
}

func (b *bookShelf) DeleteColumn(_ context.Context, id, tab, header string) error {
	if id == b.lockedCols {
		return errors.New("googleapi: Error 503: backend unavailable")
	}
	if tab != "Staff" {
		return errors.New("no such tab in this fixture: " + tab)
	}
	b.staff[id] = slices.DeleteFunc(b.staff[id], func(have string) bool { return have == header })
	return nil
}

// newRetiredTabsExport is a current-season (2025) export whose batch changed nothing, over a
// globals workbook, one for 2025, 2022, 2021 and 2020, and one weekend's roster. Each holds two
// tabs that stay, every retired one, and a Staff header row that still has Salary.
func newRetiredTabsExport(t *testing.T) (*MultiWorkbookExport, *WorkbookManager, *bookShelf) {
	t.Helper()
	t.Setenv("CAMPMINDER_SEASON_ID", "2025")
	shelf := &bookShelf{MockSheetsWriter: NewMockSheetsWriter(), tabs: map[string][]string{}, staff: map[string][]string{}}
	export, manager := newWorkbookExport(t, shelf)
	for id, row := range map[string]map[string]any{
		"book-2022":   {"workbook_type": workbookTypeYear, "year": 2022},
		"book-2021":   {"workbook_type": workbookTypeYear, "year": 2021},
		"book-2020":   {"workbook_type": workbookTypeYear, "year": 2020},
		"book-roster": {"workbook_type": workbookTypeFCRoster, "year": 2025, "session_cm_id": 9001},
	} {
		row["spreadsheet_id"], row["status"], row["tab_count"], row["total_records"] = id, "ok", 6, 40
		saveTestRow(t, export.App, sheetsWorkbooksCollection, row)
	}
	// Every row was last exported long ago, and nothing has filled 2020's workbook yet.
	for _, sql := range []string{
		"UPDATE sheets_workbooks SET last_sync = '" + longAgo + "'",
		"UPDATE sheets_workbooks SET tab_count = 0 WHERE spreadsheet_id = 'book-2020'",
	} {
		if _, err := export.App.DB().NewQuery(sql).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{
		testGlobalsSpreadsheetID, testYear2025SpreadsheetID, "book-2022", "book-2021", "book-2020", "book-roster",
	} {
		shelf.tabs[id] = append([]string{"Attendees", "FA Applications 2"}, retiredExportTabs...)
		shelf.staff[id] = []string{"Person ID", "Salary", "Hire Date"}
	}
	export.SetChangedCollections(map[string]bool{})
	return export, manager, shelf
}

var tabsThatStay = []string{"Attendees", "FA Applications 2"}

const longAgo = "2025-03-01 12:00:00.000Z"

// A nightly run exports two seasons, so without this an older season's workbook would keep a
// retired tab until somebody happened to export that season again.
//
// Not parallel: t.Setenv.
func TestAnExportThatChangedNothingDeletesTheRetiredTabsFromEverySeason(t *testing.T) {
	export, manager, shelf := newRetiredTabsExport(t)
	shelf.unreadable = "book-2021"
	if err := export.Sync(context.Background()); err != nil {
		t.Fatalf("a workbook whose tabs cannot be read must not fail the export: %v", err)
	}
	if len(shelf.WrittenData) != 1 { // the Index
		t.Errorf("wrote %d tabs, want the Index alone: the fixture is not a run that changed nothing",
			len(shelf.WrittenData))
	}
	for _, id := range []string{testYear2025SpreadsheetID, "book-2022", "book-2020"} {
		if !slices.Equal(shelf.tabs[id], tabsThatStay) {
			t.Errorf("%s holds %v, want only %v", id, shelf.tabs[id], tabsThatStay)
		}
	}
	for _, id := range []string{testGlobalsSpreadsheetID, "book-roster"} {
		if want := len(tabsThatStay) + len(retiredExportTabs); len(shelf.tabs[id]) != want {
			t.Errorf("%s holds %v; only season workbooks may lose a tab", id, shelf.tabs[id])
		}
	}
	// Manage > Sheets lists the count, and nothing else about that workbook changed.
	wb := yearWorkbook(t, manager, workbookTypeYear, 2022)
	if wb.TabCount != len(tabsThatStay) || wb.TotalRecords != 40 || wb.Status != "ok" {
		t.Errorf("2022's row says %d tabs, %d records, %q; want %d, 40, ok",
			wb.TabCount, wb.TotalRecords, wb.Status, len(tabsThatStay))
	}
	// Staff read last_sync as the day the workbook was last exported, and 2022's was not.
	if wb.LastSync != longAgo {
		t.Errorf("2022's last sync moved to %s; no tab of it was written", wb.LastSync)
	}
	// 0 tabs is how exportEverythingAfterAFailure knows no export has filled a workbook.
	if wb = yearWorkbook(t, manager, workbookTypeYear, 2020); wb.TabCount != 0 {
		t.Errorf("2020's row says %d tabs; its own next export would skip the tabs it never wrote", wb.TabCount)
	}
}

// Manage > Sheets can export 2022 on its own while the nightly run is clearing old tabs.
//
// Not parallel: t.Setenv.
func TestDeletingRetiredTabsKeepsAFailureStoredMeanwhile(t *testing.T) {
	export, manager, shelf := newRetiredTabsExport(t)
	ctx := context.Background()
	shelf.onDelete = func(id string) {
		if id != "book-2022" {
			return
		}
		shelf.onDelete = nil
		wb := yearWorkbook(t, manager, workbookTypeYear, 2022)
		if err := manager.UpdateWorkbookStats(ctx, wb.ID, 6, 55, workbookStatusError, "1 tab failed"); err != nil {
			t.Fatal(err)
		}
	}
	if err := export.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	wb := yearWorkbook(t, manager, workbookTypeYear, 2022)
	if wb.Status != workbookStatusError || wb.ErrorMessage != "1 tab failed" || wb.TotalRecords != 55 {
		t.Errorf("2022's row says %q, %q, %d records; want the other export's error, message and 55",
			wb.Status, wb.ErrorMessage, wb.TotalRecords)
	}
	if wb.TabCount != len(tabsThatStay) {
		t.Errorf("2022's row says %d tabs, want %d", wb.TabCount, len(tabsThatStay))
	}
}

// Not parallel: t.Setenv.
func TestAnOldSeasonsExportLeavesTheOtherSeasonsWorkbooksAlone(t *testing.T) {
	export, _, shelf := newRetiredTabsExport(t)
	export.SetYear(2022)
	if err := export.Sync(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(shelf.tabs["book-2022"], tabsThatStay) {
		t.Errorf("its own workbook holds %v, want only %v", shelf.tabs["book-2022"], tabsThatStay)
	}
	if want := len(tabsThatStay) + len(retiredExportTabs); len(shelf.tabs["book-2020"]) != want {
		t.Errorf("2022's export changed 2020's workbook: %v", shelf.tabs["book-2020"])
	}
}

// Pay sits only in seasons the nightly no longer exports, and a season whose staff did not change
// skips its Staff tab, so leaving the column out of the export alone would leave the pay in Google.
//
// Not parallel: t.Setenv.
func TestAnExportThatChangedNothingDeletesTheRetiredColumnsFromEverySeason(t *testing.T) {
	export, manager, shelf := newRetiredTabsExport(t)
	shelf.lockedCols = "book-2021"
	// The retired tabs went on an earlier night: a workbook without one still has the column.
	shelf.tabs["book-2022"] = slices.Clone(tabsThatStay)
	if err := export.Sync(context.Background()); err != nil {
		t.Fatalf("a column that cannot be deleted must not fail the export: %v", err)
	}
	without := []string{"Person ID", "Hire Date"}
	for _, id := range []string{testYear2025SpreadsheetID, "book-2022", "book-2020"} {
		if !slices.Equal(shelf.staff[id], without) {
			t.Errorf("%s's Staff tab has %v, want %v", id, shelf.staff[id], without)
		}
	}
	for _, id := range []string{testGlobalsSpreadsheetID, "book-roster"} {
		if len(shelf.staff[id]) != 3 {
			t.Errorf("%s has %v; only season workbooks may lose a column", id, shelf.staff[id])
		}
	}
	if wb := yearWorkbook(t, manager, workbookTypeYear, 2022); wb.LastSync != longAgo || wb.TabCount != 6 {
		t.Errorf("2022's row says %d tabs, last sync %s; deleting a column must not touch it", wb.TabCount, wb.LastSync)
	}
	// The next night tries again.
	shelf.lockedCols = ""
	if err := export.Sync(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(shelf.staff["book-2021"], without) {
		t.Errorf("2021's Staff tab has %v after a second run, want %v", shelf.staff["book-2021"], without)
	}
}

// An old season exported by hand clears its own workbook at once, and only its own.
//
// Not parallel: t.Setenv.
func TestAnOldSeasonsExportDeletesTheRetiredColumnsFromItsOwnWorkbookOnly(t *testing.T) {
	export, _, shelf := newRetiredTabsExport(t)
	export.SetYear(2022)
	if err := export.Sync(context.Background()); err != nil {
		t.Fatal(err)
	}
	if slices.Contains(shelf.staff["book-2022"], "Salary") {
		t.Errorf("its own Staff tab still has %v", shelf.staff["book-2022"])
	}
	if !slices.Contains(shelf.staff["book-2020"], "Salary") {
		t.Errorf("2022's export changed 2020's workbook: %v", shelf.staff["book-2020"])
	}
}
