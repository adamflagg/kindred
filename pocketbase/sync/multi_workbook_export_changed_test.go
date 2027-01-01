package sync

import (
	"context"
	"errors"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// newExportSchemaApp builds the throwaway PocketBase app newExportWithFakeWriter (and any
// variant needing a non-default WorkbookManagerInterface) shares: every collection an export
// reads, empty. An export whose rows cannot be read is a failed tab, so a missing collection
// here would fail the run.
func newExportSchemaApp(t *testing.T) core.App {
	t.Helper()

	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	addExportCollections(t, app)
	return app
}

// addExportCollections saves every collection the export configs name: the year ones with the
// year field SyncYearData filters on, the global ones with no fields. A session has its name and its mark, and a
// sign-up and a cabin assignment the session they are for.
func addExportCollections(t *testing.T, app core.App) {
	t.Helper()
	for _, cfg := range append(GetReadableYearExports(), GetReadableGlobalExports()...) {
		col := core.NewBaseCollection(cfg.Collection)
		if !cfg.IsGlobal {
			col.Fields.Add(&core.NumberField{Name: "year"})
		}
		if err := app.Save(col); err != nil {
			t.Fatalf("save %s: %v", cfg.Collection, err)
		}
	}
	addCancelledAt(t, app)
	find := func(name string) *core.Collection {
		t.Helper()
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatal(err)
		}
		return col
	}
	sessions := find("camp_sessions")
	sessions.Fields.Add(&core.TextField{Name: "name"})
	saveCollection(t, app, sessions)
	for _, name := range []string{"attendees", "bunk_assignments"} {
		col := find(name)
		col.Fields.Add(&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1})
		saveCollection(t, app, col)
	}
}

// allExportTabs is how many tabs a current-season export of everything writes.
func allExportTabs() int {
	return len(GetReadableGlobalExports()) + len(GetReadableYearExports())
}

// newExportWithFakeWriter builds a MultiWorkbookExport on the package's existing
// MockSheetsWriter/MockWorkbookManager fakes (google_sheets_test.go,
// multi_workbook_export_test.go) plus newExportSchemaApp's throwaway app.
//
// CAMPMINDER_SEASON_ID is set to 2025 so Sync()'s season resolution (see Sync's doc comment)
// always succeeds, and the export is constructed at year 2025 to match -- a caller that wants
// a non-current year calls SetYear itself.
func newExportWithFakeWriter(t *testing.T) *MultiWorkbookExport {
	t.Helper()
	t.Setenv("CAMPMINDER_SEASON_ID", "2025")

	writer := NewMockSheetsWriter()
	manager := NewMockWorkbookManager()

	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), writer, manager, 2025)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	return export
}

// signalingWorkbookManager wraps the existing MockWorkbookManager (multi_workbook_export_test.go)
// to close a channel after UpdateMasterIndex returns -- the last step of Sync()'s own body
// (see multi_workbook_export.go) -- so a test driving Sync() through a background goroutine
// (as handleMultiWorkbookExport's default branch does, in production) has a real
// happens-before edge to synchronize on. Polling the mock's fields on a sleep loop instead
// would be exactly the kind of unsynchronized cross-goroutine access -race exists to catch.
type signalingWorkbookManager struct {
	*MockWorkbookManager
	done chan struct{}
}

func newSignalingWorkbookManager() *signalingWorkbookManager {
	return &signalingWorkbookManager{
		MockWorkbookManager: NewMockWorkbookManager(),
		done:                make(chan struct{}),
	}
}

func (s *signalingWorkbookManager) UpdateMasterIndex(ctx context.Context) error {
	err := s.MockWorkbookManager.UpdateMasterIndex(ctx)
	close(s.done)
	return err
}

// fakeWriterSheetsWritten counts the distinct sheet tabs the fake writer received a
// WriteToSheet call for. Global and year sheet names never collide (GetReadableGlobalExports
// vs GetReadableYearExports), so a flat count is a safe total across whichever workbook(s) a
// run touched -- the fake doesn't track which spreadsheet ID a write targeted.
func fakeWriterSheetsWritten(export *MultiWorkbookExport) int {
	mock, ok := export.sheetsWriter.(*MockSheetsWriter)
	if !ok {
		return -1
	}
	return len(mock.WrittenData)
}

// fakeWriterGlobalsWritten reports whether any of the four global-export sheet names were
// written. Same "no spreadsheet ID tracked" caveat as fakeWriterSheetsWritten -- name
// membership stands in for it because the two sheet-name sets are disjoint.
func fakeWriterGlobalsWritten(export *MultiWorkbookExport) bool {
	mock, ok := export.sheetsWriter.(*MockSheetsWriter)
	if !ok {
		return false
	}
	for _, cfg := range GetReadableGlobalExports() {
		if _, wrote := mock.WrittenData[cfg.SheetName]; wrote {
			return true
		}
	}
	return false
}

// TestExportFilterNilVersusEmpty pins the sharpest edge in this change. SyncGlobalsOnly and
// SyncYearData skip on `changed != nil && !changed[c]`, so:
//
//	nil       -> export everything   (what a standalone Run button means)
//	empty map -> export NOTHING      (a real, different answer: "this batch changed nothing")
//
// batchChangedCollections returns a non-nil map for any registered batch, so getting this
// backwards silently writes zero sheets and still reports success.
func TestExportFilterNilVersusEmpty(t *testing.T) {
	all := newExportWithFakeWriter(t)
	all.SetChangedCollections(nil)
	if err := all.Sync(context.Background()); err != nil {
		t.Fatalf("nil filter: %v", err)
	}
	if got := fakeWriterSheetsWritten(all); got == 0 {
		t.Error("a nil filter must export everything, wrote 0 sheets")
	}

	none := newExportWithFakeWriter(t)
	none.SetChangedCollections(map[string]bool{})
	if err := none.Sync(context.Background()); err != nil {
		t.Fatalf("empty filter: %v", err)
	}
	if got := fakeWriterSheetsWritten(none); got != 0 {
		t.Errorf("an empty filter must export nothing, wrote %d sheets", got)
	}
}

// TestExportGlobalsOnCurrentYearOnly pins one of the two behaviors the deleted epilogue
// carried: a historical replay writes its year's workbook and leaves the shared globals
// workbook alone.
func TestExportGlobalsOnCurrentYearOnly(t *testing.T) {
	historical := newExportWithFakeWriter(t)
	historical.SetYear(2024) // CAMPMINDER_SEASON_ID is 2025 -- historical.year now differs
	if err := historical.Sync(context.Background()); err != nil {
		t.Fatal(err)
	}
	if fakeWriterGlobalsWritten(historical) {
		t.Error("a historical year must not export globals")
	}
}

// TestSyncGlobalsFailureIsSoftYearDataFailureIsHard pins the asymmetry Sync() must keep even
// though it looks like it could just delegate to SyncForYears (which has no such asymmetry --
// it logs and continues on both a globals and a year-data failure, and always returns nil).
// Sync() does NOT delegate, on purpose: a globals failure is soft (logged, the run continues
// to year data -- the shared globals workbook lagging by one run is tolerable), but a
// year-data failure is hard (returned -- this run's own year workbook did not get written,
// and once this job is queued with a sync_runs row and a completion toast (task 13), that has
// to surface as a failure rather than report green).
//
// Forces each independently via MockWorkbookManager's GetOrCreateGlobalsErr /
// GetOrCreateYearErr -- SyncGlobalsOnly's and SyncYearData's only non-nil return paths.
func TestSyncGlobalsFailureIsSoftYearDataFailureIsHard(t *testing.T) {
	globalsFails := newExportWithFakeWriter(t)
	globalsManager, ok := globalsFails.workbookManager.(*MockWorkbookManager)
	if !ok {
		t.Fatal("expected *MockWorkbookManager")
	}
	globalsManager.GetOrCreateGlobalsErr = errors.New("globals workbook unavailable")
	if err := globalsFails.Sync(context.Background()); err != nil {
		t.Errorf("a globals failure must not fail Sync(), got: %v", err)
	}
	if !globalsFails.SyncSuccessful {
		t.Error("a globals failure must still leave SyncSuccessful true")
	}

	yearFails := newExportWithFakeWriter(t)
	yearManager, ok := yearFails.workbookManager.(*MockWorkbookManager)
	if !ok {
		t.Fatal("expected *MockWorkbookManager")
	}
	yearManager.GetOrCreateYearErr = errors.New("year workbook unavailable")
	if err := yearFails.Sync(context.Background()); err == nil {
		t.Error("a year-data failure must fail Sync(), got nil error")
	}
	if yearFails.SyncSuccessful {
		t.Error("a year-data failure must leave SyncSuccessful false")
	}
}

// TestHandleMultiWorkbookExportDefaultBranchResetsYear pins the Critical finding from task
// 11's fix round 2: MultiWorkbookExport is a long-lived singleton, and implementing
// YearSetter (this task) made it reachable from three generic call sites (api.go:1383,
// :1420, :2440) that call SetYear on whatever service a queued or phase run hands them --
// and never reset it afterward. A historical "Run Phase -> Export" at, say, last year
// permanently pins the singleton to that year. Two live read paths then take whatever the
// instance happens to hold: the queued job path (Task 13 -- multi_workbook_export now runs
// via the daily/full/historical/weekly-global queues instead of RunSyncWithOptions' old
// hardcoded epilogue, which called SyncForYears(exporter.year) and is deleted) and the plain
// admin "Run" button -- handleMultiWorkbookExport's default branch (no `years` query param),
// which calls multiExport.Sync(ctx) directly.
//
// This test drives that default branch exactly as production does: register a
// MultiWorkbookExport already pinned to a historical year (simulating the prior queued run),
// POST with no years param, and confirm the run still targets the CURRENT year and still
// includes globals -- both of which silently fail if the handler's explicit SetYear(currentYear)
// is missing, since Sync()'s globals gate is `m.year == currentSeason` (task 11 fix round 1).
func TestHandleMultiWorkbookExportDefaultBranchResetsYear(t *testing.T) {
	now := time.Now().Year()
	historicalYear := now - 1

	t.Setenv("CAMPMINDER_SEASON_ID", strconv.Itoa(now))
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("IS_DOCKER", "true")

	writer := NewMockSheetsWriter()
	manager := newSignalingWorkbookManager()

	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), writer, manager, now)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	// Simulate the prior queued run: a generic YearSetter call site pinned the singleton to a
	// historical year and never reset it.
	export.SetYear(historicalYear)

	scheduler := NewScheduler(nil)
	orchestrator := scheduler.GetOrchestrator()
	orchestrator.RegisterService("multi_workbook_export", export)

	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, "/", http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec

	if err := handleMultiWorkbookExport(re, scheduler); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	select {
	case <-manager.done:
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the background export to finish")
	}

	if export.year != now {
		t.Errorf("expected the default branch to reset the pinned year to %d, got %d", now, export.year)
	}
	if _, gotCurrent := manager.YearWorkbookIDs[now]; !gotCurrent {
		t.Errorf("expected the current year (%d) workbook to be requested, got %v", now, manager.YearWorkbookIDs)
	}
	if _, gotHistorical := manager.YearWorkbookIDs[historicalYear]; gotHistorical {
		t.Errorf("must not have exported the pinned historical year %d, requested %v",
			historicalYear, manager.YearWorkbookIDs)
	}
	if !fakeWriterGlobalsWritten(export) {
		t.Error("a standalone run must still include globals")
	}
}

// TestHandleMultiWorkbookExportDefaultBranchClearsFilter is
// TestHandleMultiWorkbookExportDefaultBranchResetsYear's twin for the changed-collections
// filter (Task 13 fix round 2, Critical #3): the default branch already resets the pinned
// YEAR explicitly, for exactly the reason a queued batch's YearSetter call site can leave a
// stale year behind -- but it never asked the same question about the FILTER a queued batch's
// ChangedCollectionsAware call site can also leave behind. Left unset, a standalone run after
// a cron exports only that cron's subset, and a standalone run after a no-change batch writes
// ZERO sheets and still reports success -- the nil-versus-empty edge, live, on the one button
// spec §5 names as the one that must mean "export everything".
func TestHandleMultiWorkbookExportDefaultBranchClearsFilter(t *testing.T) {
	now := time.Now().Year()

	t.Setenv("CAMPMINDER_SEASON_ID", strconv.Itoa(now))
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("IS_DOCKER", "true")

	writer := NewMockSheetsWriter()
	manager := newSignalingWorkbookManager()

	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), writer, manager, now)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	// Simulate a leftover filter from a prior queued batch that only touched "divisions": a
	// stale filter is directly observable in what actually gets written.
	export.SetChangedCollections(map[string]bool{"divisions": true})

	scheduler := NewScheduler(nil)
	orchestrator := scheduler.GetOrchestrator()
	orchestrator.RegisterService("multi_workbook_export", export)

	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, "/", http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec

	if err := handleMultiWorkbookExport(re, scheduler); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	select {
	case <-manager.done:
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the background export to finish")
	}

	if export.changed != nil {
		t.Errorf("expected the default branch to clear the leftover filter to nil, got %v", export.changed)
	}
	if got := fakeWriterSheetsWritten(export); got != allExportTabs() {
		t.Errorf("expected all %d tabs written once the filter was cleared, got %d", allExportTabs(), got)
	}
}

// TestHandleMultiWorkbookExportDefaultBranchResetsDryRun is the third member of the set the
// default branch has to clear on the long-lived singleton, after year (...ResetsYear) and the
// changed-collections filter (...ClearsFilter) -- final-review Important I2. RunSyncWithOptions
// sets SetDryRun(true) on this same instance for a dry-run full run's whole duration and only
// resets it in a defer after that run's loop completes -- so an operator who clicks the
// standalone "Sheets Export" button while a dry-run full sync is in flight (the button's only
// guard is IsRunning("multi_workbook_export"), which a dry run does not set) gets a silent
// skip -- Stats.Skipped, not an actual write -- reported as success. Left set after a dry run
// that already finished, the very next standalone click is the same silent skip with nothing
// concurrently running at all.
func TestHandleMultiWorkbookExportDefaultBranchResetsDryRun(t *testing.T) {
	now := time.Now().Year()

	t.Setenv("CAMPMINDER_SEASON_ID", strconv.Itoa(now))
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("IS_DOCKER", "true")

	writer := NewMockSheetsWriter()
	manager := newSignalingWorkbookManager()

	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), writer, manager, now)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	// Simulate a dry-run full sync's leftover flag on the shared singleton.
	export.SetDryRun(true)

	scheduler := NewScheduler(nil)
	orchestrator := scheduler.GetOrchestrator()
	orchestrator.RegisterService("multi_workbook_export", export)

	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, "/", http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec

	if err := handleMultiWorkbookExport(re, scheduler); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	select {
	case <-manager.done:
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the background export to finish")
	}

	if export.DryRun {
		t.Error("expected the default branch to clear the leftover dryRun flag")
	}
	if got := fakeWriterSheetsWritten(export); got != allExportTabs() {
		t.Errorf("expected all %d tabs actually written once dryRun was cleared, got %d (Stats.Skipped=%d)",
			allExportTabs(), got, export.Stats.Skipped)
	}
}

// TestHandleMultiWorkbookExportDefaultBranchUsesTheSeasonNotTheWallClock pins the final-review
// Critical C2. The default branch used to call multiExport.SetYear(time.Now().Year()) while
// Sync()'s globals gate compares m.year against ParseSeasonYear() (multi_workbook_export.go:
// "m.year == currentSeason"). The two clocks are the same value in ordinary operation, which
// is exactly why TestHandleMultiWorkbookExportDefaultBranchResetsYear and ...ClearsFilter --
// both of which pin CAMPMINDER_SEASON_ID to time.Now().Year() -- cannot see the bug: a test
// that pins the bug's own precondition to the safe value is worth less than no test. The real
// divergence is the off-season, or preparing next year, which is the ordinary reason
// CAMPMINDER_SEASON_ID exists to be set ahead of the wall clock. This test pins the season a
// year ahead of time.Now().Year() and asserts the button follows the season, not the clock --
// both for which year's workbook gets written and for whether globals are included at all.
func TestHandleMultiWorkbookExportDefaultBranchUsesTheSeasonNotTheWallClock(t *testing.T) {
	now := time.Now().Year()
	season := now + 1 // e.g. preparing next year's workbook before the calendar turns over

	t.Setenv("CAMPMINDER_SEASON_ID", strconv.Itoa(season))
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("IS_DOCKER", "true")

	writer := NewMockSheetsWriter()
	manager := newSignalingWorkbookManager()

	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), writer, manager, season)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}

	scheduler := NewScheduler(nil)
	orchestrator := scheduler.GetOrchestrator()
	orchestrator.RegisterService("multi_workbook_export", export)

	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, "/", http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec

	if err := handleMultiWorkbookExport(re, scheduler); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	select {
	case <-manager.done:
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the background export to finish")
	}

	if export.year != season {
		t.Errorf("expected the button to follow CAMPMINDER_SEASON_ID (%d), got %d (wall-clock year is %d)",
			season, export.year, now)
	}
	if _, gotSeason := manager.YearWorkbookIDs[season]; !gotSeason {
		t.Errorf("expected the season's (%d) workbook to be requested, got %v", season, manager.YearWorkbookIDs)
	}
	if _, gotWallClock := manager.YearWorkbookIDs[now]; gotWallClock {
		t.Errorf("must not have exported the wall-clock year %d instead of the season, requested %v",
			now, manager.YearWorkbookIDs)
	}
	if !fakeWriterGlobalsWritten(export) {
		t.Error("globals must still be exported when the season and the wall clock diverge -- " +
			"Sync()'s gate is m.year == currentSeason, and the wall clock is not that")
	}
}

// TestHandleMultiWorkbookExportYearsValidationBoundsBySeasonNotWallClock pins C2's second
// half: ValidateExportYears(years, currentYear) at api.go used time.Now().Year() as the
// manual `?years=` parameter's upper bound, the same wall-clock/season confusion as SetYear
// above. While preparing next season, an operator asking to export the CONFIGURED season
// (already current in CampMinder, just not yet the wall-clock year) would get rejected as
// "in the future" through this branch even though it is the season the rest of the system is
// running against.
func TestHandleMultiWorkbookExportYearsValidationBoundsBySeasonNotWallClock(t *testing.T) {
	now := time.Now().Year()
	season := now + 1

	t.Setenv("CAMPMINDER_SEASON_ID", strconv.Itoa(season))
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("IS_DOCKER", "true")

	writer := NewMockSheetsWriter()
	manager := newSignalingWorkbookManager()

	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), writer, manager, season)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}

	scheduler := NewScheduler(nil)
	orchestrator := scheduler.GetOrchestrator()
	orchestrator.RegisterService("multi_workbook_export", export)

	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, "/?years="+strconv.Itoa(season), http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec

	if err := handleMultiWorkbookExport(re, scheduler); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Errorf("expected the configured season (%d) to be exportable even though the wall "+
			"clock is still %d, got %d: %s", season, now, rec.Code, rec.Body.String())
	}

	// The years branch also runs its export in a background goroutine (SyncForYears, which
	// -- like Sync() -- ends in workbookManager.UpdateMasterIndex). Wait for it the same way
	// TestHandleMultiWorkbookExportDefaultBranchResetsYear does, or t.Cleanup(app.Cleanup)
	// tears the throwaway app down while that goroutine is still mid-query underneath it.
	select {
	case <-manager.done:
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the background export to finish")
	}
}

// TestHandleMultiWorkbookExportExportsTheViewedPriorSeason (scan findings on #3211): Manage >
// Sync's Sheets Export card sends the viewed season as ?year=. While staff view the prior synced
// season it must export that season's workbook (and no globals, like any single-season export),
// not the primary's; a season outside the synced pair is refused like every other staff route.
func TestHandleMultiWorkbookExportExportsTheViewedPriorSeason(t *testing.T) {
	const primary, prior = 2027, 2026
	t.Setenv("CAMPMINDER_SEASON_ID", strconv.Itoa(primary))
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("IS_DOCKER", "true")

	writer := NewMockSheetsWriter()
	manager := newSignalingWorkbookManager()
	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), writer, manager, primary)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	scheduler := NewScheduler(nil)
	scheduler.GetOrchestrator().RegisterService("multi_workbook_export", export)

	post := func(target string) *httptest.ResponseRecorder {
		re := &core.RequestEvent{}
		re.Request = httptest.NewRequest(http.MethodPost, target, http.NoBody)
		rec := httptest.NewRecorder()
		re.Response = rec
		if err := handleMultiWorkbookExport(re, scheduler); err != nil {
			t.Fatalf("handler returned error: %v", err)
		}
		return rec
	}

	if rec := post("/?year=2024"); rec.Code != http.StatusBadRequest {
		t.Errorf("?year=2024 (outside the synced pair) got %d, want 400", rec.Code)
	}

	rec := post("/?year=" + strconv.Itoa(prior))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	select {
	case <-manager.done:
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the background export to finish")
	}
	if _, got := manager.YearWorkbookIDs[prior]; !got {
		t.Errorf("expected the viewed season's (%d) workbook, got %v", prior, manager.YearWorkbookIDs)
	}
	if _, got := manager.YearWorkbookIDs[primary]; got {
		t.Errorf("must not export the primary (%d) while staff view %d, got %v", primary, prior, manager.YearWorkbookIDs)
	}
	if fakeWriterGlobalsWritten(export) {
		t.Error("a single prior-season export must not write globals")
	}
}

// setStatsService is a job whose result a test changes between runs. No client, no season.
type setStatsService struct{ stats Stats }

func (s *setStatsService) Sync(context.Context) error { return nil }
func (s *setStatsService) GetStats() Stats            { return s.stats }

// TestNightlyWritesTheTabsTheHourlyRunChanged is the bug that froze the current season's
// workbook: the hourly run saves the day's sign-ups, so the nightly attendees job finds nothing
// left to change, and an export handed only the nightly's own changes skipped the tab for good.
// Both synced seasons run hourly and nightly, so both are checked.
func TestNightlyWritesTheTabsTheHourlyRunChanged(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("GOOGLE_SHEETS_AUTO_EXPORT", "true")
	t.Setenv("IS_DOCKER", "true")
	withNow(t, time.Date(2026, time.October, 20, 10, 0, 0, 0, time.UTC)) // primary 2027
	client := newTestCampMinderClient(t, 2027)

	o, _ := newRecordingOrchestrator(t, nil, client, "attendees")
	app, w, manager := newExportSchemaApp(t), newGridSheets(), NewMockWorkbookManager()
	manager.YearWorkbookIDs = map[int]string{2027: "book-2027", 2026: "book-2026"}
	exportFor := func(year int) *MultiWorkbookExport {
		exp, err := NewMultiWorkbookExport(app, w, manager, year)
		if err != nil {
			t.Fatal(err)
		}
		return exp
	}
	attendees := &setStatsService{stats: Stats{Created: 5}}
	o.RegisterService("attendees", attendees)
	o.RegisterService("multi_workbook_export", exportFor(2027))
	o.yearServicesFn = func(year int, _ bool) map[string]Service {
		return map[string]Service{"attendees": attendees, "multi_workbook_export": exportFor(year)}
	}

	_ = o.RunHourlySync(context.Background()) // jobs this test registers no service for fail; expected
	attendees.stats = Stats{Skipped: 5}
	if err := o.RunDailySync(context.Background()); err != nil {
		t.Fatal(err)
	}

	for _, book := range []string{"book-2027", "book-2026"} {
		if !w.wrote(book, "Attendees") {
			t.Errorf("%s: the nightly export skipped the Attendees tab the hourly run had changed", book)
		}
		if w.wrote(book, "Bunks") {
			t.Errorf("%s: the Bunks tab was rewritten though no job changed it", book)
		}
	}
}

// TestSundayExportWritesEveryTabOfBothSeasons: a sync a staff member runs in the daytime saves its
// rows without exporting them, the nightly then finds nothing left to change, and the tab stays
// stale. Sunday's run writes every tab, changed or not, for whichever two seasons are active that
// Sunday (owner, 2026-12-23: "both active years, every sunday").
func TestSundayExportWritesEveryTabOfBothSeasons(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("GOOGLE_SHEETS_AUTO_EXPORT", "true")
	t.Setenv("IS_DOCKER", "true")

	for _, tt := range []struct {
		name           string
		saturday       time.Time
		primary, prior int
	}{
		{"after the October rollover", time.Date(2026, time.December, 26, 11, 0, 0, 0, time.UTC), 2027, 2026},
		{"the next summer", time.Date(2028, time.July, 8, 10, 0, 0, 0, time.UTC), 2028, 2027},
	} {
		t.Run(tt.name, func(t *testing.T) {
			withNow(t, tt.saturday)
			o, _ := newRecordingOrchestrator(t, nil, newTestCampMinderClient(t, tt.primary), "attendees")
			app, w, manager := newExportSchemaApp(t), newGridSheets(), NewMockWorkbookManager()
			manager.YearWorkbookIDs = map[int]string{tt.primary: "book-primary", tt.prior: "book-prior"}
			exportFor := func(year int) *MultiWorkbookExport {
				exp, err := NewMultiWorkbookExport(app, w, manager, year)
				if err != nil {
					t.Fatal(err)
				}
				return exp
			}
			unchanged := &setStatsService{stats: Stats{Skipped: 5}}
			o.RegisterService("attendees", unchanged)
			o.RegisterService("multi_workbook_export", exportFor(tt.primary))
			o.yearServicesFn = func(year int, _ bool) map[string]Service {
				return map[string]Service{"attendees": unchanged, "multi_workbook_export": exportFor(year)}
			}

			if err := o.RunDailySync(context.Background()); err != nil {
				t.Fatal(err)
			}
			if w.wrote("book-primary", "Bunks") || w.wrote("book-prior", "Bunks") {
				t.Fatal("the nightly wrote a tab nothing changed, so this proves nothing about Sunday")
			}

			withNow(t, tt.saturday.AddDate(0, 0, 1))
			(&Scheduler{app: app, orchestrator: o}).runWeeklySync()

			for _, book := range []string{"book-primary", "book-prior"} {
				for _, cfg := range GetReadableYearExports() {
					if !w.wrote(book, cfg.SheetName) {
						t.Errorf("%s: Sunday's export skipped the %s tab", book, cfg.SheetName)
					}
				}
			}
			for _, cfg := range GetReadableGlobalExports() {
				if !w.wrote(manager.GlobalsWorkbookID, cfg.SheetName) {
					t.Errorf("globals: Sunday's export skipped the %s tab", cfg.SheetName)
				}
			}
		})
	}
}

// TestSundayRunIsBusyBetweenItsTwoSeasons: no job is running in the moment between the primary's
// export and the prior season's, and a staff press let in there would run beside the second one.
func TestSundayRunIsBusyBetweenItsTwoSeasons(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("GOOGLE_SHEETS_AUTO_EXPORT", "true")
	t.Setenv("IS_DOCKER", "true")
	withNow(t, time.Date(2026, time.December, 27, 10, 0, 0, 0, time.UTC)) // primary 2027

	o, _ := newRecordingOrchestrator(t, nil, newTestCampMinderClient(t, 2027), "multi_workbook_export")
	seasonServices := o.yearServicesFn
	var asked, idle bool
	o.yearServicesFn = func(year int, debug bool) map[string]Service {
		asked = true
		idle = idle || !o.IsAnyQueueBusy()
		return seasonServices(year, debug)
	}
	_ = o.RunWeeklySync(context.Background())

	if !asked {
		t.Fatal("the prior season's export never started")
	}
	if idle {
		t.Error("the queues read as idle between Sunday's two exports: a staff press would start beside the second")
	}
	if o.IsAnyQueueBusy() {
		t.Error("the queues still read as busy after the run")
	}
}

// TestExportFilterAddsTheHourlyJobsTabs pins which runs get the hourly tabs added, and that the
// list follows the hourly jobs: a job added to that cadence brings its exported tables with it,
// and the aid Google Form's, which must never reach a sheet, stay out.
func TestExportFilterAddsTheHourlyJobsTabs(t *testing.T) {
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true") // the aid form job is gated on both
	t.Setenv("AID_GOOGLE_FORM_IDS", "2027:form-id")
	if !slices.Contains(cadenceQueue(CadenceHourly), serviceNameAidGoogleFormResponses) {
		t.Fatal("the aid form job is not in the hourly queue, so this proves nothing about it")
	}
	exported := map[string]bool{}
	for _, cfg := range append(GetReadableYearExports(), GetReadableGlobalExports()...) {
		exported[cfg.Collection] = true
	}
	hourly := map[string]bool{}
	for _, job := range cadenceQueue(CadenceHourly) {
		for _, col := range SyncJobToCollections[job] {
			if exported[col] {
				hourly[col] = true
			}
		}
	}
	for _, col := range []string{"attendees", "persons", "households", "camp_sessions", "bunk_assignments"} {
		if !hourly[col] {
			t.Errorf("%s is no longer written hourly; this test's premise moved", col)
		}
	}

	filterOf := func(trigger string, registered bool) map[string]bool {
		o := newTestOrchestrator(t)
		spy := &changedCollectionsSpy{name: "export_spy"}
		o.RegisterService("export_spy", spy)
		origin := newBatch(trigger)
		if registered {
			o.registerBatch(origin.batchID)
		}
		if err := o.runSyncAndWait(context.Background(), "export_spy", origin); err != nil {
			t.Fatal(err)
		}
		return spy.changed
	}
	for _, trigger := range []string{triggerDaily, triggerManual} {
		if got := filterOf(trigger, true); !maps.Equal(got, hourly) {
			t.Errorf("%s run where nothing changed: filter %v, want the hourly tables %v", trigger, got, hourly)
		}
	}
	if got := filterOf(triggerWeekly, true); got != nil {
		t.Errorf("Sunday's run: filter %v, want nil (export everything)", got)
	}
	if got := filterOf(triggerManual, false); got != nil {
		t.Errorf("a single-job run must still export everything (nil), got %v", got)
	}
}

// TestSyncFailsWhenAYearTabFailsAndCountsAGlobalsOne: a failed year tab fails the run. A failed
// globals tab lets the year data go ahead, but is counted, and a counted error is a failed run
// (applyCompletionStatus).
func TestSyncFailsWhenAYearTabFailsAndCountsAGlobalsOne(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "2025")

	w := newGridSheets()
	export, _ := newWorkbookExport(t, w)
	w.failWrites["Bunks"] = true
	if err := export.Sync(context.Background()); err == nil || export.SyncSuccessful {
		t.Errorf("a failed year tab: err %v, SyncSuccessful %v, want a failed run", err, export.SyncSuccessful)
	}

	w = newGridSheets()
	export, _ = newWorkbookExport(t, w)
	w.failWrites["Divisions"] = true
	if err := export.Sync(context.Background()); err != nil {
		t.Errorf("a failed globals tab must not stop the year data, got %v", err)
	}
	if export.Stats.Errors != 1 {
		t.Errorf("Stats.Errors = %d, want the failed globals tab counted", export.Stats.Errors)
	}
	if !w.wrote(testYear2025SpreadsheetID, "Attendees") {
		t.Error("the year data was not written after a globals failure")
	}
}
