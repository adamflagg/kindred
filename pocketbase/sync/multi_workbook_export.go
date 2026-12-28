package sync

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/search"
)

const (
	// workbookTypeYear is the type identifier for a season's workbook.
	workbookTypeYear = "year"

	// The sheets_workbooks statuses an export stores.
	workbookStatusOK    = "ok"
	workbookStatusError = "error"
)

// WorkbookManagerInterface defines the interface for workbook management.
// This allows mocking in tests while the real WorkbookManager handles
// database storage and Google Sheets API calls.
type WorkbookManagerInterface interface {
	GetOrCreateGlobalsWorkbook(ctx context.Context) (string, error)
	GetOrCreateYearWorkbook(ctx context.Context, year int) (string, error)
	UpdateMasterIndex(ctx context.Context) error
}

// MultiWorkbookExport handles exporting data to multiple Google Sheets workbooks.
// Unlike GoogleSheetsExport which uses a single spreadsheet, this exports:
// - Global tables to a dedicated globals workbook
// - Year-specific tables to per-year workbooks
// - Updates a master index sheet in the globals workbook
type MultiWorkbookExport struct {
	BaseSyncService
	sheetsWriter    SheetsWriter
	workbookManager WorkbookManagerInterface
	year            int
	// changed implements ChangedCollectionsAware: nil means "export everything" (a
	// standalone Run button); a non-nil, possibly-empty map is the changed-collections set
	// for the batch that owns this run, set by the orchestrator before Sync(). See
	// ChangedCollectionsAware's doc comment (orchestrator.go) for why nil and an empty map
	// are different answers.
	changed map[string]bool
}

// NewMultiWorkbookExport creates a new multi-workbook export service.
// The workbookManager handles workbook lifecycle (create, share, track).
func NewMultiWorkbookExport(
	app core.App,
	sheetsWriter SheetsWriter,
	workbookManager WorkbookManagerInterface,
	year int,
) (*MultiWorkbookExport, error) {
	// Get year from environment if not specified
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			return nil, fmt.Errorf("year resolution failed: %w", err)
		}
	}

	return &MultiWorkbookExport{
		BaseSyncService: BaseSyncService{
			App:           app,
			Stats:         Stats{},
			ProcessedKeys: make(map[string]bool),
		},
		sheetsWriter:    sheetsWriter,
		workbookManager: workbookManager,
		year:            year,
	}, nil
}

// SetChangedCollections implements ChangedCollectionsAware. The orchestrator calls this
// before Sync(), the same way it calls SetDryRun and SetYear below -- a Service cannot reach
// back into the orchestrator to ask for the batch's changed set itself.
func (m *MultiWorkbookExport) SetChangedCollections(changed map[string]bool) {
	m.changed = changed
}

// SetYear implements YearSetter. The orchestrator calls this before Sync() so a queued run
// (daily/full/historical) or a Run Phase click can target a year other than whatever
// NewMultiWorkbookExport resolved at construction time.
func (m *MultiWorkbookExport) SetYear(year int) {
	m.year = year
}

// SetDryRun implements DryRunnable. The orchestrator calls this before Sync() the same way it
// calls SetYear and SetChangedCollections above -- see Sync()'s own comment on why dry_run
// means skipping outright rather than computing a preview.
// SetDryRun implements DryRunnable, writing BaseSyncService's promoted DryRun field. There is
// no partial "compute what would export without writing" mode for a spreadsheet write -- the
// write IS the work -- so dry_run=true skips the export outright, and Sync() reports the skip
// visibly (Stats.Skipped, logged) rather than silently doing nothing while reporting success.
//
// The field is the EMBEDDED one on purpose. An earlier revision redeclared `DryRun bool` here
// so TestRealServicesSetDryRunStoresTheFlag's reflection guard could find it; that shadowed
// BaseSyncService's field, leaving the embedded one permanently false while this one was read
// -- a value set in one place and read from another, which is the exact class of bug this
// branch spent seven rounds removing. reflect.FieldByName finds promoted fields, so the guard
// reaches it either way and the shadow bought nothing.
func (m *MultiWorkbookExport) SetDryRun(dryRun bool) {
	m.DryRun = dryRun
}

// Sync implements the Service interface. One entry point for every trigger: the hardcoded
// epilogues RunSyncWithOptions used to run after its service loop are gone, so a full or
// historical run now produces a sync_runs row, a status transition and a completion toast
// like any other job -- and the daily cron inherits the changed-collections skip it never had.
//
// dry_run skips outright rather than computing a preview: there is no partial "compute what
// would export without writing" mode for a spreadsheet write, unlike the PocketBase-writing
// services elsewhere in this package (see e.g. sessions.go's SetDryRun) where dry_run means
// "query CampMinder and compute Stats as usual, skip only the App.Save calls". Skipping had to
// become VISIBLE, not a silent no-op: a dry-run full sync used to 400 outright, because
// MultiWorkbookExport implemented no DryRunnable at all -- kindred#2606-series Task 13 fix
// round 2, Important #5. Stats.Skipped carries the count of sheets that would have been
// considered, so both the sync_runs row and the completion toast read as "skipped", distinct
// from an ordinary no-op (Created/Updated/Deleted/Errors all zero, Skipped also zero) and from
// a real export. Pinned by TestDryRunFullRunSkipsExportVisibly.
//
// Globals go to the shared workbook on the current year only: a historical replay writing
// its year's workbook has no business touching the one shared globals workbook, which the
// current season's own queue already keeps current (spec 2026-08-29-sync-job-registry-design
// §5, "Globals on current year only"). "Current" is resolved via ParseSeasonYear() --
// there is no m.currentSeason() method, and this deliberately doesn't invent one, matching
// every other yearless service in this package (see LodgingAssignmentsSync.activeSeasonYear).
// An unresolvable season fails closed: exporting globals against an unknown year is worse
// than refusing to run at all.
//
// Sync deliberately does NOT delegate to SyncForYears, even though the two look like near
// duplicates. They have different error contracts on purpose: SyncForYears is the export
// button's multi-year admin batch (the multi-workbook-export POST route), where one year
// failing must never abort the others, so every step there logs and continues, and every
// failure, a globals one included, is returned at the end. Sync(), once queued, publishes a
// sync_runs row and a completion toast for THIS run alone -- a fully failed year-data export
// has to surface as a failure, not report green. So Sync() keeps its own body and its own
// asymmetry, matching what it has always done: a globals failure is soft (log, continue to
// year data -- the shared globals workbook lagging by one run is tolerable; it is still counted
// in Stats.Errors), a year-data failure, one tab included, is hard (return the error -- this
// run's own workbook did not get written, and that has to be visible). Do not "simplify" this by
// routing through SyncForYears; that reintroduces the exact defect this comment exists to
// prevent. Pinned by TestSyncGlobalsFailureIsSoftYearDataFailureIsHard and
// TestSyncFailsWhenAYearTabFailsAndCountsAGlobalsOne.
func (m *MultiWorkbookExport) Sync(ctx context.Context) error {
	start := time.Now()
	m.Stats = Stats{}
	m.SyncSuccessful = false

	if m.DryRun {
		skipped := len(GetReadableGlobalExports()) + len(GetReadableYearExports())
		slog.Info("Dry run: skipping Google Sheets export",
			"year", m.year, "sheets_would_have_run", skipped)
		m.Stats.Skipped = skipped
		m.Stats.Duration = int(time.Since(start).Seconds())
		m.SyncSuccessful = true
		return nil
	}

	currentSeason, err := ParseSeasonYear()
	if err != nil {
		return fmt.Errorf("resolving current season: %w", err)
	}

	// 1. Export global tables to the globals workbook, current season only.
	if m.year == currentSeason {
		if err := m.SyncGlobalsOnly(ctx, m.changed); err != nil {
			slog.Error("Failed to export global tables", "error", err)
			// Continue with year-specific data even if globals fail
		}
	}

	// 2. Export year-specific tables to this run's year workbook.
	yearErr := m.SyncYearData(ctx, m.year, m.changed)

	// 3. Older seasons' workbooks lose the retired tabs and columns too, with each export of the
	// current season, like the globals.
	if m.year == currentSeason {
		m.deleteRetiredFromOtherSeasons(ctx)
	}

	// 4. Update master index in globals workbook, after a failure too: it shows each workbook's
	// status.
	if err := m.workbookManager.UpdateMasterIndex(ctx); err != nil {
		slog.Warn("Failed to update master index", "error", err)
		// Don't fail the sync if index update fails
	}

	m.Stats.Duration = int(time.Since(start).Seconds())
	if yearErr != nil {
		return fmt.Errorf("exporting year-specific data: %w", yearErr)
	}
	m.SyncSuccessful = true
	return nil
}

// SyncGlobalsOnly exports only global tables to the globals workbook.
// If changedCollections is non-nil, only exports collections in the map, unless the workbook's
// last export left a tab unwritten (exportEverythingAfterAFailure). A tab that fails is counted
// in Stats.Errors, does not stop the others, and is returned.
func (m *MultiWorkbookExport) SyncGlobalsOnly(ctx context.Context, changedCollections ...map[string]bool) error {
	slog.Info("Starting globals-only export to globals workbook")

	// Extract changedCollections from variadic param (nil means export all)
	var changed map[string]bool
	if len(changedCollections) > 0 {
		changed = changedCollections[0]
	}
	// Before GetOrCreate, which gives a workbook that has no row yet an "ok" one.
	changed = m.exportEverythingAfterAFailure(ctx, workbookTypeGlobals, 0, changed)

	// Get/create globals workbook
	globalsID, err := m.workbookManager.GetOrCreateGlobalsWorkbook(ctx)
	if err != nil {
		m.Stats.Errors++
		return fmt.Errorf("getting globals workbook: %w", err)
	}

	slog.Info("Using globals workbook", "spreadsheet_id", globalsID)

	// Get readable global export configs (no g- prefix)
	configs := GetReadableGlobalExports()
	if len(configs) == 0 {
		slog.Info("No global exports configured")
		return nil
	}

	// Create resolver with global lookups
	resolver := NewFieldResolver()
	if err := m.preloadGlobalLookups(resolver); err != nil {
		slog.Warn("Failed to preload global lookups", "error", err)
	}

	result := m.exportTabs(ctx, NewTableExporter(m.sheetsWriter, resolver, globalsID, 0), configs, changed)

	// Delete default "Sheet1" that Google creates when spreadsheet is made
	if err := m.sheetsWriter.DeleteSheet(ctx, globalsID, "Sheet1"); err != nil {
		slog.Warn("Failed to delete Sheet1 from globals workbook", "error", err)
	}

	// Reorder tabs alphabetically with colors (Index first)
	if err := ReorderGlobalsWorkbookTabs(ctx, m.sheetsWriter, globalsID); err != nil {
		slog.Warn("Failed to reorder globals workbook tabs", "error", err)
	}

	m.storeExportResult(ctx, globalsID, workbookTypeGlobals, 0, &result)

	slog.Info("Globals-only export complete",
		"tables_exported", result.written,
		"tables_failed", len(result.failed),
		"tables_skipped", len(configs)-result.written-len(result.failed),
	)

	return result.err()
}

// SyncYearData exports year-specific tables to the year workbook.
// If changedCollections is non-nil, only exports collections in the map, unless the workbook's
// last export left a tab unwritten (exportEverythingAfterAFailure). A tab that fails is counted
// in Stats.Errors, does not stop the others, and is returned.
func (m *MultiWorkbookExport) SyncYearData(ctx context.Context, year int, changedCollections ...map[string]bool) error {
	slog.Info("Starting year data export", "year", year)

	// Extract changedCollections from variadic param (nil means export all)
	var changed map[string]bool
	if len(changedCollections) > 0 {
		changed = changedCollections[0]
	}
	// Before GetOrCreate, which gives a workbook that has no row yet an "ok" one.
	changed = m.exportEverythingAfterAFailure(ctx, workbookTypeYear, year, changed)

	// Get/create year workbook
	yearID, err := m.workbookManager.GetOrCreateYearWorkbook(ctx, year)
	if err != nil {
		m.Stats.Errors++
		return fmt.Errorf("getting year %d workbook: %w", year, err)
	}

	slog.Info("Using year workbook", "year", year, "spreadsheet_id", yearID)

	// Get readable year export configs (no year prefix)
	configs := GetReadableYearExports()
	if len(configs) == 0 {
		slog.Info("No year-specific exports configured")
		return nil
	}

	// Create resolver with preloaded lookup data
	resolver := NewFieldResolver()
	if err := m.preloadLookups(resolver, year); err != nil {
		slog.Warn("Failed to preload some lookups", "error", err)
	}

	result := m.exportTabs(ctx, NewTableExporter(m.sheetsWriter, resolver, yearID, year), configs, changed)

	// Delete default "Sheet1" that Google creates when spreadsheet is made
	if err := m.sheetsWriter.DeleteSheet(ctx, yearID, "Sheet1"); err != nil {
		slog.Warn("Failed to delete Sheet1 from year workbook", "error", err, "year", year)
	}

	// Remove tabs this exporter no longer writes (it never deletes on its own)
	deleteRetiredTabs(ctx, m.sheetsWriter, yearID)
	deleteRetiredColumns(ctx, m.sheetsWriter, yearID)

	// Reorder tabs alphabetically with colors
	if err := ReorderYearWorkbookTabs(ctx, m.sheetsWriter, yearID); err != nil {
		slog.Warn("Failed to reorder year workbook tabs", "error", err, "year", year)
	}

	m.storeExportResult(ctx, yearID, workbookTypeYear, year, &result)

	slog.Info("Year data export complete",
		"year", year,
		"tables_exported", result.written,
		"tables_failed", len(result.failed),
		"tables_skipped", len(configs)-result.written-len(result.failed),
	)

	return result.err()
}

// exportResult is what one workbook's export did.
type exportResult struct {
	tabs     int      // tabs the workbook is meant to have
	written  int      // tabs written this run
	records  int      // rows across every tab, the ones this run left alone included
	failed   []string // names of the tabs that could not be read or written
	firstErr error    // why the first of them failed; every cause is logged
}

// message says which tabs failed, for staff on Manage > Sheets. "" when none did.
func (r *exportResult) message() string {
	if len(r.failed) == 0 {
		return ""
	}
	return fmt.Sprintf("%d of %d tabs were not written: %s. The next export tries them again.",
		len(r.failed), r.tabs, strings.Join(r.failed, ", "))
}

func (r *exportResult) err() error {
	if len(r.failed) == 0 {
		return nil
	}
	return fmt.Errorf("%d of %d tabs were not written (%s): %w",
		len(r.failed), r.tabs, strings.Join(r.failed, ", "), r.firstErr)
}

// exportTabs writes each config's tab, or every tab when changed is nil. A tab that fails is
// counted in Stats.Errors and the rest go ahead.
func (m *MultiWorkbookExport) exportTabs(
	ctx context.Context, exporter *TableExporter, configs []ExportConfig, changed map[string]bool,
) exportResult {
	result := exportResult{tabs: len(configs)}
	for i := range configs {
		config := &configs[i]
		log := slog.With("collection", config.Collection, "sheet", config.SheetName, "year", exporter.year)

		filter := config.Filter
		if !config.IsGlobal {
			filter = fmt.Sprintf("year = %d", exporter.year)
			if config.Filter != "" {
				filter = fmt.Sprintf("%s && %s", filter, config.Filter)
			}
		}

		// Skip if collection had no changes (when filter is provided)
		if changed != nil && !changed[config.Collection] {
			log.Info("Skipping export - no sync changes")
			result.records += m.countCollection(config.Collection, filter)
			continue
		}

		log.Info("Exporting table")
		records, err := m.queryCollection(config.Collection, filter, 0)
		if err == nil {
			err = exporter.Export(ctx, config, records)
		}
		if err != nil {
			log.Error("Failed to export collection", "error", err)
			m.Stats.Errors++
			result.failed = append(result.failed, config.SheetName)
			if result.firstErr == nil {
				result.firstErr = err
			}
			// The tab still holds its last good write, so it counts toward the total.
			result.records += m.countCollection(config.Collection, filter)
			continue
		}

		result.written++
		result.records += len(records)
		m.Stats.Created += len(records)
	}
	return result
}

// exportEverythingAfterAFailure widens changed to nil, "export everything", for a workbook whose
// last export left a tab unwritten (its row says error), or that no export has filled: it has no
// row yet, or a row with no tabs, which GetOrCreate saved as ok before an export finished
// (UpdateMasterIndex makes the globals one that way). The row outlives a restart, and
// storeExportResult puts it back to ok only when a run wrote every tab it tried, which after a
// failure is all of them.
func (m *MultiWorkbookExport) exportEverythingAfterAFailure(
	ctx context.Context, workbookType string, year int, changed map[string]bool,
) map[string]bool {
	wm, ok := m.workbookManager.(*WorkbookManager)
	if !ok || changed == nil {
		return changed
	}
	wb, err := wm.GetWorkbookByType(ctx, workbookType, year)
	if err != nil {
		slog.Warn("Failed to read the workbook's last status", "type", workbookType, "year", year, "error", err)
		return changed
	}
	if wb == nil || wb.Status == workbookStatusError || wb.TabCount == 0 {
		slog.Info("Exporting every tab: the last export did not finish", "type", workbookType, "year", year)
		return nil
	}
	return changed
}

// storeExportResult records an export on its workbook's row, for Manage > Sheets and the Index tab.
func (m *MultiWorkbookExport) storeExportResult(
	ctx context.Context, spreadsheetID, workbookType string, year int, result *exportResult,
) {
	wm, ok := m.workbookManager.(*WorkbookManager)
	if !ok {
		return
	}
	wb, _ := wm.GetWorkbookByType(ctx, workbookType, year)
	if wb == nil {
		return
	}

	// The actual tab count from Google Sheets, or the last one known when it cannot be read.
	tabCount := wb.TabCount
	if tabs, err := m.sheetsWriter.GetSheetMetadata(ctx, spreadsheetID); err != nil {
		slog.Warn("Failed to count workbook tabs", "type", workbookType, "year", year, "error", err)
	} else {
		tabCount = len(tabs)
	}

	status := workbookStatusOK
	if len(result.failed) > 0 {
		status = workbookStatusError
	}
	if err := wm.UpdateWorkbookStats(ctx, wb.ID, tabCount, result.records, status, result.message()); err != nil {
		slog.Error("Failed to update workbook stats", "type", workbookType, "year", year, "error", err)
	}
}

// SyncForYears exports year-specific tables for the specified years.
// Each year goes to its own workbook.
// If changedCollections is non-nil, only exports collections that had changes.
// A failure does not stop the rest; each is counted in Stats.Errors, and all are returned at the end.
func (m *MultiWorkbookExport) SyncForYears(
	ctx context.Context,
	years []int,
	includeGlobals bool,
	changedCollections ...map[string]bool,
) error {
	// The run's own counts: this instance is long-lived, and the caller files them on its row.
	m.Stats = Stats{}
	m.SyncSuccessful = false

	slog.Info("Starting historical export",
		"years", years,
		"includeGlobals", includeGlobals,
	)

	// Extract changedCollections from variadic param. A nil map passed as the one variadic
	// argument comes through as changed == nil here too, not an empty map -- this is what
	// lets Sync() hand m.changed straight through and still mean "export everything" when
	// no queue has set a filter. Looks accidental; is load-bearing (see
	// ChangedCollectionsAware in orchestrator.go).
	var changed map[string]bool
	if len(changedCollections) > 0 {
		changed = changedCollections[0]
	}

	var errs []error

	// Export globals first if requested
	if includeGlobals {
		if err := m.SyncGlobalsOnly(ctx, changed); err != nil {
			slog.Error("Failed to export globals", "error", err)
			errs = append(errs, err)
			// Continue with year data anyway
		}
	}

	// Export each year to its own workbook
	for _, year := range years {
		if err := m.SyncYearData(ctx, year, changed); err != nil {
			slog.Error("Failed to export year data",
				"year", year,
				"error", err,
			)
			errs = append(errs, err)
			// Continue with other years
		}
	}

	// Update master index after all exports
	if err := m.workbookManager.UpdateMasterIndex(ctx); err != nil {
		slog.Warn("Failed to update master index", "error", err)
	}

	return errors.Join(errs...)
}

// queryCollection queries records from a PocketBase collection.
func (m *MultiWorkbookExport) queryCollection(collection, filter string, limit int) ([]map[string]any, error) {
	records, err := m.App.FindRecordsByFilter(
		collection,
		filter,
		"", // no sort
		limit,
		0, // no offset
	)
	if err != nil {
		return nil, fmt.Errorf("querying %s: %w", collection, err)
	}

	// Convert to map format for generic processing
	result := make([]map[string]any, len(records))
	for i, r := range records {
		data := make(map[string]any)
		data["id"] = r.Id
		for _, field := range r.Collection().Fields {
			data[field.GetName()] = r.Get(field.GetName())
		}
		result[i] = data
	}

	return result, nil
}

// countCollection counts the rows queryCollection would return, without loading them. It feeds a
// status figure only, so a count that fails is logged and reads as 0.
func (m *MultiWorkbookExport) countCollection(collection, filter string) int {
	count := func() (int64, error) {
		col, err := m.App.FindCachedCollectionByNameOrId(collection)
		if err != nil {
			return 0, fmt.Errorf("finding collection: %w", err)
		}
		if filter == "" {
			return m.App.CountRecords(col)
		}
		resolver := core.NewRecordFieldResolver(m.App, col, nil, true)
		expr, err := search.FilterData(filter).BuildExpr(resolver)
		if err != nil {
			return 0, fmt.Errorf("building filter: %w", err)
		}
		return m.App.CountRecords(col, expr)
	}
	n, err := count()
	if err != nil {
		slog.Warn("Failed to count rows", "collection", collection, "error", err)
		return 0
	}
	return int(n)
}

// preloadLookups preloads lookup data for relations (year-scoped).
func (m *MultiWorkbookExport) preloadLookups(resolver *FieldResolver, year int) error {
	// Load sessions (names and CM IDs)
	sessions, err := m.loadSessions(year)
	if err == nil {
		sessionLookup := make(map[string]string)
		sessionCMIDs := make(map[string]int)
		sessionByCMID := make(map[int]string)
		for id, s := range sessions {
			sessionLookup[id] = s.Name
			if cmID := m.getCMIDFromRecord("camp_sessions", id); cmID > 0 {
				sessionCMIDs[id] = cmID
				sessionByCMID[cmID] = s.Name
			}
		}
		resolver.SetLookupData("camp_sessions", sessionLookup)
		resolver.SetCMIDLookupData("camp_sessions", sessionCMIDs)
		resolver.SetCMIDIndexedLookup("camp_sessions", sessionByCMID)
	}

	// Load persons (names, CM IDs, and nested fields)
	persons, err := m.loadPersons(year)
	if err == nil {
		personLookup := make(map[string]string)
		personCMIDs := make(map[string]int)
		personFirstNames := make(map[string]string)
		personLastNames := make(map[string]string)
		for id, p := range persons {
			personLookup[id] = fmt.Sprintf("%s %s", p.FirstName, p.LastName)
			personFirstNames[id] = p.FirstName
			personLastNames[id] = p.LastName
			if cmID := m.getCMIDFromRecord("persons", id); cmID > 0 {
				personCMIDs[id] = cmID
			}
		}
		resolver.SetLookupData("persons", personLookup)
		resolver.SetCMIDLookupData("persons", personCMIDs)
		resolver.SetNestedFieldLookupData("persons", "first_name", personFirstNames)
		resolver.SetNestedFieldLookupData("persons", "last_name", personLastNames)
	}

	// Load person tag definitions (global)
	tagLookup, err := m.loadSimpleLookup("person_tag_defs", "name", "")
	if err == nil {
		resolver.SetLookupData("person_tag_defs", tagLookup)
	}

	// Load bunks (names and CM IDs)
	bunkLookup, bunkCMIDs, err := m.loadLookupWithCMID("bunks", "name", "")
	if err == nil {
		resolver.SetLookupData("bunks", bunkLookup)
		resolver.SetCMIDLookupData("bunks", bunkCMIDs)
	}

	// Load divisions (names and CM IDs)
	divisionLookup, divisionCMIDs, err := m.loadLookupWithCMID("divisions", "name", "")
	if err == nil {
		resolver.SetLookupData("divisions", divisionLookup)
		resolver.SetCMIDLookupData("divisions", divisionCMIDs)
	}

	// Load staff positions (with program_area link for double FK)
	positionLookup, err := m.loadSimpleLookup("staff_positions", "name", "")
	if err == nil {
		resolver.SetLookupData("staff_positions", positionLookup)
	}
	positionToProgramArea, err := m.loadRelationMapping("staff_positions", "program_area")
	if err == nil {
		resolver.SetDoubleFKLookupData("staff_positions", "program_area", positionToProgramArea)
	}

	// Load staff program areas
	programAreaLookup, err := m.loadSimpleLookup("staff_program_areas", "name", "")
	if err == nil {
		resolver.SetLookupData("staff_program_areas", programAreaLookup)
	}

	// Load staff org categories
	orgCategoryLookup, err := m.loadSimpleLookup("staff_org_categories", "name", "")
	if err == nil {
		resolver.SetLookupData("staff_org_categories", orgCategoryLookup)
	}

	// Load session groups (year-scoped)
	sessionGroupFilter := fmt.Sprintf("year = %d", year)
	sessionGroupLookup, sessionGroupCMIDs, err := m.loadLookupWithCMID("session_groups", "name", sessionGroupFilter)
	if err == nil {
		resolver.SetLookupData("session_groups", sessionGroupLookup)
		resolver.SetCMIDLookupData("session_groups", sessionGroupCMIDs)
	}

	// Load financial categories (names and CM IDs)
	categoryLookup, categoryCMIDs, err := m.loadLookupWithCMID("financial_categories", "name", "")
	if err == nil {
		resolver.SetLookupData("financial_categories", categoryLookup)
		resolver.SetCMIDLookupData("financial_categories", categoryCMIDs)
	}

	// Load households (mailing_title and CM IDs, year-scoped)
	householdFilter := fmt.Sprintf("year = %d", year)
	householdLookup, householdCMIDs, err := m.loadLookupWithCMID("households", "mailing_title", householdFilter)
	if err == nil {
		resolver.SetLookupData("households", householdLookup)
		resolver.SetCMIDLookupData("households", householdCMIDs)
	}

	return nil
}

// preloadGlobalLookups preloads lookup data needed for global exports.
func (m *MultiWorkbookExport) preloadGlobalLookups(resolver *FieldResolver) error {
	// Load divisions (for parent_division resolution)
	divisionLookup, divisionCMIDs, err := m.loadLookupWithCMID("divisions", "name", "")
	if err == nil {
		resolver.SetLookupData("divisions", divisionLookup)
		resolver.SetCMIDLookupData("divisions", divisionCMIDs)
	}

	// Load staff program areas (for staff_positions.program_area resolution)
	programAreaLookup, err := m.loadSimpleLookup("staff_program_areas", "name", "")
	if err == nil {
		resolver.SetLookupData("staff_program_areas", programAreaLookup)
	}

	return nil
}

// loadSessions loads all sessions for a year into a map keyed by PB ID.
func (m *MultiWorkbookExport) loadSessions(year int) (map[string]SessionRecord, error) {
	filter := fmt.Sprintf("year = %d", year)
	records, err := m.App.FindRecordsByFilter("camp_sessions", filter, "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading sessions for year %d: %w", year, err)
	}

	sessionMap := make(map[string]SessionRecord)
	for _, r := range records {
		y := 0
		if yearVal := r.Get("year"); yearVal != nil {
			if yearFloat, ok := yearVal.(float64); ok {
				y = int(yearFloat)
			}
		}
		sessionMap[r.Id] = SessionRecord{
			Name:      safeString(r.Get("name")),
			Type:      safeString(r.Get("session_type")),
			StartDate: safeString(r.Get("start_date")),
			EndDate:   safeString(r.Get("end_date")),
			Year:      y,
		}
	}
	return sessionMap, nil
}

// loadPersons loads all persons for a year into a map keyed by PB ID.
func (m *MultiWorkbookExport) loadPersons(year int) (map[string]PersonInfo, error) {
	filter := fmt.Sprintf("year = %d", year)
	records, err := m.App.FindRecordsByFilter("persons", filter, "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading persons for year %d: %w", year, err)
	}

	personMap := make(map[string]PersonInfo)
	for _, r := range records {
		grade := 0
		if gradeVal := r.Get("grade"); gradeVal != nil {
			if gradeFloat, ok := gradeVal.(float64); ok {
				grade = int(gradeFloat)
			}
		}
		personMap[r.Id] = PersonInfo{
			FirstName: safeString(r.Get("first_name")),
			LastName:  safeString(r.Get("last_name")),
			Gender:    safeString(r.Get("gender")),
			Grade:     grade,
		}
	}
	return personMap, nil
}

// loadLookupWithCMID loads a lookup with both display name and CM ID.
func (m *MultiWorkbookExport) loadLookupWithCMID(
	collection, field, filter string,
) (lookup map[string]string, cmids map[string]int, err error) {
	records, err := m.App.FindRecordsByFilter(collection, filter, "", 0, 0)
	if err != nil {
		return nil, nil, fmt.Errorf("loading lookup from %s: %w", collection, err)
	}

	lookup = make(map[string]string)
	cmids = make(map[string]int)
	for _, r := range records {
		lookup[r.Id] = safeString(r.Get(field))
		if cmID := r.Get("cm_id"); cmID != nil {
			if cmIDFloat, ok := cmID.(float64); ok {
				cmids[r.Id] = int(cmIDFloat)
			}
		}
	}
	return lookup, cmids, nil
}

// loadRelationMapping loads a mapping from a collection's relation field.
func (m *MultiWorkbookExport) loadRelationMapping(collection, relationField string) (map[string]string, error) {
	records, err := m.App.FindRecordsByFilter(collection, "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading relation mapping from %s: %w", collection, err)
	}

	mapping := make(map[string]string)
	for _, r := range records {
		relatedID := safeString(r.Get(relationField))
		mapping[r.Id] = relatedID
	}
	return mapping, nil
}

// getCMIDFromRecord gets the CM ID for a record in a collection.
func (m *MultiWorkbookExport) getCMIDFromRecord(collection, pbID string) int {
	record, err := m.App.FindRecordById(collection, pbID)
	if err != nil {
		return 0
	}
	if cmID := record.Get("cm_id"); cmID != nil {
		if cmIDFloat, ok := cmID.(float64); ok {
			return int(cmIDFloat)
		}
	}
	return 0
}

// loadSimpleLookup loads a simple name lookup from a collection.
func (m *MultiWorkbookExport) loadSimpleLookup(collection, field, filter string) (map[string]string, error) {
	records, err := m.App.FindRecordsByFilter(collection, filter, "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading lookup from %s: %w", collection, err)
	}

	lookup := make(map[string]string)
	for _, r := range records {
		lookup[r.Id] = safeString(r.Get(field))
	}
	return lookup, nil
}

// retiredExportTabs are tabs the year export once wrote and no longer may.
// The exporter never deletes a tab it stopped writing, so each retired tab is
// removed from existing workbooks by exact name (owner ruling 2026-12-10: the
// raw ledger and the aid applications must not sit in the wider-audience
// Exports folder; 2026-12-23: nor every custom answer; 2026-12-26: nor what families
// answered about their home and background). Exact names only, never a pattern.
var retiredExportTabs = []string{
	"Financial Transactions", "FA Applications", "Person Custom Values", "Household Custom Values",
	"Household Demographics",
}

// retiredExportColumn is one column of one tab, by exact name.
type retiredExportColumn struct{ Tab, Header string }

// retiredExportColumns are columns a season's tab once had and no longer may. An export drops one
// only when it writes that tab again: a season whose rows did not change skips it, and an older
// season is not exported at all. So each is deleted from existing workbooks too (owner ruling
// 2026-12-23: what staff are paid goes, in every season).
var retiredExportColumns = []retiredExportColumn{{Tab: "Staff", Header: "Salary"}}

// deleteRetiredColumns deletes each retired column from a year workbook. DeleteColumn is
// idempotent. Failures are logged, do not stop the export, and are tried again by the next run.
func deleteRetiredColumns(ctx context.Context, w SheetsWriter, spreadsheetID string) {
	for _, col := range retiredExportColumns {
		if err := w.DeleteColumn(ctx, spreadsheetID, col.Tab, col.Header); err != nil {
			slog.Warn("Failed to delete retired export column",
				"tab", col.Tab, "column", col.Header, "spreadsheet", spreadsheetID, "error", err)
		}
	}
}

// deleteRetiredTabs deletes each retired tab from a year workbook. DeleteSheet is
// idempotent, so a workbook without them is a no-op. Failures are logged and do
// not stop the export or the remaining tabs.
func deleteRetiredTabs(ctx context.Context, w SheetsWriter, spreadsheetID string) {
	for _, name := range retiredExportTabs {
		if err := w.DeleteSheet(ctx, spreadsheetID, name); err != nil {
			slog.Warn("Failed to delete retired export tab", "tab", name, "error", err)
			continue
		}
		slog.Info("Retired export tab delete requested (no-op if absent)", "tab", name, "spreadsheet", spreadsheetID)
	}
}

// deleteRetiredFromOtherSeasons deletes the retired tabs and columns from every season workbook but
// this run's, whose own export does it. The automatic runs export two seasons, or none while
// GOOGLE_SHEETS_AUTO_EXPORT is off, so an older one would keep them until somebody exported that
// season again. A workbook with none costs a few reads. A failure is logged and tried again by the
// next export.
func (m *MultiWorkbookExport) deleteRetiredFromOtherSeasons(ctx context.Context) {
	wm, ok := m.workbookManager.(*WorkbookManager)
	if !ok {
		return
	}
	workbooks, err := wm.ListAllWorkbooks(ctx)
	if err != nil {
		slog.Warn("Failed to list workbooks for retired tabs", "error", err)
		return
	}
	isRetired := func(tab SheetInfo) bool { return slices.Contains(retiredExportTabs, tab.Title) }
	for i := range workbooks {
		wb := &workbooks[i]
		if wb.WorkbookType != workbookTypeYear || wb.Year == m.year {
			continue
		}
		tabs, err := m.sheetsWriter.GetSheetMetadata(ctx, wb.SpreadsheetID)
		if err != nil {
			slog.Warn("Failed to look for retired tabs", "year", wb.Year, "error", err)
			continue
		}
		deleteRetiredColumns(ctx, m.sheetsWriter, wb.SpreadsheetID)
		if !slices.ContainsFunc(tabs, isRetired) {
			continue
		}
		deleteRetiredTabs(ctx, m.sheetsWriter, wb.SpreadsheetID)

		if tabs, err = m.sheetsWriter.GetSheetMetadata(ctx, wb.SpreadsheetID); err == nil {
			err = wm.UpdateTabCount(ctx, wb.ID, len(tabs))
		}
		if err != nil {
			slog.Warn("Failed to store the tab count", "year", wb.Year, "error", err)
		}
	}
}
