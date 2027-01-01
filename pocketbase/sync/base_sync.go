// Package sync provides synchronization services between CampMinder and PocketBase
package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"time"

	"github.com/camp/kindred/pocketbase/campminder"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// errRejectedRecord is the sentinel kindred#2292 gives to wrapper functions whose
// callee can fail two different ways -- a per-record transform rejection
// (malformed or missing upstream data) or an infrastructure failure (a local
// App.Save/App.Delete that did not complete) -- through the same `error` return.
//
// A wrapper marks a rejection by wrapping this sentinel: `fmt.Errorf("%w: reason",
// errRejectedRecord)`. Its call site then branches on `errors.Is(err,
// errRejectedRecord)` to choose Stats.Rejected (warn-only, kindred#2284/#2295) over
// Stats.Errors (zero tolerance). An error that reaches the call site WITHOUT this
// sentinel is always infrastructure -- that is the default, not an opt-in -- so a
// wrapper that adds a new failure path is safe by construction unless it
// deliberately wraps errRejectedRecord.
var errRejectedRecord = errors.New("record rejected")

// errRelationNotFound marks a required link whose row Kindred does not have. Any other error from
// PopulateRelations is a failed read, which says nothing about whether the row exists.
var errRelationNotFound = errors.New("relation not found")

// RelationConfig defines configuration for populating a relation field
type RelationConfig struct {
	FieldName  string // The field name in the record (e.g., "person", "session")
	Collection string // The collection to search (e.g., "persons", "camp_sessions")
	CMID       int    // The CampMinder ID to look up
	Required   bool   // Whether to return error if relation not found
}

// Standard page sizes for sync operations
const (
	// SmallPageSize is for API endpoints with known limitations (e.g., bunk plans)
	SmallPageSize = 10
	// DefaultPageSize is a reasonable default for most sync operations
	DefaultPageSize = 100
	// LargePageSize is for high-volume sync operations that can handle larger batches
	LargePageSize = 500
)

// sortByID is the sort argument every paged FindRecordsByFilter read in this
// package should pass. PocketBase adds an ORDER BY only when the sort argument
// is non-empty (core/record_query.go), so an empty one leaves the row order up
// to whichever index the SQLite planner picks -- which is not stable ACROSS the
// separate per-page queries a paged read issues, so a plan change between pages
// can skip or repeat rows. `id` is unique, so it is a total order.
//
// Promoted from one service's file (kindred#2286) to here in kindred#2338,
// so every service in the package can use one constant instead of redeclaring it
// (or worse, a bare "id" string literal) per file.
const sortByID = "id"

// JSON null string representation for field comparison
const jsonNullString = "null"

// BaseSyncService provides common functionality for all sync services
type BaseSyncService struct {
	App            core.App
	Client         *campminder.Client
	Stats          Stats
	failedLookup   error           // The run's first failed LookupRelation or LookupBunkPlan (failedRunError)
	SyncSuccessful bool            // Track if the main sync operation succeeded
	ProcessedKeys  map[string]bool // Track processed composite keys for orphan detection
	FieldDiffStats map[string]int  // Track which fields cause updates (for debugging)
	Debug          bool            // Enable verbose debug logging
	// DryRun, when true, makes every write helper below (ProcessSimpleRecord,
	// ProcessSimpleRecordGlobal, ProcessCompositeRecord, deleteOrphans,
	// DeleteOrphansFromPreloaded) compute its result and update Stats exactly as
	// a normal run would, but skip the App.Save / App.Delete call that would
	// persist it (kindred#2351). Gating lives at those eight call sites.
	//
	// Deliberately NOT paired with a promoted SetDryRun method here. BaseSyncService is
	// embedded by several services outside kindred#2351's twelve -- bunk_requests (which
	// carries SyncedSeasonsOnly in syncJobMeta, so it IS reachable through the unified
	// dry_run endpoint on a current-year run) and request_processor (whose Sync() delegates to
	// a remote FastAPI call this field cannot gate at all) among them. An exported SetDryRun
	// on this type would be PROMOTED to every one of those embedders automatically, making
	// each silently satisfy DryRunnable whether or not its own writes are actually gated --
	// the exact "compiles, therefore looks safe, but still runs wet" trap kindred#2334 was
	// about, discovered here by TestEmbeddingBaseSyncServiceDoesNotLeakDryRunnable. Every
	// service this issue actually wires declares its OWN three-line SetDryRun that sets this
	// field directly (e.g. session_groups.go); a service that does not declare one stays
	// correctly unsupported and gets the honest 400.
	DryRun bool
	// keepOrphans, when true, turns every sweep this type owns into a no-op for the run. Three
	// runs set it: the weekly all-seasons re-sync, on the jobs whose deletes would cascade into
	// history an older season never rebuilds (all_seasons_resync.go); the hourly run
	// (hourlyOrphanKeeper); and a historical replay (keepOrphansForReplay, replay_orphans.go). Set
	// through setKeepOrphans or keepOrphansForReplay, never from a request.
	keepOrphans bool
	// countKeptOrphans, set only with keepOrphans, makes a kept sweep scan read-only and log how
	// many rows it kept. A historical replay sets both (keepOrphansForReplay); the hourly run and
	// the all-seasons pass skip the scan.
	countKeptOrphans bool
	// createOnly, set for a run of a closed season (setClosedSeasonCreateOnly,
	// closed_season_create_only.go), makes a service's upsert create a missing row but leave a
	// stored one as it is, counting it on Stats.WouldUpdate. Only the custom-values services
	// read it; set through their setClosedSeasonRun, never from a request.
	createOnly bool
	// deleteOrphanRow, when set, replaces deleteOrphans' plain App.Delete of one orphan. The
	// custom-values services set it so that a cabin value and the record of its being cleared go
	// together (cabinClears.deleteRow).
	deleteOrphanRow func(record *core.Record) error
	// earlierRejected is how many records the run had rejected before the list it is on, set by the
	// jobs that fill several tables from one Stats (staff_lookups, financial_lookups). A guard must
	// not take another list's rejections for the reason this one is short.
	earlierRejected int
}

// NewBaseSyncService creates a new base sync service
func NewBaseSyncService(app core.App, client *campminder.Client) BaseSyncService {
	return BaseSyncService{
		App:            app,
		Client:         client,
		Stats:          Stats{},
		SyncSuccessful: false,
		ProcessedKeys:  make(map[string]bool),
		FieldDiffStats: make(map[string]int),
	}
}

// LogSyncStart logs the start of a sync with the season
func (b *BaseSyncService) LogSyncStart(serviceName string) {
	slog.Info("Starting sync", "service", serviceName, "season", b.Client.GetSeasonID())
}

// LogSyncComplete logs the completion of a sync with standardized format
func (b *BaseSyncService) LogSyncComplete(serviceName string, extraStats ...string) {
	// Build the base stats string
	statsStr := fmt.Sprintf("created=%d, updated=%d, skipped=%d, errors=%d",
		b.Stats.Created, b.Stats.Updated, b.Stats.Skipped, b.Stats.Errors)

	// Add any extra stats
	if len(extraStats) > 0 {
		statsStr = strings.Join(extraStats, ", ") + ", " + statsStr
	}

	slog.Info("Sync complete", "service", serviceName, "stats", statsStr)
}

// LogSyncCompleteWithExpansion logs sync completion for services that expand records
func (b *BaseSyncService) LogSyncCompleteWithExpansion(
	serviceName string,
	fetchedCount int,
	expandedCount int,
	extraStats ...string,
) {
	// Build stats showing both fetched and expanded counts
	statsStr := fmt.Sprintf("fetched=%d templates, expanded=%d assignments, created=%d, updated=%d, skipped=%d, errors=%d",
		fetchedCount, expandedCount, b.Stats.Created, b.Stats.Updated, b.Stats.Skipped, b.Stats.Errors)

	// Add any extra stats
	if len(extraStats) > 0 {
		statsStr = strings.Join(extraStats, ", ") + ", " + statsStr
	}

	// Also update the Expanded stat for JSON output
	b.Stats.Expanded = expandedCount

	slog.Info("Sync complete", "service", serviceName, "stats", statsStr)
}

// GetStats returns the current stats for the sync service
func (b *BaseSyncService) GetStats() Stats {
	return b.Stats
}

// SetDebug enables or disables debug logging
func (b *BaseSyncService) SetDebug(debug bool) {
	b.Debug = debug
}

// DebugLog logs a message at INFO level only when Debug is enabled
func (b *BaseSyncService) DebugLog(msg string, args ...any) {
	if b.Debug {
		slog.Info("[DEBUG] "+msg, args...)
	}
}

// ClearProcessedKeys resets the processed keys tracker
func (b *BaseSyncService) ClearProcessedKeys() {
	clear(b.ProcessedKeys)
}

// TrackProcessedKey adds a composite key to the processed keys map
func (b *BaseSyncService) TrackProcessedKey(id any, year int) {
	compKey := CompositeKey(id, year)
	b.ProcessedKeys[compKey] = true
}

// IsKeyProcessed checks if a key has already been processed in the current sync run
func (b *BaseSyncService) IsKeyProcessed(id any, year int) bool {
	compKey := CompositeKey(id, year)
	return b.ProcessedKeys[compKey]
}

// TrackProcessedCompositeKey adds a pre-built composite key to the processed keys map
func (b *BaseSyncService) TrackProcessedCompositeKey(compositeKey string, year int) {
	// Append year to make it year-scoped
	yearScopedKey := fmt.Sprintf("%s|%d", compositeKey, year)
	b.ProcessedKeys[yearScopedKey] = true
}

// DeleteOrphans deletes records that exist in PocketBase but weren't processed from CampMinder
// This method now uses the base class ProcessedKeys for tracking
// Parameters:
//   - collection: The PocketBase collection name
//   - getIDFunc: Function to extract the composite key from a record for comparison
//   - entityName: Human-readable name for logging (e.g., "session", "attendee")
//   - filter: Optional filter to restrict which records to check for orphans (e.g., "year = 2025")
//
// It has no collapse guard: an empty CampMinder answer clears the table. No job calls it any more. A
// job sweeps with sweepList, or with DeleteOrphansGuarded when its key has several parts.
func (b *BaseSyncService) DeleteOrphans(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
) error {
	return b.deleteOrphans(collection, getIDFunc, entityName, filter, nil, nil, false)
}

// retiredAtField is the marker a sweep stamps on a row CampMinder stopped returning, instead of
// deleting it: every person and household, and every session something still references (owner
// ruling OD-08 = (a), 2026-12-08, generalizing ruling C's staff-linked persons, #3303). The date
// is the night Kindred first noticed the row missing. Empty means live. The row keeps every link,
// and a later sync that sees it again clears the marker.
const retiredAtField = "retired_at"

// RetireOrphans is DeleteOrphans for a collection some of whose orphans are retired or kept rather
// than deleted: decide picks each orphan's fate. It takes no collapse guard, so its one caller,
// sessions, never reaches it with an empty list. The collection must carry a retiredAtField date
// field.
func (b *BaseSyncService) RetireOrphans(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
	decide func(record *core.Record) orphanFate,
) error {
	return b.deleteOrphans(collection, getIDFunc, entityName, filter, nil, decide, false)
}

// RetireOrphansGuarded is DeleteOrphansGuarded for a collection some of whose orphans are retired
// rather than deleted: retireIf decides per orphan. A retired orphan gets retired_at stamped and
// keeps every link; the rest are deleted exactly as DeleteOrphansGuarded deletes them. The scan
// reads only live rows, so a row already retired keeps the date it was first retired and does not
// count toward the guard's denominator. Every guard still applies: a run that keeps its orphans,
// a failed sync, a rejection and a collapse all leave every row as it is. The collection must
// carry a retiredAtField date field.
func (b *BaseSyncService) RetireOrphansGuarded(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
	guard OrphanSweepGuard,
	retireIf func(record *core.Record) bool,
) error {
	return b.deleteOrphans(collection, getIDFunc, entityName, filter, &guard, retireOrDelete(retireIf), false)
}

// orphanFate is what a sweep does with one orphan.
type orphanFate int

const (
	orphanDelete orphanFate = iota
	orphanRetire
	// orphanKeep leaves the row live and unwritten: a closed season's orphan something still
	// references (retireUnreferencedOrphans), and a cancelled session (sessionFate).
	orphanKeep
)

// retireOrDelete is RetireOrphansGuarded's retireIf as a fate: retire what it picks, delete the rest.
func retireOrDelete(retireIf func(record *core.Record) bool) func(*core.Record) orphanFate {
	return func(record *core.Record) orphanFate {
		if retireIf(record) {
			return orphanRetire
		}
		return orphanDelete
	}
}

// retireUnreferencedOrphans is a CLOSED season's sweep, for persons and camp_sessions (owner
// rulings 12-08 walk #64 = A, narrowed 12-10 "173 A"): it never deletes. An orphan something
// still references (referencedBy, closedSeasonFate) is kept live and the log names the reference;
// every other orphan is retired, logged with its entity, year and CampMinder id, and counted on
// Stats.Updated, a dry run's would-retire rows included. guard may be nil; every other guard
// (a kept run, a failed sync, a rejection, a collapse) applies as in RetireOrphansGuarded. The
// collection must carry a retiredAtField date field.
func (b *BaseSyncService) retireUnreferencedOrphans(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
	guard *OrphanSweepGuard,
	referencedBy func(app core.App, record *core.Record) (string, error),
) error {
	return b.deleteOrphans(collection, getIDFunc, entityName, filter, guard,
		closedSeasonFate(b.App, entityName, referencedBy), true)
}

// closedSeasonFate decides a closed-season orphan: kept when referencedBy finds a reference, or
// cannot tell (a retire hides the row from readers that skip retired rows, so an unverified one
// stays live), and retired otherwise. Each kept orphan is logged with what keeps it.
func closedSeasonFate(app core.App, entityName string,
	referencedBy func(app core.App, record *core.Record) (string, error),
) func(*core.Record) orphanFate {
	return func(record *core.Record) orphanFate {
		where, err := referencedBy(app, record)
		attrs := append([]any{"entity", entityName}, cmIDYearAttrs(record)...)
		if err != nil {
			slog.Warn("Orphan kept: could not tell whether it is still referenced, so it is not retired",
				append(attrs, "error", err)...)
			return orphanKeep
		}
		if where != "" {
			slog.Info("Orphan kept: referenced by "+where, append(attrs, "referenced_by", where)...)
			return orphanKeep
		}
		return orphanRetire
	}
}

// cmIDYearAttrs are a record's CampMinder id and year as log attributes, for the collections that
// carry them.
func cmIDYearAttrs(record *core.Record) []any {
	var attrs []any
	for _, field := range []string{"cm_id", "year"} {
		if record.Collection().Fields.GetByName(field) != nil {
			attrs = append(attrs, field, record.GetInt(field))
		}
	}
	return attrs
}

// DeleteOrphansGuarded is DeleteOrphans with a collapse guard in front of the
// deletes: the sweep is abandoned, and an error returned, when this run's
// computed set is too small to be believed (see OrphanSweepGuard).
//
// It is a separate entry point rather than a change to DeleteOrphans because the
// guard needs the caller to vouch that len(ProcessedKeys) is comparable to the
// rows the filter selects. That holds for the services that clear the tracker
// per run and key it to exactly one collection and one year; it does not hold
// for a caller that sweeps several collections from one tracker, or one that
// sweeps every year from a single season's keys. Opting in keeps the guard's
// denominator honest.
func (b *BaseSyncService) DeleteOrphansGuarded(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
	guard OrphanSweepGuard,
) error {
	return b.deleteOrphans(collection, getIDFunc, entityName, filter, &guard, nil, false)
}

// sweepList is DeleteOrphansGuarded for a job that fills a table from one short CampMinder list.
// Such a list is never empty once it has rows, and nothing takes away half of a long one, so either
// is a broken answer: a refused sweep is returned, and fails the run. A read of the sweep that fails
// is counted in Stats.Errors, which fails the run too.
//
// It stays apart from DeleteOrphansGuarded because that one's callers build the same key twice, and
// declare both (grain.go). Here both sides are CompositeKey of the record's one identifier.
//
// year is 0 for a table without seasons.
func (b *BaseSyncService) sweepList(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
	year int,
) error {
	guard := OrphanSweepGuard{
		Entity:   collection,
		Year:     year,
		Computed: len(b.ProcessedKeys),
		Hint:     "CampMinder's list came back empty or far too short. Nothing was deleted; run the job again",
	}
	err := b.deleteOrphans(collection, getIDFunc, entityName, filter, &guard, nil, false)
	if isSweepRefusal(err) {
		return wrapOrphanSweepError(err)
	}
	if err != nil {
		slog.Error("Error deleting orphans", "collection", collection, "error", err)
		b.Stats.Errors++
	}
	return nil
}

// skipSweepForRejections reports whether this run rejected a record, which makes
// every sweep the service performs unsafe, and logs the reason when it did.
//
// It reads b.Stats rather than taking a count, so it holds for every caller of
// every entry point on this type -- including sweeps written after it. The
// alternative, a Rejected field each call site fills in, is a line every rejecting
// service has to remember, and forgetting it is silent: the sweep runs and the row
// is gone (kindred#2295).
//
// These six entry points -- the three DeleteOrphans forms, sweepList, RetireOrphans and
// RetireOrphansGuarded -- are the whole exposed surface. The one hand-rolled sweep a rejecting service owns,
// PersonsSync.deleteHouseholdOrphans, is structurally exempt rather than overlooked --
// it builds its key set upstream of the transform that rejects, so nothing is ever
// missing from it. The reasoning is at that function. The services that carry their own
// deleteOrphans without embedding this type at all are out of reach entirely; see
// OrphanSweepGuard's doc, which names them.
//
// The count is service-scoped, not collection-scoped, so in a service that syncs
// several collections from one Stats -- staff_lookups syncs three, financial_lookups
// two -- a rejection in the first also stops the sweeps of the later ones. That is
// blunter than it needs to be and it is deliberate: it can only ever skip more
// sweeps, never delete more rows, and per-collection counters are a much larger
// change than the defect warrants.
//
// This answers only "did we reject". Whether a Check refusal survives the rejection
// is a separate question, decided by RejectionsExplainShortfall in deleteOrphans.
func (b *BaseSyncService) skipSweepForRejections(entityName string, guard *OrphanSweepGuard) bool {
	skip := OrphanSweepGuard{Entity: entityName, Rejected: b.Stats.Rejected}
	if guard != nil {
		skip.Year = guard.Year
	}

	reason := skip.SkipReason()
	if reason == "" {
		return false
	}

	slog.Warn("Orphan sweep skipped: records were rejected, so the computed set is incomplete",
		"entity", entityName, "rejected", b.Stats.Rejected, "detail", reason)
	return true
}

// orphanCandidate is the minimum needed to delete and log one orphan later.
// Deliberately not the *core.Record: a year of person_custom_values is ~157k
// rows, and holding them all to delete a handful is how a sweep turns into an
// OOM.
type orphanCandidate struct {
	id   string
	key  string
	name string
}

// deleteOrphans runs the sweep in two phases: a read-only scan that collects the
// orphans, then the deletes.
//
// The split is what fixes the skipping. The old loop paginated with OFFSET --
// page N read at offset (N-1)*perPage -- while deleting inside the loop, so
// every delete shrank the result set the next offset was measured against and
// slid that many unread records past the cursor, permanently. A full page of
// orphans skipped a whole page each time round. A scan that writes nothing
// cannot move its own cursor, whatever the paging scheme.
//
// The split is also what makes the guard possible: a ratio over
// rows-inspected-so-far means nothing mid-scan, and by the time a partial
// collapse became visible a delete-as-you-go loop would already have deleted
// most of the year.
//
// The scan is additionally KEYSET (cursor) paginated -- ordered by id, each page
// asking for id > the last id seen -- rather than by offset. That is a separate
// point and worth keeping: the old sort was "-created", which is not a unique
// ordering, and LIMIT/OFFSET over a non-unique ORDER BY may repeat or skip rows
// across page boundaries entirely on its own. Keyset over the primary key has no
// such boundary, and it keeps the sweep correct if anyone ever moves a delete
// back inside the scan.
//
// decide, when set (RetireOrphans, RetireOrphansGuarded, retireUnreferencedOrphans), picks each
// orphan's fate: the scan reads only live rows, a retired orphan is stamped retired_at and saved
// instead of deleted, and a kept one is left as it is. Nil deletes every orphan. countDryRunRetires
// counts a dry run's would-retire rows on Stats.Updated, as a wet run counts its retires; only the
// closed-season sweep sets it, so the live seasons' dry runs count as they always have.
func (b *BaseSyncService) deleteOrphans(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
	guard *OrphanSweepGuard,
	decide func(record *core.Record) orphanFate,
	countDryRunRetires bool,
) error {
	if decide != nil {
		filter = liveRowsFilter(filter)
	}
	if b.keptOrphans(entityName, func() (int, error) {
		orphans, _, _, err := b.collectOrphans(collection, getIDFunc, entityName, filter)
		return len(orphans), err
	}) {
		return nil
	}

	// Only delete orphans if the sync was successful
	if !b.SyncSuccessful {
		slog.Info("Skipping orphan deletion due to sync failure", "entity", entityName)
		return nil
	}

	// The unguarded entry point vouches for no computed set, so there is no
	// shortfall to do arithmetic on and no Check to mask. A rejection skips
	// outright, and it does so before the scan because nothing below can change
	// the answer.
	if guard == nil && b.skipSweepForRejections(entityName, nil) {
		return nil
	}

	orphans, inspected, seen, err := b.collectOrphans(collection, getIDFunc, entityName, filter)
	if err != nil {
		return err
	}

	if guard != nil {
		// Check still runs, and its refusal still stands -- UNLESS the rejections
		// account for the whole shortfall. Skipping ahead of Check would let one
		// rejection turn an unrelated collapse into a warning; failing on Check
		// first would turn warn-only rejections into a red run. The accounting is
		// what separates the two, with no threshold guessed (kindred#2299).
		guard.Rejected = b.Stats.Rejected - b.earlierRejected
		if guardErr := guard.Check(inspected); guardErr != nil &&
			!guard.RejectionsExplainShortfall(inspected) {
			return guardErr
		}

		// RejectionsExplainShortfall's arithmetic can be fooled by a
		// duplicate-in-run rejection that never shrank Computed (kindred#2325,
		// documented on that method). It does not matter here: whatever the
		// arithmetic decided above, a Rejected > 0 still routes through
		// skipSweepForRejections below, which abandons the sweep outright. A
		// masked refusal can only turn a failed run into a warned one -- it can
		// never reach the delete loop past this point.
		if b.skipSweepForRejections(entityName, guard) {
			return nil
		}
	}

	// Rows were read but NONE could be keyed. This is the one collapse the guard
	// structurally cannot catch: its denominator is `inspected`, which counts only
	// keyable rows, so a total mapping failure presents to Check as an empty table
	// rather than as a collapse. The sweep is safe -- `orphans` is empty, nothing
	// is deleted -- but without this line it is indistinguishable in the log from
	// a healthy year with no orphans, and three services' operator hints point
	// here by name. Warn and stop: the "no orphans found" message below would be
	// a lie about a run that inspected nothing.
	if seen > 0 && inspected == 0 {
		slog.Warn("Orphan sweep skipped: no record could be keyed, so the upstream mapping has collapsed",
			"entity", entityName, "collection", collection, "records_read", seen,
			"detail", "unkeyable records -- deleting nothing; check the sync that builds this key")
		return nil
	}

	orphanCount, retiredCount, keptCount := 0, 0, 0
	for _, candidate := range orphans {
		record, findErr := b.App.FindRecordById(collection, candidate.id)
		if findErr != nil {
			slog.Warn("Orphaned record vanished before deletion",
				"entity", entityName, "id", candidate.key, "error", findErr)
			continue
		}

		fate := orphanDelete
		if decide != nil {
			fate = decide(record)
		}
		if fate == orphanKeep {
			keptCount++
			continue
		}
		retire := fate == orphanRetire
		if retire {
			slog.Info("Retiring orphaned record", append([]any{"entity", entityName, "name", candidate.name,
				"id", candidate.key}, cmIDYearAttrs(record)...)...)
		} else {
			slog.Info("Deleting orphaned record", "entity", entityName, "name", candidate.name, "id", candidate.key)
		}

		if b.DryRun {
			orphanCount++
			if retire {
				retiredCount++
				if countDryRunRetires {
					b.Stats.Updated++
				}
			}
			continue
		}

		if retire {
			// A save, not a delete, so every link to the row survives. Counted as an update:
			// the row changed, and the run's caches are invalidated like any other change.
			record.Set(retiredAtField, types.NowDateTime())
			if err := b.App.Save(record); err != nil {
				slog.Error("Failed to retire orphaned record", "entity", entityName, "id", candidate.key, "error", err)
				b.Stats.Errors++
				continue
			}
			orphanCount++
			retiredCount++
			b.Stats.Updated++
			continue
		}

		// Counted AFTER the delete lands. A failed delete leaves the row on disk,
		// and reporting it as deleted tells an operator the opposite of the truth.
		deleteRow := b.deleteOrphanRow
		if deleteRow == nil {
			deleteRow = func(r *core.Record) error { return b.App.Delete(r) }
		}
		if err := deleteRow(record); err != nil {
			slog.Error("Failed to delete orphaned record", "entity", entityName, "id", candidate.key, "error", err)
			b.Stats.Errors++
			continue
		}
		orphanCount++
		// Into the run's deleted_count (sync_runs), which campership To place reads as its "records removed
		// since" tripwire (D16b). A dry run deletes nothing, so it counts nothing there.
		b.Stats.Deleted++
	}

	switch {
	case retiredCount > 0 || keptCount > 0:
		slog.Info("Swept orphaned records", "entity", entityName,
			"deleted", orphanCount-retiredCount, "retired", retiredCount, "kept_referenced", keptCount)
	case orphanCount > 0:
		slog.Info("Deleted orphaned records", "entity", entityName, "count", orphanCount)
	default:
		slog.Info("No orphaned records found", "entity", entityName)
	}

	return nil
}

// withoutRetiredCMIDs drops the CampMinder ids of a season's retired rows (OD-08) from a list
// that drives per-record CampMinder calls. CampMinder no longer returns a retired record, so
// asking for it only logs an error, or lets an orphan sweep delete what Kindred kept.
func withoutRetiredCMIDs(app core.App, collection string, year int, ids []int) ([]int, error) {
	if len(ids) == 0 {
		return ids, nil
	}
	// Only cm_id is read: retired rows are never deleted, so they pile up over a season, and a
	// whole-record read of each would carry every wide column for nothing.
	var retiredIDs []int
	if err := app.DB().Select("cm_id").From(collection).
		Where(dbx.HashExp{"year": year}).
		AndWhere(dbx.Not(dbx.HashExp{retiredAtField: ""})).
		Column(&retiredIDs); err != nil {
		return nil, fmt.Errorf("reading retired %s: %w", collection, err)
	}
	if len(retiredIDs) == 0 {
		return ids, nil
	}
	retired := make(map[int]bool, len(retiredIDs))
	for _, id := range retiredIDs {
		retired[id] = true
	}
	out := make([]int, 0, len(ids))
	for _, id := range ids {
		if !retired[id] {
			out = append(out, id)
		}
	}
	return out, nil
}

// liveRowsFilter narrows a sweep's filter to rows not yet retired. It stays parameter-free, as
// collectOrphans requires.
func liveRowsFilter(filter string) string {
	live := retiredAtField + " = ''"
	if filter == "" {
		return live
	}
	return "(" + filter + ") && " + live
}

// collectOrphans walks the whole filtered set read-only and returns the records
// that this run did not process, plus the number of records it was able to key
// (the sweep's denominator -- records getIDFunc rejects are never deletion
// candidates and must not count towards the guard's ratio).
func (b *BaseSyncService) collectOrphans(
	collection string,
	getIDFunc func(record *core.Record) (string, bool),
	entityName string,
	filter string,
) (orphans []orphanCandidate, inspected, seen int, err error) {
	offset := 0
	perPage := LargePageSize

	for {
		// OFFSET paging, and the caller's filter passed through UNCHANGED and
		// parameter-free. Both halves are deliberate.
		//
		// Offset is safe here and was not safe before, because this scan writes
		// nothing. The original defect was a loop that deleted while paging by
		// offset: each delete shrank the result set the next offset was measured
		// against and slid that many unread rows past the cursor permanently.
		// Splitting collect from delete removed the mutation, and with it the
		// reason a cursor was needed. What remains of the risk is a concurrent
		// writer shifting the window, and its only failure mode is UNDER-reading:
		// a row missed this run is simply swept on the next one. It cannot
		// over-delete, because a candidate has to be read and rejected by
		// getIDFunc's key lookup to become an orphan at all, and a row read twice
		// is deleted once (the second FindRecordById finds nothing and skips).
		//
		// The filter must stay parameter-free because PocketBase substitutes
		// {:params} into the raw filter BEFORE deriving its parse-cache key
		// (tools/search/filter.go:78 then :82) and stores it in a package-level
		// cache capped at 500 entries that never evicts (tools/store/store.go:218).
		// A per-page cursor in the filter therefore mints one dead entry per page
		// -- roughly 1,553 for a single year of person_custom_values -- and once
		// 500 accumulate, no filter expression anywhere in the process can be
		// cached again for the life of the container. Sorting by id keeps the
		// window stable without putting anything per-page into the filter.
		records, err := b.App.FindRecordsByFilter(collection, filter, "id", perPage, offset)
		if err != nil {
			return nil, 0, 0, fmt.Errorf("loading %ss for orphan check: %w", entityName, err)
		}
		if len(records) == 0 {
			break
		}
		offset += len(records)

		for _, record := range records {
			seen++

			idKey, ok := getIDFunc(record)
			if !ok {
				continue
			}
			inspected++

			if b.ProcessedKeys[idKey] {
				continue
			}

			orphans = append(orphans, orphanCandidate{
				id:   record.Id,
				key:  idKey,
				name: b.getRecordName(record, entityName),
			})
		}

		if len(records) < perPage {
			break
		}
	}

	return orphans, inspected, seen, nil
}

// FindOrphansFromPreloaded identifies orphan keys from preloaded records.
// Returns composite keys of records that exist in preloaded but weren't processed.
// This is a pure function suitable for unit testing.
// The preloaded map values can be any type (typically *core.Record or string PB IDs).
func (b *BaseSyncService) FindOrphansFromPreloaded(preloaded map[any]any) []string {
	if !b.SyncSuccessful {
		return []string{}
	}

	var orphanKeys []string
	for compositeKey := range preloaded {
		keyStr, ok := compositeKey.(string)
		if !ok {
			continue
		}
		if !b.ProcessedKeys[keyStr] {
			orphanKeys = append(orphanKeys, keyStr)
		}
	}
	return orphanKeys
}

// DeleteOrphansFromPreloaded deletes orphan records using preloaded data instead of re-querying.
// This is ~200x faster than DeleteOrphans for large tables (e.g., 22K records).
// Parameters:
//   - preloadedRecords: Map from PreloadRecords (composite key -> *core.Record)
//   - entityName: Human-readable name for logging
func (b *BaseSyncService) DeleteOrphansFromPreloaded(
	preloadedRecords map[any]*core.Record,
	entityName string,
) error {
	if b.keptOrphans(entityName, func() (int, error) {
		n := 0
		for compositeKey := range preloadedRecords {
			if keyStr, ok := compositeKey.(string); ok && !b.ProcessedKeys[keyStr] {
				n++
			}
		}
		return n, nil
	}) {
		return nil
	}

	if !b.SyncSuccessful {
		slog.Info("Skipping orphan deletion due to sync failure", "entity", entityName)
		return nil
	}

	if b.skipSweepForRejections(entityName, nil) {
		return nil
	}

	orphanCount := 0
	for compositeKey, record := range preloadedRecords {
		keyStr, ok := compositeKey.(string)
		if !ok {
			continue
		}
		if !b.ProcessedKeys[keyStr] {
			name := b.getRecordName(record, entityName)
			slog.Info("Deleting orphaned record", "entity", entityName, "name", name, "key", keyStr)

			if b.DryRun {
				orphanCount++
				continue
			}

			// Counted AFTER the delete lands. A failed delete leaves the row on disk,
			// and reporting it as deleted tells an operator the opposite of the truth.
			if err := b.App.Delete(record); err != nil {
				slog.Error("Failed to delete orphaned record", "entity", entityName, "key", keyStr, "error", err)
				b.Stats.Errors++
				continue
			}
			orphanCount++
			b.Stats.Deleted++ // deleted_count, as in deleteOrphans; never on a dry run
		}
	}

	if orphanCount > 0 {
		slog.Info("Deleted orphaned records", "entity", entityName, "count", orphanCount)
	} else {
		slog.Info("No orphaned records found", "entity", entityName)
	}

	return nil
}

// PaginateRecords provides a generic way to paginate through PocketBase records
// It automatically adds year filtering for collections that have year fields
func (b *BaseSyncService) PaginateRecords(
	collection string,
	filter string,
	callback func(*core.Record) error,
) error {
	// Collections that have year fields and should be automatically year-filtered
	yearCollections := map[string]bool{
		"persons":           true,
		"camp_sessions":     true,
		"bunks":             true,
		"bunk_plans":        true,
		"bunk_assignments":  true,
		attendeesCollection: true,
	}

	// Auto-add year filter if collection has year field and filter doesn't already have it
	if yearCollections[collection] && !strings.Contains(filter, "year =") {
		year := b.Client.GetSeasonID()
		if filter == "" {
			filter = fmt.Sprintf("year = %d", year)
		} else {
			filter = fmt.Sprintf("(%s) && year = %d", filter, year)
		}
	}

	page := 1
	perPage := LargePageSize

	for {
		records, err := b.App.FindRecordsByFilter(
			collection,
			filter,
			"-created",
			perPage,
			(page-1)*perPage,
		)
		if err != nil {
			return fmt.Errorf("querying %s: %w", collection, err)
		}

		for _, record := range records {
			if err := callback(record); err != nil {
				return err
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return nil
}

// PreloadRecords provides a generic way to pre-load existing records into a map
// keyExtractor should return the key to use for the map (e.g., CampMinder ID)
func (b *BaseSyncService) PreloadRecords(
	collection string,
	filter string,
	keyExtractor func(*core.Record) (any, bool),
) (map[any]*core.Record, error) {
	existingRecords := make(map[any]*core.Record)

	allRecords, err := b.App.FindRecordsByFilter(collection, filter, "", 0, 0)
	if err != nil {
		// Not an empty map: the run would take every stored row for a new one.
		return nil, fmt.Errorf("loading existing %s: %w", collection, err)
	}

	// Build map using composite keys (id|year) for year isolation
	for _, record := range allRecords {
		idPart, ok := keyExtractor(record)
		if !ok {
			continue
		}
		// Extract year from the record
		yearValue := record.Get("year")
		var year int
		switch v := yearValue.(type) {
		case float64:
			year = int(v)
		case int:
			year = v
		default:
			slog.Warn("Record missing or invalid year field", "collection", collection, "recordId", record.Id)
			continue
		}

		// Use composite key for storage
		compKey := CompositeKey(idPart, year)
		existingRecords[compKey] = record
	}

	slog.Info("Loaded existing records from database", "collection", collection, "count", len(existingRecords))
	return existingRecords, nil
}

// PreloadRecordsGlobal loads existing records for global tables (no year field).
// Unlike PreloadRecords, this does not require a year field and stores keys directly
// without year-based composite keys.
func (b *BaseSyncService) PreloadRecordsGlobal(
	collection string,
	filter string,
	keyExtractor func(*core.Record) (any, bool),
) (map[any]*core.Record, error) {
	existingRecords := make(map[any]*core.Record)

	allRecords, err := b.App.FindRecordsByFilter(collection, filter, "", 0, 0)
	if err != nil {
		// Not an empty map: the run would take every stored row for a new one.
		return nil, fmt.Errorf("loading existing %s: %w", collection, err)
	}

	// Build map using direct keys (no year component for global entities)
	for _, record := range allRecords {
		if key, ok := keyExtractor(record); ok {
			existingRecords[key] = record
		}
	}

	slog.Info("Loaded existing global records from database", "collection", collection, "count", len(existingRecords))
	return existingRecords, nil
}

// ProcessSimpleRecord handles standard create/update logic for a single record
func (b *BaseSyncService) ProcessSimpleRecord(
	collection string,
	key any,
	recordData map[string]any,
	existingRecords map[any]*core.Record,
	compareFields []string, // Optional: specific fields to check for updates
) error {
	// Extract year from recordData - required for year isolation. A missing or
	// malformed year means recordData itself is malformed -- a rejection, not an
	// infrastructure failure -- so it's wrapped in errRejectedRecord for the call
	// site (kindred#2292). Four of ProcessSimpleRecord's callers build "year" locally
	// from the client's season. financial_transactions takes CampMinder's own
	// per-row season instead, with the requested season as a fallback for a row
	// that omits it, so this path is still defensive rather than reachable; it is
	// typed correctly regardless, for the same reason a function's error return is
	// not scoped to what its current callers happen to pass.
	yearValue, ok := recordData["year"]
	if !ok {
		return fmt.Errorf("%w: recordData missing required 'year' field", errRejectedRecord)
	}

	var year int
	switch v := yearValue.(type) {
	case float64:
		year = int(v)
	case int:
		year = v
	default:
		return fmt.Errorf("%w: 'year' field must be numeric, got %T", errRejectedRecord, yearValue)
	}

	// Use composite key for lookup to ensure year isolation
	compKey := CompositeKey(key, year)
	existing := existingRecords[compKey]

	if existing != nil {
		// Check if update is needed
		needsUpdate := false
		var triggeringField string
		var existingVal, newVal any

		if len(compareFields) > 0 {
			// Only compare specified fields
			for _, field := range compareFields {
				if value, exists := recordData[field]; exists {
					if !b.FieldEquals(existing.Get(field), value) {
						triggeringField = field
						existingVal = existing.Get(field)
						newVal = value
						needsUpdate = true
						break
					}
				}
			}
		} else {
			// Compare all fields
			for field, value := range recordData {
				if b.FieldEquals(existing.Get(field), value) {
					continue
				}
				triggeringField = field
				existingVal = existing.Get(field)
				newVal = value
				needsUpdate = true
				break
			}
		}

		if needsUpdate {
			// Track which fields cause updates (for idempotency debugging)
			fieldKey := fmt.Sprintf("%s.%s", collection, triggeringField)
			b.FieldDiffStats[fieldKey]++

			// Log first 3 occurrences per field at DEBUG level for debugging
			if b.FieldDiffStats[fieldKey] <= 3 {
				slog.Debug("Field differs, triggering update",
					"collection", collection,
					"field", triggeringField,
					"existing", formatFieldValue(existingVal),
					"existingType", fmt.Sprintf("%T", existingVal),
					"new", formatFieldValue(newVal),
					"newType", fmt.Sprintf("%T", newVal))
			}
			// Update existing record
			for field, value := range recordData {
				existing.Set(field, value)
			}

			if b.DryRun {
				b.Stats.Updated++
				return nil
			}

			// Only the changed columns: a column staff own (a session's fee or short name) may have been saved since
			// this record was read.
			if err := b.App.Save(existing.IgnoreUnchangedFields(true)); err != nil {
				return fmt.Errorf("updating record: %w", err)
			}
			b.Stats.Updated++
		} else {
			b.Stats.Skipped++
		}
	} else {
		// Create new record
		col, err := b.App.FindCollectionByNameOrId(collection)
		if err != nil {
			return fmt.Errorf("finding collection %s: %w", collection, err)
		}

		record := core.NewRecord(col)
		for field, value := range recordData {
			record.Set(field, value)
		}

		if b.DryRun {
			b.Stats.Created++
			return nil
		}

		if err := b.App.Save(record); err != nil {
			return fmt.Errorf("creating record: %w", err)
		}
		b.Stats.Created++
	}

	return nil
}

// ProcessSimpleRecordGlobal handles standard create/update logic for a record that is NOT year-scoped.
// Used for entities like tag definitions and custom field definitions that are global across years.
// Unlike ProcessSimpleRecord, this does NOT require 'year' in recordData.
func (b *BaseSyncService) ProcessSimpleRecordGlobal(
	collection string,
	key any,
	recordData map[string]any,
	existingRecords map[any]*core.Record,
	compareFields []string, // Optional: specific fields to check for updates
) error {
	// Use key directly - no year component for global entities
	existing := existingRecords[key]

	if existing != nil {
		// Check if update is needed
		needsUpdate := false

		if len(compareFields) > 0 {
			// Only compare specified fields
			for _, field := range compareFields {
				if value, exists := recordData[field]; exists {
					if !b.FieldEquals(existing.Get(field), value) {
						needsUpdate = true
						break
					}
				}
			}
		} else {
			// Compare all fields
			for field, value := range recordData {
				if !b.FieldEquals(existing.Get(field), value) {
					needsUpdate = true
					break
				}
			}
		}

		if needsUpdate {
			// Update existing record
			for field, value := range recordData {
				existing.Set(field, value)
			}

			if b.DryRun {
				b.Stats.Updated++
				return nil
			}

			if err := b.App.Save(existing); err != nil {
				return fmt.Errorf("updating record: %w", err)
			}
			b.Stats.Updated++
		} else {
			b.Stats.Skipped++
		}
	} else {
		// Create new record
		col, err := b.App.FindCollectionByNameOrId(collection)
		if err != nil {
			return fmt.Errorf("finding collection %s: %w", collection, err)
		}

		record := core.NewRecord(col)
		for field, value := range recordData {
			record.Set(field, value)
		}

		if b.DryRun {
			b.Stats.Created++
			return nil
		}

		if err := b.App.Save(record); err != nil {
			return fmt.Errorf("creating record: %w", err)
		}
		b.Stats.Created++
	}

	return nil
}

// PreloadCompositeRecords pre-loads records with composite keys
// keyBuilder should build a composite key string from a record
func (b *BaseSyncService) PreloadCompositeRecords(
	collection string,
	filter string,
	keyBuilder func(*core.Record) (string, bool),
) (map[string]*core.Record, error) {
	existingRecords := make(map[string]*core.Record)

	allRecords, err := b.App.FindRecordsByFilter(collection, filter, "", 0, 0)
	if err != nil {
		// Not an empty map: the run would take every stored row for a new one.
		return nil, fmt.Errorf("loading existing %s: %w", collection, err)
	}

	// Build map using composite keys with year appended for isolation
	for _, record := range allRecords {
		key, ok := keyBuilder(record)
		if !ok {
			continue
		}
		// Extract year from the record
		yearValue := record.Get("year")
		var year int
		switch v := yearValue.(type) {
		case float64:
			year = int(v)
		case int:
			year = v
		default:
			slog.Warn("Record missing or invalid year field", "collection", collection, "recordId", record.Id)
			continue
		}

		// Append year to the composite key
		yearScopedKey := fmt.Sprintf("%s|%d", key, year)
		existingRecords[yearScopedKey] = record
	}

	slog.Info("Loaded existing records from database", "collection", collection, "count", len(existingRecords))
	return existingRecords, nil
}

// ProcessCompositeRecord handles create/update for records with composite keys
func (b *BaseSyncService) ProcessCompositeRecord(
	collection string,
	compositeKey string,
	recordData map[string]any,
	existingRecords map[string]*core.Record,
	skipFields []string, // Fields to skip during comparison (like "year" for idempotency)
) error {
	// Extract year from recordData - required for year isolation. Deliberately
	// NOT wrapped in errRejectedRecord: ProcessCompositeRecord is not one of
	// kindred#2292's five named mixed wrappers (processEnrollment and
	// processAssignment are, and both call this as their final write step), so
	// this stays out of scope for this issue and keeps its pre-existing
	// classification (Errors).
	yearValue, ok := recordData["year"]
	if !ok {
		return fmt.Errorf("recordData missing required 'year' field")
	}

	var year int
	switch v := yearValue.(type) {
	case float64:
		year = int(v)
	case int:
		year = v
	default:
		return fmt.Errorf("'year' field must be numeric, got %T", yearValue)
	}

	// Append year to the composite key for year isolation
	yearScopedKey := fmt.Sprintf("%s|%d", compositeKey, year)
	existing := existingRecords[yearScopedKey]

	if existing != nil {
		// Check if update is needed
		needsUpdate := false

		// Build skip map for efficiency
		skipMap := make(map[string]bool)
		for _, field := range skipFields {
			skipMap[field] = true
		}

		for field, value := range recordData {
			// Skip specified fields
			if skipMap[field] {
				continue
			}

			if !b.FieldEquals(existing.Get(field), value) {
				needsUpdate = true
				break
			}
		}

		if needsUpdate {
			// Update existing record
			for field, value := range recordData {
				existing.Set(field, value)
			}

			if b.DryRun {
				b.Stats.Updated++
				return nil
			}

			if err := b.App.Save(existing); err != nil {
				return fmt.Errorf("updating record: %w", err)
			}
			b.Stats.Updated++
		} else {
			b.Stats.Skipped++
		}
	} else {
		// Create new record
		col, err := b.App.FindCollectionByNameOrId(collection)
		if err != nil {
			return fmt.Errorf("finding collection %s: %w", collection, err)
		}

		record := core.NewRecord(col)
		for field, value := range recordData {
			record.Set(field, value)
		}

		if b.DryRun {
			b.Stats.Created++
			return nil
		}

		if err := b.App.Save(record); err != nil {
			return fmt.Errorf("creating record: %w", err)
		}
		b.Stats.Created++
	}

	return nil
}

// Helper functions

// getRecordName returns the label an orphan-deletion log line uses for a record.
//
// The label lands in an INFO log line, so a person's row is labeled by its
// CampMinder ID and never by first and last name: production logs sit outside
// the app's RBAC. Reference rows (sessions, bunks, divisions) keep their own
// `name`, which identifies no one.
func (b *BaseSyncService) getRecordName(record *core.Record, entityType string) string {
	if name := record.GetString("name"); name != "" {
		return name
	}

	// For composite entities like attendees
	if entityType == entityNameAttendee {
		personID := record.GetString("person_cm_id")
		sessionID := record.GetString("session_cm_id")
		if personID != "" && sessionID != "" {
			return fmt.Sprintf("person %s in session %s", personID, sessionID)
		}
	}

	if cmID := record.GetInt("cm_id"); cmID != 0 {
		return fmt.Sprintf("cm_id %d", cmID)
	}

	// Fallback to ID
	return fmt.Sprintf("ID: %s", record.Id)
}

// compareFieldEquals compares two field values for equality, handling type conversions.
// This is the shared implementation used by derived-table sync services (camper_dietary,
// camper_history, staff_skills) for their compareFields-based idempotency checks.
func compareFieldEquals(existing, newVal any) bool {
	// Handle nil vs empty string
	if (existing == nil && newVal == "") || (existing == "" && newVal == nil) {
		return true
	}
	// Handle nil vs false (for boolean fields)
	if existing == nil && newVal == false {
		return true
	}
	if existing == false && newVal == nil {
		return true
	}
	// Handle nil vs 0
	if existing == nil && newVal == 0 {
		return true
	}
	if existing == 0 && newVal == nil {
		return true
	}
	// Handle float64 vs int (JSON unmarshals numbers as float64)
	if existFloat, ok := existing.(float64); ok {
		if newInt, ok := newVal.(int); ok {
			return int(existFloat) == newInt
		}
		if newFloat, ok := newVal.(float64); ok {
			return existFloat == newFloat
		}
	}
	if existInt, ok := existing.(int); ok {
		if newFloat, ok := newVal.(float64); ok {
			return existInt == int(newFloat)
		}
	}
	// Handle bool comparison
	if existBool, ok := existing.(bool); ok {
		if newBool, ok := newVal.(bool); ok {
			return existBool == newBool
		}
	}

	// String comparison as fallback
	return fmt.Sprintf("%v", existing) == fmt.Sprintf("%v", newVal)
}

// compareRecordNeedsUpdate checks if any compared field differs between an existing
// record and new data. Uses compareFields (inclusion list): only the listed fields
// are checked for changes. This is the shared implementation used by derived-table
// sync services.
func compareRecordNeedsUpdate(existing *core.Record, newData map[string]any, compareFields []string) bool {
	for _, field := range compareFields {
		if value, exists := newData[field]; exists {
			if !compareFieldEquals(existing.Get(field), value) {
				return true
			}
		}
	}
	return false
}

// CompositeKey creates a year-scoped key for record lookups
// This ensures year isolation by making the year part of the record's identity
func CompositeKey(id any, year int) string {
	return fmt.Sprintf("%v|%d", id, year)
}

// ForceWALCheckpoint forces a SQLite WAL checkpoint to ensure data is flushed.
// Skips the checkpoint if no records were created or updated to avoid unnecessary blocking.
func (b *BaseSyncService) ForceWALCheckpoint() error {
	// Skip checkpoint if no writes occurred - avoids blocking on lock acquisition
	if b.Stats.Created == 0 && b.Stats.Updated == 0 {
		slog.Debug("Skipping WAL checkpoint - no writes to flush")
		return nil
	}

	// Get the database connection from PocketBase
	db := b.App.DB()
	if db == nil {
		return fmt.Errorf("unable to get database connection")
	}

	// Execute WAL checkpoint
	_, err := db.NewQuery("PRAGMA wal_checkpoint(FULL)").Execute()
	if err != nil {
		return fmt.Errorf("WAL checkpoint failed: %w", err)
	}

	// WAL checkpoint completed successfully
	return nil
}

// FieldEquals compares two field values for equality, handling type conversions and special cases
//
//nolint:gocyclo // complex type comparison logic requires many branches
func (b *BaseSyncService) FieldEquals(existingValue, newValue any) bool {
	// Handle nil vs empty string equivalence
	if (existingValue == nil && newValue == "") || (existingValue == "" && newValue == nil) {
		return true
	}

	// Handle empty types.DateTime vs empty string equivalence
	// PocketBase DateTime has String() method returning "" for zero value
	if newStr, ok := newValue.(string); ok && newStr == "" {
		if stringer, ok := existingValue.(fmt.Stringer); ok {
			existingStr := stringer.String()
			if existingStr == "" {
				return true
			}
		}
	}
	if existingStr, ok := existingValue.(string); ok && existingStr == "" {
		if stringer, ok := newValue.(fmt.Stringer); ok {
			newStr := stringer.String()
			if newStr == "" {
				return true
			}
		}
	}

	// Handle nil vs 0 equivalence for numeric fields
	if existingValue == nil && newValue == 0 {
		return true
	}
	if existingValue == 0 && newValue == nil {
		return true
	}

	// Handle types.JSONRaw("null") vs Go nil equivalence
	// PocketBase stores JSON null as types.JSONRaw containing the bytes "null"
	// When new data has Go nil, these should be considered equal
	// Note: types.JSONRaw is a named type, so we check via fmt.Stringer interface
	if newValue == nil && existingValue != nil {
		// Check if existing is a JSON-like type that represents null
		if stringer, ok := existingValue.(fmt.Stringer); ok {
			if stringer.String() == jsonNullString {
				return true
			}
		}
		// Also try direct []byte assertion (for raw byte slices)
		if rawBytes, ok := existingValue.([]byte); ok {
			if string(rawBytes) == jsonNullString {
				return true
			}
		}
	}
	if existingValue == nil && newValue != nil {
		if stringer, ok := newValue.(fmt.Stringer); ok {
			if stringer.String() == jsonNullString {
				return true
			}
		}
		if rawBytes, ok := newValue.([]byte); ok {
			if string(rawBytes) == jsonNullString {
				return true
			}
		}
	}

	// Handle JSON comparisons - check for both string and types.JSONRaw
	var existingStr, newStr string
	var existingIsJSON, newIsJSON bool

	// Extract string from existing value (could be string or types.JSONRaw)
	switch v := existingValue.(type) {
	case string:
		existingStr = v
		existingIsJSON = strings.HasPrefix(strings.TrimSpace(v), "{") || strings.HasPrefix(strings.TrimSpace(v), "[")
	case []byte:
		existingStr = string(v)
		trimmed := strings.TrimSpace(existingStr)
		existingIsJSON = strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[")
	default:
		// Check if it has a String() method (like types.JSONRaw)
		if stringer, ok := existingValue.(fmt.Stringer); ok {
			existingStr = stringer.String()
			trimmed := strings.TrimSpace(existingStr)
			existingIsJSON = strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[")
		}
	}

	// Extract string from new value
	switch v := newValue.(type) {
	case string:
		newStr = v
		newIsJSON = strings.HasPrefix(strings.TrimSpace(v), "{") || strings.HasPrefix(strings.TrimSpace(v), "[")
	case []byte:
		newStr = string(v)
		newIsJSON = strings.HasPrefix(strings.TrimSpace(newStr), "{") || strings.HasPrefix(strings.TrimSpace(newStr), "[")
	}

	// If both look like JSON, compare them semantically
	if existingIsJSON && newIsJSON {
		var existingJSON, newJSON any
		if err := json.Unmarshal([]byte(existingStr), &existingJSON); err == nil {
			if err := json.Unmarshal([]byte(newStr), &newJSON); err == nil {
				// Both parsed successfully, compare the parsed values
				existingBytes, _ := json.Marshal(existingJSON)
				newBytes, _ := json.Marshal(newJSON)
				return bytes.Equal(existingBytes, newBytes)
			}
		}
	}

	// Handle PocketBase DateTime type vs string comparison
	// Check if existingValue has a String() method (like types.DateTime)
	if stringer, ok := existingValue.(fmt.Stringer); ok {
		existingStr := stringer.String()
		if newStr, ok := newValue.(string); ok {
			// Check if both look like dates
			if strings.Contains(existingStr, "-") && strings.Contains(existingStr, ":") &&
				strings.Contains(newStr, "-") && strings.Contains(newStr, ":") {
				// Normalize both dates
				existingNorm := normalizeDateString(existingStr)
				newNorm := normalizeDateString(newStr)
				return existingNorm == newNorm
			}
		}
	}

	// Handle date comparisons - normalize ISO 8601 dates
	if existingStr, ok := existingValue.(string); ok {
		if newStr, ok := newValue.(string); ok {
			// Check if both strings look like dates (contain - and : chars)
			if strings.Contains(existingStr, "-") && strings.Contains(existingStr, ":") &&
				strings.Contains(newStr, "-") && strings.Contains(newStr, ":") {
				// Normalize dates by removing milliseconds and timezone info
				existingNorm := normalizeDateString(existingStr)
				newNorm := normalizeDateString(newStr)

				return existingNorm == newNorm
			}
			// Regular string comparison
			return existingStr == newStr
		}
	}

	// Handle float64 vs int comparison (common when reading from DB vs setting new values)
	if existingFloat, ok := existingValue.(float64); ok {
		if newInt, ok := newValue.(int); ok {
			return int(existingFloat) == newInt
		}
		if newFloat, ok := newValue.(float64); ok {
			return existingFloat == newFloat
		}
	}

	// Handle int vs float64 comparison
	if existingInt, ok := existingValue.(int); ok {
		if newFloat, ok := newValue.(float64); ok {
			return existingInt == int(newFloat)
		}
		if newInt, ok := newValue.(int); ok {
			return existingInt == newInt
		}
	}

	// Handle boolean comparisons
	if existingBool, ok := existingValue.(bool); ok {
		if newBool, ok := newValue.(bool); ok {
			return existingBool == newBool
		}
	}

	// Handle boolean vs integer comparison (for SQLite BOOLEAN columns)
	// SQLite stores BOOLEAN as integer 0/1
	if existingInt, ok := existingValue.(float64); ok {
		if newBool, ok := newValue.(bool); ok {
			return (existingInt != 0) == newBool
		}
	}
	if existingBool, ok := existingValue.(bool); ok {
		if newInt, ok := newValue.(float64); ok {
			return existingBool == (newInt != 0)
		}
	}

	// Handle JSON comparisons (types.JSONRaw from PocketBase vs map/string)
	// types.JSONRaw is []byte containing JSON data
	existingKind := reflect.TypeOf(existingValue)
	newKind := reflect.TypeOf(newValue)
	if existingKind != nil && newKind != nil {
		existingTypeName := existingKind.String()
		newTypeName := newKind.String()

		// Check if either is types.JSONRaw (PocketBase JSON storage)
		if existingTypeName == "types.JSONRaw" || newTypeName == "types.JSONRaw" {
			// Normalize both to comparable JSON, then serialize for comparison
			// This handles map ordering differences and type coercion
			existingJSON := normalizeToJSON(existingValue)
			newJSON := normalizeToJSON(newValue)

			// Both nil means equal (handles JSON "jsonNullString" vs Go nil)
			if existingJSON == nil && newJSON == nil {
				return true
			}

			// Serialize to JSON strings for consistent comparison
			existingBytes, err1 := json.Marshal(existingJSON)
			newBytes, err2 := json.Marshal(newJSON)
			if err1 != nil || err2 != nil {
				return reflect.DeepEqual(existingJSON, newJSON)
			}
			return bytes.Equal(existingBytes, newBytes)
		}
	}

	// Handle slice comparisons (e.g., []string for multi-select relation fields)
	// PocketBase may return []interface{} while our code produces []string
	// Normalize both to sorted []string for comparison
	if existingKind != nil && newKind != nil {
		if existingKind.Kind() == reflect.Slice || newKind.Kind() == reflect.Slice {
			existingSlice := normalizeToStringSlice(existingValue)
			newSlice := normalizeToStringSlice(newValue)
			if existingSlice != nil && newSlice != nil {
				// Sort both slices for order-independent comparison
				slices.Sort(existingSlice)
				slices.Sort(newSlice)
				return reflect.DeepEqual(existingSlice, newSlice)
			}
			// Fall back to direct comparison if normalization failed
			return reflect.DeepEqual(existingValue, newValue)
		}
	}

	// Direct comparison for same types
	return existingValue == newValue
}

// normalizeDateString normalizes an ISO 8601 date string for comparison
func normalizeDateString(dateStr string) string {
	// Remove milliseconds (everything after the decimal point but before Z or timezone)
	result := dateStr

	// Handle formats like "2024-01-15T10:00:00.000Z" or "2024-01-15T10:00:00.123456789Z"
	if idx := strings.Index(result, "."); idx != -1 {
		// Find where the fractional seconds end
		endIdx := idx + 1
		for endIdx < len(result) && result[endIdx] >= '0' && result[endIdx] <= '9' {
			endIdx++
		}
		// Remove the fractional seconds
		result = result[:idx] + result[endIdx:]
	}

	// Replace T with space for consistency
	result = strings.Replace(result, "T", " ", 1)

	// Remove Z suffix
	result = strings.TrimSuffix(result, "Z")

	// Remove any timezone offset like +00:00 or -05:00
	if len(result) > 6 {
		lastSix := result[len(result)-6:]
		if (lastSix[0] == '+' || lastSix[0] == '-') && lastSix[3] == ':' {
			result = result[:len(result)-6]
		}
	}

	// Trim any whitespace
	result = strings.TrimSpace(result)

	return result
}

// normalizeToStringSlice converts various types to []string for comparison
// Handles: string, []string, []any (== []interface{}) with string elements
// Returns nil if the value is not a string/slice or cannot be converted
func normalizeToStringSlice(value any) []string {
	if value == nil {
		return nil
	}

	// Single string (PocketBase returns single-value relations as string, not []string)
	if str, ok := value.(string); ok {
		if str == "" {
			return []string{}
		}
		return []string{str}
	}

	// Direct []string
	if strSlice, ok := value.([]string); ok {
		result := make([]string, len(strSlice))
		copy(result, strSlice)
		return result
	}

	// []any (== []interface{}) — common from JSON unmarshaling
	if anySlice, ok := value.([]any); ok {
		result := make([]string, 0, len(anySlice))
		for _, v := range anySlice {
			if s, ok := v.(string); ok {
				result = append(result, s)
			} else {
				// Non-string element, can't normalize
				return nil
			}
		}
		return result
	}

	return nil
}

// normalizeToJSON converts a value to a comparable JSON representation
// Handles: types.JSONRaw ([]byte), string (JSON), map[string]interface{}, etc.
func normalizeToJSON(value any) any {
	if value == nil {
		return nil
	}

	// Handle []byte (types.JSONRaw is []byte)
	if rawBytes, ok := value.([]byte); ok {
		var result any
		if err := json.Unmarshal(rawBytes, &result); err != nil {
			return value // Return as-is if not valid JSON
		}
		return result
	}

	// Handle string (JSON string)
	if str, ok := value.(string); ok {
		var result any
		if err := json.Unmarshal([]byte(str), &result); err != nil {
			return value // Return as-is if not valid JSON
		}
		return result
	}

	// Already a comparable type (map, slice, etc.)
	return value
}

// ParseRateLimitWait extracts the wait time from a rate limit error message
// Example: "Rate limit is exceeded. Try again in 60 seconds."
func (b *BaseSyncService) ParseRateLimitWait(message string) time.Duration {
	// Try to extract number from "Try again in X seconds"
	var seconds int
	pattern := "Rate limit is exceeded. Try again in %d seconds."
	if _, err := fmt.Sscanf(message, pattern, &seconds); err == nil && seconds > 0 {
		// Add 5 second buffer to ensure we're past the limit
		return time.Duration(seconds+5) * time.Second
	}

	// Default to 60 seconds if we can't parse
	return 60 * time.Second
}

// LookupRelation finds a record by CampMinder ID and returns its PocketBase ID.
// An error is a failed read, which says nothing about whether the record exists: the caller must
// not write the row without the link. The first one is kept, and failedRunError names it.
func (b *BaseSyncService) LookupRelation(collection string, cmID int) (pbID string, found bool, err error) {
	if cmID == 0 {
		return "", false, nil
	}

	// Start with cm_id filter
	filter := fmt.Sprintf("cm_id = %d", cmID)

	// Add year filter for collections that have year fields to prevent cross-year pollution
	// All major collections that use cm_id also have year fields
	yearCollections := map[string]bool{
		"persons":           true,
		"camp_sessions":     true,
		"bunks":             true,
		"bunk_plans":        true,
		"bunk_assignments":  true,
		attendeesCollection: true,
	}

	if yearCollections[collection] {
		year := b.Client.GetSeasonID()
		filter = fmt.Sprintf("%s && year = %d", filter, year)
	}

	records, err := b.App.FindRecordsByFilter(collection, filter, "", 1, 0)
	if err != nil {
		return "", false, b.lookupFailed(collection, cmID, err)
	}

	if len(records) == 0 {
		return "", false, nil
	}

	return records[0].Id, true, nil
}

// lookupFailed names a failed lookup, and keeps the run's first one for failedRunError.
func (b *BaseSyncService) lookupFailed(collection string, cmID int, err error) error {
	err = fmt.Errorf("looking up %s %d: %w", collection, cmID, err)
	if b.failedLookup == nil {
		b.failedLookup = err
	}
	return err
}

// failedRunError is what a run that has written its rows returns: sweepErr, and before it the first
// lookup that failed. The counted errors alone fail the run too, but do not say which table it was.
func (b *BaseSyncService) failedRunError(sweepErr error) error {
	if b.failedLookup == nil {
		return sweepErr
	}
	err := fmt.Errorf("%d database operations failed; the first failed read: %w", b.Stats.Errors, b.failedLookup)
	if sweepErr != nil {
		err = fmt.Errorf("%w; %w", err, sweepErr)
	}
	return err
}

// LookupCMIDByPBID finds a record by PocketBase ID and returns its CampMinder ID
// This is the reverse of LookupRelation - given a PB ID, get the CM ID
// An error is a failed read, which says nothing about whether the record exists.
func (b *BaseSyncService) LookupCMIDByPBID(collection, pbID string) (cmID int, found bool, err error) {
	if pbID == "" {
		return 0, false, nil
	}

	records, err := b.App.FindRecordsByFilter(collection, "id = {:id}", "", 1, 0, dbx.Params{"id": pbID})
	if err != nil {
		return 0, false, fmt.Errorf("looking up %s %s: %w", collection, pbID, err)
	}
	if len(records) == 0 {
		return 0, false, nil
	}

	if id, ok := records[0].Get("cm_id").(float64); ok {
		return int(id), true, nil
	}
	return 0, false, nil
}

// BuildRecordCMIDMappings builds a mapping of PocketBase IDs to CampMinder IDs for related records
// This is commonly used when building composite keys from existing records that reference other tables
// relations is a map of fieldName -> collection (e.g., {"person": "persons", "session": "camp_sessions"})
func (b *BaseSyncService) BuildRecordCMIDMappings(
	sourceCollection string,
	filter string,
	relations map[string]string,
) (map[string]map[string]int, error) {
	mappings := make(map[string]map[string]int)

	if err := b.PaginateRecords(sourceCollection, filter, func(record *core.Record) error {
		mapping := make(map[string]int)

		for fieldName, relCollection := range relations {
			if relID := record.GetString(fieldName); relID != "" {
				cmID, ok, err := b.LookupCMIDByPBID(relCollection, relID)
				if err != nil {
					return err
				}
				if ok {
					mapping[fieldName+"CMID"] = cmID
				}
			}
		}

		mappings[record.Id] = mapping
		return nil
	}); err != nil {
		return nil, fmt.Errorf("building CM ID mappings: %w", err)
	}

	return mappings, nil
}

// PopulateRelations populates multiple relation fields in recordData. A missing row is skipped, or is
// errRelationNotFound where the link is required. A failed read is an error for either.
func (b *BaseSyncService) PopulateRelations(recordData map[string]any, relations []RelationConfig) error {
	for _, rel := range relations {
		pbID, found, err := b.LookupRelation(rel.Collection, rel.CMID)
		if err != nil {
			return err
		}
		if !found {
			if rel.Required {
				return fmt.Errorf("required %s %w for cm_id %d", rel.FieldName, errRelationNotFound, rel.CMID)
			}
			// Optional relation not found, skip it
			continue
		}
		recordData[rel.FieldName] = pbID
	}
	return nil
}

// LoadValidCMIDs loads all CampMinder IDs from a collection for validation
// It automatically applies year filtering for year-scoped collections
func (b *BaseSyncService) LoadValidCMIDs(collection string) (map[int]bool, error) {
	validIDs := make(map[int]bool)

	// Collections that have year fields
	yearCollections := map[string]bool{
		"persons":           true,
		"camp_sessions":     true,
		"bunks":             true,
		"bunk_plans":        true,
		"bunk_assignments":  true,
		attendeesCollection: true,
	}

	// Build filter - will be auto-enhanced by PaginateRecords if needed
	filter := ""
	if yearCollections[collection] {
		// Explicitly add year filter for clarity, though PaginateRecords would add it anyway
		filter = fmt.Sprintf("year = %d", b.Client.GetSeasonID())
	}

	// Load all CM IDs from the collection
	if err := b.PaginateRecords(collection, filter, func(record *core.Record) error {
		if cmID, ok := record.Get("cm_id").(float64); ok && cmID > 0 {
			validIDs[int(cmID)] = true
		}
		return nil
	}); err != nil {
		return nil, fmt.Errorf("loading %s CM IDs: %w", collection, err)
	}

	slog.Info("Loaded valid CM IDs", "collection", collection, "count", len(validIDs), "year", b.Client.GetSeasonID())
	return validIDs, nil
}

// LookupBunkPlan finds a specific bunk plan by plan CM ID, bunk CM ID, and session CM ID
// This is needed because bunk plans can have non-unique CM IDs (one plan applies to multiple bunks).
// An error is a failed read, as in LookupRelation.
func (b *BaseSyncService) LookupBunkPlan(planCMID, bunkCMID, sessionCMID int) (pbID string, found bool, err error) {
	if planCMID == 0 || bunkCMID == 0 || sessionCMID == 0 {
		return "", false, nil
	}

	// First, get the bunk PocketBase ID
	bunkPBID, found, err := b.LookupRelation("bunks", bunkCMID)
	if err != nil || !found {
		return "", false, err
	}

	// Then, get the session PocketBase ID
	sessionPBID, found, err := b.LookupRelation("camp_sessions", sessionCMID)
	if err != nil || !found {
		return "", false, err
	}

	// Now find the specific bunk plan with all three criteria including year
	year := b.Client.GetSeasonID()
	filter := fmt.Sprintf(
		"cm_id = %d && bunk = {:bunk} && session = {:session} && year = %d",
		planCMID, year,
	)
	records, err := b.App.FindRecordsByFilter("bunk_plans", filter, "", 1, 0,
		dbx.Params{"bunk": bunkPBID, "session": sessionPBID})
	if err != nil {
		return "", false, b.lookupFailed("bunk_plans", planCMID, err)
	}

	if len(records) == 0 {
		return "", false, nil
	}

	return records[0].Id, true, nil
}

// LogFieldDiffSummary logs a summary of which fields caused updates (for idempotency debugging)
// Call this at the end of a sync to see which fields are triggering unnecessary updates
func (b *BaseSyncService) LogFieldDiffSummary() {
	if len(b.FieldDiffStats) == 0 {
		return
	}

	// Sort by count (descending) for easier analysis
	type fieldCount struct {
		field string
		count int
	}
	counts := make([]fieldCount, 0, len(b.FieldDiffStats))
	for field, count := range b.FieldDiffStats {
		counts = append(counts, fieldCount{field, count})
	}
	slices.SortFunc(counts, func(a, b fieldCount) int {
		return b.count - a.count
	})

	slog.Debug("Field diff summary (fields causing updates)",
		"totalFields", len(counts))
	for _, fc := range counts {
		slog.Debug("  field diff count", "field", fc.field, "updates", fc.count)
	}
}

// ClearFieldDiffStats resets the field diff statistics
func (b *BaseSyncService) ClearFieldDiffStats() {
	clear(b.FieldDiffStats)
}

// formatFieldValue formats a field value for logging, truncating long values
func formatFieldValue(v any) string {
	if v == nil {
		return "<nil>"
	}

	var s string
	switch val := v.(type) {
	case string:
		s = val
	case []byte:
		s = string(val)
	case fmt.Stringer:
		s = val.String()
	default:
		s = fmt.Sprintf("%v", v)
	}

	// Truncate long values for readability
	const maxLen = 100
	if len(s) > maxLen {
		return s[:maxLen] + "..."
	}
	return s
}
