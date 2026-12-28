package sync

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const serviceNameLodgingAssignments = "lodging_assignments"

// sourceCampMinderSync labels rows this ingest wrote, so the Plan 3 board can
// distinguish them from staff placements.
const sourceCampMinderSync = "campminder_sync"

// sourceFieldOrphanSweep labels a lodging_assignment_history row written by
// deleteLodgingOrphans, so a hard delete driven by cancelled enrollment reads
// distinctly in the audit trail from a row driven by one of the CampMinder
// field names (fieldNameFamilyCampCabin / fieldNameReportableFamilyCampCabin).
const sourceFieldOrphanSweep = "orphan_sweep"

// LodgingAssignmentsSync derives lodging_assignments from the two CampMinder
// cabin custom fields.
//
// Like family_camp_derived it calls no external API: it reads
// household_custom_values / person_custom_values / attendees / persons /
// camp_sessions and the lodging registry, all from PocketBase.
type LodgingAssignmentsSync struct {
	// closedSeasonMode: a run of a closed season creates but never updates (closed_season_create_only.go).
	closedSeasonMode

	App    core.App
	Year   int  // 0 = current year from env
	DryRun bool // compute but do not write
	Debug  bool
	// ActiveSeasonYear injects the primary season activeSeasonYear() returns
	// (the sweep covers it and the season before it), bypassing the season
	// rule entirely. 0 (the zero value) means "resolve the primary via
	// ParseSeasonYear() at Sync time", matching Year's
	// existing convention. Set directly by tests exercising the #2028 orphan
	// sweep so they need not reach for t.Setenv, which cannot be combined with
	// t.Parallel() (#2289).
	ActiveSeasonYear int
	Stats            Stats
	SyncSuccessful   bool

	// DryRunPlan, DryRunClosures and DryRunRemovals are what a DryRun would have
	// written: every placement it attributed, every queue row it would close, and
	// every placement it would remove because its cabin was cleared. Filled only
	// on a dry run, and reset by every Sync. They exist so a change to
	// attribution can be previewed against a copy of production before it
	// ships (kindred#2784's merge gate), which a Stats count cannot do.
	//
	// A closed season's dry run leaves out the placements that would update a stored row,
	// because the real run leaves that row as stored (closed_season_create_only.go): they are
	// counted on Stats.WouldUpdate instead, and are in neither DryRunPlan nor the household
	// plan the person grain compares against.
	DryRunPlan     []PlannedPlacement
	DryRunClosures []QueueClosure
	DryRunRemovals []PlannedRemoval

	resolver *AliasResolver
	issues   *IssueRecorder

	// Party-size indexes, built once per run. partySize used to query per
	// household: a filtered scan of persons plus a full paged scan of
	// family_camp_adults, for EVERY observed cabin value. A 2024 backfill
	// did not finish inside a ten-minute timeout.
	// Three scans up front make it linear.
	personsByHouseholdCMID  map[int][]*core.Record
	enrolledByPersonSession map[string]int // "<personPBID>|<sessionPBID>" -> count
	adultsByHouseholdPBID   map[string]int

	// householdIndexes / personIndexes are the SAME indexes syncHouseholdGrain /
	// syncPersonGrain build to attribute values, captured here so
	// deleteLodgingOrphans can reuse them rather than re-deriving the enrolled
	// set (#2028).
	householdIndexes sessionIndexes
	personIndexes    sessionIndexes
	// householdIndexesLoaded is set once householdIndexes holds the year's
	// household indexes: by syncHouseholdGrain, or on first use by
	// familyAtWeekend in a replay scope, which builds no grain pass.
	householdIndexesLoaded bool
	// unitTree is the lodging unit tree, read once per run for the cabin-conflict
	// containment check; nil until first needed.
	unitTree map[string]UnitNode

	// householdOfPerson maps person CampMinder id -> the CampMinder id of the
	// household whose card they are drawn on, built with the party-size indexes
	// from the same persons scan. The cabin conflict check
	// (lodging_cabin_conflict.go) reads it to find an Adult Reg adult's family.
	householdOfPerson map[int]int
	// drawnElsewhere holds the households with someone who is drawn on another
	// household's card (lodging_two_households.go).
	drawnElsewhere map[int]bool

	// plannedHouseholdUnits is what a dry run's household grain would have
	// placed, so the person grain can compare against this run's plan rather
	// than against rows the dry run never wrote.
	plannedHouseholdUnits map[householdSessionKey][]string

	// personGrainRan is set once the person grain has read every person cabin
	// value this run. Only then can a cabin_conflict this run did not observe be
	// closed as cleared: with the field unmapped nothing was observed at all.
	personGrainRan bool

	// valuesRead is which grains read every cabin value and knew whose each one
	// was. Only then does a no_session note this run did not record close.
	valuesRead grainsRead

	// cancelled holds the parties whose cabin value is ignored because every
	// weekend registration of theirs is cancelled. Loaded beside confirmed, by
	// Sync and newReplayScope alike.
	cancelled cancelledParties

	// confirmed holds the weekends staff picked for the parties CampMinder
	// cannot place itself. Loaded once per run, alongside the indexes above,
	// because both grain passes read it. The zero value means "nothing
	// confirmed", which is what newReplayScope's partly-wired service relies on.
	confirmed confirmedSessions

	// valueHistory is the season's captured cabin writes per party, which
	// attributeFromHistory reads to give each weekend its own cabin
	// (kindred#2784). Loaded beside confirmed, by Sync and newReplayScope alike;
	// nil for a season before historyAttributionFirstSeason.
	valueHistory valueHistoryIndex
	// campLoc is the camp's timezone, resolved once (see location).
	campLoc *time.Location
}

// PlannedPlacement is one placement a dry run attributed. UnitIDs is empty when
// the value did not resolve to a unit; such a value writes no placement.
type PlannedPlacement struct {
	SessionCMID   int
	HouseholdCMID int
	PersonCMID    int
	UnitIDs       []string
	Resolved      bool
	// FromHistory marks a weekend attributed from captured value history rather
	// than by the single-weekend or confirmed-weekend paths.
	FromHistory bool
}

// NewLodgingAssignmentsSync builds the service. Year 0 means "resolve from the
// CAMPMINDER_SEASON_ID env var at Sync time".
func NewLodgingAssignmentsSync(app core.App) *LodgingAssignmentsSync {
	return &LodgingAssignmentsSync{App: app}
}

// GetStats returns the counters from the most recent Sync.
func (s *LodgingAssignmentsSync) GetStats() Stats { return s.Stats }

// SetDebug enables verbose logging (the orchestrator's Debuggable interface).
func (s *LodgingAssignmentsSync) SetDebug(debug bool) { s.Debug = debug }

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2334) so a
// unified sync run with dry_run=true reaches the DryRun field that this service's
// Sync() already checks before it writes.
func (s *LodgingAssignmentsSync) SetDryRun(dryRun bool) {
	s.DryRun = dryRun
}

// SetYear sets the year to compute (the orchestrator's YearSetter interface).
func (s *LodgingAssignmentsSync) SetYear(year int) { s.Year = year }

func (s *LodgingAssignmentsSync) debugLog(msg string, args ...any) {
	if s.Debug {
		slog.Info(msg, args...)
	}
}

// Sync computes and writes lodging assignments for one year.
func (s *LodgingAssignmentsSync) Sync(ctx context.Context) error {
	s.Stats = Stats{}
	s.SyncSuccessful = false
	s.DryRunPlan = nil
	s.DryRunClosures = nil
	s.DryRunRemovals = nil
	s.plannedHouseholdUnits = nil
	s.personGrainRan = false
	s.valuesRead = grainsRead{}
	s.householdIndexesLoaded = false
	s.unitTree = nil

	year := s.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			return fmt.Errorf("year resolution failed: %w", err)
		}
	}
	if year < 2017 || year > 2050 {
		return fmt.Errorf("invalid year %d: must be between 2017 and 2050", year)
	}

	slog.Info("Starting lodging assignment ingest", "year", year, "dry_run", s.DryRun)

	// Before the year guard below: a synced season without cabins of its own
	// still needs its list, from another season's. Only for a synced season, so
	// a replay never starts an old one. A failure fails the run (Stats.Errors)
	// but not the placements, which never read the list. The lines are not
	// counted: Created and Updated are placements, and staff see them.
	if !s.DryRun && slices.Contains(s.sweepSeasons(), year) {
		if _, listErr := RefreshNameMeanings(s.App, []int{year}); listErr != nil {
			s.Stats.Errors++
			slog.Error("lodging_assignments_sync: the cabin name list was not refreshed", "year", year, "error", listErr)
		}
	}

	var err error
	if s.resolver, err = NewAliasResolver(s.App); err != nil {
		return fmt.Errorf("building alias resolver: %w", err)
	}

	// A season with no lodging_units rows at all cannot resolve anything:
	// Resolve is all-or-nothing on (code, year), so every alias's stored
	// member id -- still pointing at whatever year it was last authored
	// against -- misses. Left unguarded that unresolves every cabin: each
	// distinct raw string queues an unresolved_alias work-queue item staff
	// cannot fix by mapping it, and writeHistory on the unresolved path is unconditional, so
	// every run appends another lodging_assignment_history row per household.
	// Skip and return nil -- one unseeded season must not fail the whole sync
	// run. Two distinguishable messages, because they call for different
	// action: nothing has ever been loaded for this year, vs. a prior season
	// exists but this one has not been carried forward yet. See #2061.
	if !s.resolver.HasUnitsForYear(year) {
		if s.resolver.HasAnyUnits() {
			slog.Warn("lodging_assignments_sync: skipping -- registry has not been rolled forward to this season yet",
				"year", year)
		} else {
			slog.Warn("lodging_assignments_sync: skipping -- no lodging registry has ever been loaded for this season",
				"year", year)
		}
		// The name list above may have changed, and the run's own checkpoint is
		// past this return.
		if !s.DryRun {
			if cpErr := s.forceWALCheckpoint(); cpErr != nil {
				slog.Warn("WAL checkpoint failed", "error", cpErr)
			}
		}
		s.SyncSuccessful = true
		return nil
	}

	s.issues = NewIssueRecorder(s.App, year)

	fieldTargets, err := LodgingFieldDefIDs(s.App)
	if err != nil {
		return fmt.Errorf("loading source field mappings: %w", err)
	}

	now := time.Now().UTC()
	counts := map[int]int{}

	if idxErr := s.buildPartySizeIndexes(year); idxErr != nil {
		return idxErr
	}

	// Read before either grain pass, because both attribute against it. A
	// failure here is fatal rather than degraded: carrying on with an empty map
	// would silently un-place every confirmed household and queue each of them
	// as a fresh ambiguity, which reads as staff work having been lost.
	if s.confirmed, err = loadConfirmedSessions(s.App, year); err != nil {
		return err
	}
	if histErr := s.loadHistory(year); histErr != nil {
		return histErr
	}
	if s.cancelled, err = loadCancelledParties(s.App, year); err != nil {
		return err
	}

	if hhErr := s.syncHouseholdGrain(ctx, year, fieldTargets, counts, now); hhErr != nil {
		return hhErr
	}

	if personErr := s.syncPersonGrain(ctx, year, fieldTargets, counts, now); personErr != nil {
		return personErr
	}

	if s.DryRun {
		// Read-only: which queue rows the answers above WOULD close. The close
		// itself is below, after Flush, and a dry run never reaches it.
		if s.DryRunClosures, err = s.issues.AnsweredRows(); err != nil {
			return err
		}
		if s.personGrainRan {
			cleared, clearedErr := s.issues.ClearedConflictRows()
			if clearedErr != nil {
				return clearedErr
			}
			s.DryRunClosures = append(s.DryRunClosures, cleared...)
		}
		settled, settledErr := s.issues.SettledRows(s.valuesRead, counts)
		if settledErr != nil {
			return settledErr
		}
		s.DryRunClosures = append(s.DryRunClosures, settled...)
		slog.Info("Dry run - computed but not writing", "year", year,
			"planned_placements", len(s.DryRunPlan), "queue_rows_to_close", len(s.DryRunClosures),
			"cleared_placements_to_remove", len(s.DryRunRemovals))
		if s.closedSeasonRun {
			logClosedSeasonUpdatesLeft("lodging_assignments", year, s.Stats.WouldUpdate)
		}
		s.SyncSuccessful = true
		return nil
	}

	// #2028: remove mirror rows for a party no longer actively enrolled in the
	// session they name -- e.g. a household that cancelled after being placed.
	// CampMinder never clears the source custom-field value on cancellation, so
	// the ingest above never revisits an existing row once its Candidates go
	// empty; this is the only pass that does. (A party still enrolled whose cabin
	// was cleared is sweepClearedPlacements', run by each grain above.)
	//
	// GATED to the seasons this deployment syncs -- the primary and the one
	// before it (SyncedSeasons; the prior season's attendees are synced nightly
	// too, and from Oct 15 the adult weekends run in it) -- never merely to
	// whatever `year` this particular call carries. handleLodgingAssignmentsSync's ?year= query param and the
	// orchestrator's historical replay (opts.Year) both drive this
	// Sync() with an arbitrary year, and s.householdIndexes /
	// s.personIndexes above are built from the LOCAL attendees table for
	// THAT year, not from CampMinder. Before this guard, a stale or partial
	// local snapshot for a season that already happened read as "nobody is
	// enrolled", and the sweep hard-deleted real historical placements with no
	// way back. Every year outside the active season keeps the pre-#2028
	// create/update-only behavior that was safe before this pass existed.
	// deleteLodgingOrphans repeats the SyncSuccessful half of this guard
	// itself, matching the idiom every other derived sync in this package
	// uses before its own orphan pass (e.g. FamilyCampDerivedSync.
	// deleteOrphanedAdults, NormalizeGeographicSync) -- so the
	// check travels with the delete even if this call site is ever moved.
	if synced := s.sweepSeasons(); !slices.Contains(synced, year) {
		slog.Info("lodging_assignments_sync: skipping orphan sweep -- year is not a synced season",
			"year", year, "synced_seasons", synced)
	} else {
		s.SyncSuccessful = true
		if delErr := s.deleteLodgingOrphans(year, now); delErr != nil {
			return delErr
		}
	}

	priorCounts, err := s.valueCountsByCMID(year-1, fieldTargets)
	if err != nil {
		return err
	}

	// Spec 4.4's passive warning: a mapped field that saw values last year and
	// none this year. It is a warning and never an auto-disable -- a form that
	// has not been sent yet looks exactly like a retired field, and inferring
	// retirement would have silently dropped FAM CAMP-Share Comments.
	for _, f := range lodgingSourceFields {
		if counts[f.CMID] == 0 && priorCounts[f.CMID] > 0 {
			s.issues.Record(Issue{
				Kind:        issueFieldZeroValues,
				RawValue:    f.Name,
				SourceField: f.Name,
				Year:        year,
			})
		}
	}

	issuesCreated, issuesUpdated, err := s.issues.Flush(now)
	if err != nil {
		return fmt.Errorf("flushing ingest issues: %w", err)
	}
	s.debugLog("Work queue flushed", "created", issuesCreated, "updated", issuesUpdated)

	// After Flush, so a row this run re-observed is saved before it is closed.
	// Flush never closes anything itself: it upserts only what this run saw, so
	// a party history now places would otherwise stay on the queue forever.
	issuesClosed, err := s.issues.CloseAnswered()
	if err != nil {
		return fmt.Errorf("closing queue rows history answered: %w", err)
	}

	// The same reasoning for cabin_conflict rows (OD-52): an Adult Reg adult
	// whose person cabin now matches their family's, or who is no longer on the
	// family's card, was not re-observed, and their open row closes. Only when
	// the person grain read every value -- otherwise "not observed" means
	// "not read".
	conflictsCleared := 0
	if s.personGrainRan {
		if conflictsCleared, err = s.issues.CloseClearedConflicts(); err != nil {
			return fmt.Errorf("closing cleared cabin conflicts: %w", err)
		}
	}
	notesSettled, err := s.issues.CloseSettled(s.valuesRead, counts)
	if err != nil {
		return fmt.Errorf("closing settled queue rows: %w", err)
	}

	if err := UpsertFieldMappingStatus(s.App, year, counts, priorCounts); err != nil {
		return fmt.Errorf("updating field mapping status: %w", err)
	}

	s.SyncSuccessful = true
	// Unconditional, unlike the sibling derived syncs that gate on
	// Stats.Created/Updated/Deleted. Those counters only track assignment rows,
	// and this job has four other writers that never touch them: writeHistory
	// for unresolved placements, the work-queue Flush above, CloseAnswered
	// closing the queue rows history answered (kindred#2784), and
	// UpsertFieldMappingStatus, which writes a row per source field on every run
	// whatever it found. Reaching this line therefore means the database changed.
	if err := s.forceWALCheckpoint(); err != nil {
		slog.Warn("WAL checkpoint failed", "error", err)
	}

	if s.closedSeasonRun {
		logClosedSeasonUpdatesLeft("lodging_assignments", year, s.Stats.WouldUpdate)
	}
	slog.Info("Lodging assignment ingest completed",
		"year", year,
		"created", s.Stats.Created,
		"updated", s.Stats.Updated,
		"deleted", s.Stats.Deleted,
		"skipped", s.Stats.Skipped,
		"errors", s.Stats.Errors,
		"queued_issues", issuesCreated+issuesUpdated,
		"closed_issues", issuesClosed,
		"cleared_cabin_conflicts", conflictsCleared,
		"settled_issues", notesSettled,
	)
	return nil
}

// syncHouseholdGrain ingests "Family Camp Cabin" -- partition ["Family"], one
// value per household per YEAR, family sessions only.
func (s *LodgingAssignmentsSync) syncHouseholdGrain(
	ctx context.Context, year int, fieldTargets map[string]string, counts map[int]int, now time.Time,
) error {
	indexes, err := buildSessionIndexes(s.App, year, []string{sessionTypeFamily}, true, allParties)
	if err != nil {
		return fmt.Errorf("building household session index: %w", err)
	}
	s.householdIndexes = indexes
	s.householdIndexesLoaded = true
	householdCMIDs, err := s.cmIDsByPBID("households", year)
	if err != nil {
		return err
	}

	defIDs := defIDsForTarget(fieldTargets, targetCabinAssignmentHousehold)
	if len(defIDs) == 0 {
		return nil // the field is unmapped or disabled; nothing to read
	}
	params := dbx.Params{}
	values, err := findAllRecords(s.App, "household_custom_values",
		fmt.Sprintf("year = %d && %s", year, fieldDefClause(defIDs, params)), params)
	if err != nil {
		return err
	}

	read := newCabinValueRead(cmIDFamilyCampCabin, householdCMIDs)
	typed := s.typedCabins(&indexes, values, householdCMIDs, year)
	for _, v := range values {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
		hhCMID := householdCMIDs[v.GetString("household")]
		if v.GetString("value") == "" {
			// An answered blank is a cleared cabin, not a value to ingest.
			read.blank[hhCMID] = true
			continue
		}
		counts[cmIDFamilyCampCabin]++

		if hhCMID == 0 {
			read.unknownOwner = true
			// No CampMinder id to key a placement on. The value was still
			// observed, and counts[] above has already counted it, so dropping
			// it here would hide it from the field_zero_values warning too.
			s.issues.Record(Issue{
				Kind:        issueUnknownParty,
				RawValue:    v.GetString("value"),
				SourceField: fieldNameFamilyCampCabin,
				Year:        year,
			})
			continue
		}
		read.held[hhCMID] = true
		reach := cabinReachOf(&indexes, typed, hhCMID)
		read.holdCards(reach.Cards)
		if len(reach.Windows) == 0 && reach.SameCabinElsewhere {
			continue // the family is in this cabin already, through the card's own value
		}
		s.ingestValue(&ingestContext{
			Year:                 year,
			Raw:                  v.GetString("value"),
			SourceField:          fieldNameFamilyCampCabin,
			HouseholdCMID:        hhCMID,
			Candidates:           reach.Windows,
			Cards:                reach.Cards,
			LastUpdated:          s.currentValueClock(v, year),
			Now:                  now,
			ConfirmedSessionCMID: s.confirmed.forParty(hhCMID, 0),
		})
	}
	s.valuesRead.households = len(values) > 0 && !read.unknownOwner
	// Before the person grain, which compares an Adult Reg adult's cabin with their
	// family's placement and must not find one that was just cleared.
	return s.sweepClearedPlacements(year, read, now)
}

// syncPersonGrain ingests "Reportable Family Camp Cabin" -- partition
// ["Camper","Adult"], person_custom_values, adult weekends.
//
// Measured against 2024/2025: every one of these values whose person has an
// active enrollment is enrolled in an `adult` session and none in a `family` one,
// so the candidate set is adult sessions -- plus, from OD-52, the Family Camp
// weekend an Adult Reg (`family_adult`) enrolment is paired with, which
// buildSessionIndexes adds whatever sessionTypes names. The
// handful with no enrollment at all (5 in 2024, 4 in 2025) fall through to a
// no_session queue item, unless they cancelled (cancelledParties).
func (s *LodgingAssignmentsSync) syncPersonGrain(
	ctx context.Context, year int, fieldTargets map[string]string, counts map[int]int, now time.Time,
) error {
	indexes, err := buildSessionIndexes(s.App, year, []string{sessionTypeAdult}, false, allParties)
	if err != nil {
		return fmt.Errorf("building person session index: %w", err)
	}
	sessionIndex := indexes.Attribution
	s.personIndexes = indexes
	personCMIDs, err := s.cmIDsByPBID("persons", year)
	if err != nil {
		return err
	}

	defIDs := defIDsForTarget(fieldTargets, targetCabinAssignmentPerson)
	if len(defIDs) == 0 {
		return nil // the field is unmapped or disabled; nothing to read
	}
	params := dbx.Params{}
	values, err := findAllRecords(s.App, "person_custom_values",
		fmt.Sprintf("year = %d && %s", year, fieldDefClause(defIDs, params)), params)
	if err != nil {
		return err
	}

	read := newCabinValueRead(cmIDReportableFamilyCampCabin, personCMIDs)
	for _, v := range values {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
		personCMID := personCMIDs[v.GetString("person")]
		if v.GetString("value") == "" {
			// An answered blank is a cleared cabin, not a value to ingest.
			read.blank[personCMID] = true
			continue
		}
		counts[cmIDReportableFamilyCampCabin]++

		if personCMID == 0 {
			read.unknownOwner = true
			// See the household-grain twin above: counted, unkeyable, and so
			// invisible to every other signal unless it is queued here.
			s.issues.Record(Issue{
				Kind:        issueUnknownParty,
				RawValue:    v.GetString("value"),
				SourceField: fieldNameReportableFamilyCampCabin,
				Year:        year,
			})
			continue
		}
		read.held[personCMID] = true

		s.ingestValue(&ingestContext{
			Year:                 year,
			Raw:                  v.GetString("value"),
			SourceField:          fieldNameReportableFamilyCampCabin,
			PersonCMID:           personCMID,
			Candidates:           sessionIndex[personCMID],
			LastUpdated:          s.currentValueClock(v, year),
			Now:                  now,
			ConfirmedSessionCMID: s.confirmed.forParty(0, personCMID),
		})
	}
	s.personGrainRan = true
	s.valuesRead.persons = len(values) > 0 && !read.unknownOwner
	return s.sweepClearedPlacements(year, read, now)
}

// defIDsForTarget returns the custom_field_defs PB ids mapped to one target
// column, sorted so the generated filter is deterministic.
func defIDsForTarget(fieldTargets map[string]string, target string) []string {
	out := make([]string, 0, 2)
	for defID, t := range fieldTargets {
		if t == target {
			out = append(out, defID)
		}
	}
	slices.Sort(out)
	return out
}

// fieldDefClause renders a parenthesised OR of field_definition equalities and
// registers the bound parameters.
//
// This filtering has to happen in SQL, not in Go. person_custom_values holds
// 1.6M rows -- 181k for a single year -- while at most two field definitions are
// ever mapped, so reading the year and discarding the rest paged through
// hundreds of thousands of rows via LIMIT/OFFSET, whose cost grows with the
// offset. Scoping the query to the mapped definitions turns that into a few
// hundred rows.
//
// The ids are PocketBase record ids rather than user input, but they stay
// parameterised anyway: the cost is nil and the habit is what keeps an
// apostrophe-bearing value from becoming a syntax error elsewhere in this file.
func fieldDefClause(defIDs []string, params dbx.Params) string {
	clauses := make([]string, 0, len(defIDs))
	for i, id := range defIDs {
		name := fmt.Sprintf("fd%d", i)
		params[name] = id
		clauses = append(clauses, "field_definition = {:"+name+"}")
	}
	return "(" + strings.Join(clauses, " || ") + ")"
}

// ingestContext is one observed cabin value, ready to resolve and attribute.
type ingestContext struct {
	Year          int
	Raw           string
	SourceField   string
	HouseholdCMID int
	PersonCMID    int
	Candidates    []SessionWindow
	// Cards maps a weekend's CampMinder id to the households whose placement this
	// value is there. HouseholdCMID stays the household the value sits on, which
	// is what history, a confirmed weekend and the work queue are keyed by; the
	// two differ only for lodging_two_households.go's families. Nil for a person.
	Cards       map[int][]int
	LastUpdated time.Time
	Now         time.Time
	// ConfirmedSessionCMID is the weekend staff picked for a party CampMinder
	// cannot place itself, read off lodging_ingest_issues.confirmed_session_cm_id.
	// 0 means unconfirmed, which is every party on the usual path. It is resolved
	// against Candidates below and never trusted on its own.
	ConfirmedSessionCMID int

	// fromHistory marks a per-weekend copy ingestFromHistory made, so a dry
	// run's plan can say which placements the history rule produced.
	fromHistory bool
	// card is the one household writeAttributed is placing now.
	card int
}

// ingestValue resolves, attributes, and writes one observed cabin value.
// Every failure path queues a work item; none drops the value and none errors
// out of the run. One value is ignored on purpose, and ignored says so: the
// party has no weekend because they cancelled (cancelledParties).
//
// A party at two or more weekends from 2026 on is attributed weekend by weekend
// from captured value history (ingestFromHistory, kindred#2784). Everything
// else -- one weekend, a staff-confirmed weekend, a season before capture
// began, a value with no usable clock -- takes the path below, unchanged.
func (s *LodgingAssignmentsSync) ingestValue(in *ingestContext) (ignored bool) {
	// Before the name is looked up, so a name only cancelled people typed never
	// joins the Unresolved names list (kindred#2762). No comparison with a
	// family's cabin either: their cabin_conflict rows are left as they are.
	if len(in.Candidates) == 0 && s.cancelled.has(in.HouseholdCMID, in.PersonCMID) {
		s.issues.HoldConflictsFor(in.PersonCMID)
		return true
	}
	if weekends, ok := s.historyWeekends(in); ok {
		s.ingestFromHistory(in, weekends)
		return false
	}

	res := s.resolveObserved(in)

	// A weekend staff confirmed wins, because AttributeSession by ruling settles
	// nothing here: with two or more candidates it returns an advisory BestGuess
	// and places nothing. This is the ONLY thing that turns a confirmation into a
	// board row, and it does so through the sync's own transform path rather than
	// as a write-in -- everything below this point is untouched by the feature.
	// historyWeekends declines a confirmed party for the same reason: the
	// confirmation still wins over history.
	//
	// A confirmation naming a weekend the party does not attend falls through to
	// the heuristic, which records the ambiguity exactly as before: the value
	// stays unplaced and the queue item stays (or is re-opened) open. See
	// confirmedAttribution for why the miss must not be a placement.
	attr, confirmed := confirmedAttribution(in.Candidates, in.ConfirmedSessionCMID)
	if !confirmed {
		attr = AttributeSession(in.Candidates, in.LastUpdated)
	}
	if attr.Reason != attrSingleSession {
		// No weekend, so no comparison with a family's cabin either: the
		// person's cabin_conflict rows are left as they are (OD-52).
		s.issues.HoldConflictsFor(in.PersonCMID)
		s.issues.Record(Issue{
			Kind:             attr.Reason,
			RawValue:         in.Raw,
			SourceField:      in.SourceField,
			Year:             in.Year,
			HouseholdCMID:    in.HouseholdCMID,
			PersonCMID:       in.PersonCMID,
			SuggestedSession: attr.BestGuess,
			CandidateCMIDs:   attr.CandidateCMIDs(),
		})
		return false // flag, do not guess (spec 3.6)
	}

	if s.deferToFamilyCard(in, res, attr) != ownCard {
		return false // on the family's card; see lodging_cabin_conflict.go
	}
	s.writeAttributed(in, res, attr)
	return false
}

// resolveObserved resolves one cabin string and queues the string when no alias
// covers it (or more than one does). The value is not dropped: the caller still
// attributes it, and an unresolved placement is preserved in history.
func (s *LodgingAssignmentsSync) resolveObserved(in *ingestContext) AliasResolution {
	res := s.resolver.Resolve(in.Raw, in.Year)
	if !res.Resolved {
		kind := issueUnresolvedAlias
		if res.Ambiguous {
			kind = issueAmbiguousAlias
		}
		s.issues.Record(Issue{
			Kind: kind, RawValue: in.Raw, SourceField: in.SourceField, Year: in.Year,
		})
	}
	return res
}

// historyWeekends decides whether a value takes the history rule, and if so
// what each of the party's weekends gets.
//
// It declines -- sending the value down the unchanged path -- for a season
// before capture began (historyAttributionFirstSeason), a single-weekend party
// (ruled unchanged), a party staff confirmed a weekend for (the confirmation
// wins), a current value with no clock (nothing to order it against), and a
// timeline that places no weekend at all. The last cannot arise from real data
// -- the party's last weekend always takes the current value -- but a party
// history cannot place must still be flagged, not silently skipped.
func (s *LodgingAssignmentsSync) historyWeekends(in *ingestContext) ([]weekendValue, bool) {
	if in.Year < historyAttributionFirstSeason || len(in.Candidates) < 2 || in.LastUpdated.IsZero() {
		return nil, false
	}
	if _, confirmed := confirmedAttribution(in.Candidates, in.ConfirmedSessionCMID); confirmed {
		return nil, false
	}
	fieldCMID, ok := retainedFieldCMID(in.SourceField)
	if !ok {
		return nil, false
	}

	key := valueHistoryKey{FieldCMID: fieldCMID, HouseholdCMID: in.HouseholdCMID, PersonCMID: in.PersonCMID}
	current := valueWrite{At: in.LastUpdated, Value: in.Raw}
	weekends := attributeFromHistory(in.Candidates, withoutContradictedClears(s.valueHistory[key], current),
		current, in.Now, s.location())
	for i := range weekends {
		if weekends[i].placed() {
			return weekends, true
		}
	}
	return nil, false
}

// ingestFromHistory writes each weekend the history rule determined, through
// the same resolve-and-write path as any other placement, and records the
// answer so the queue rows asking "which weekend?" close once the run commits.
//
// Each weekend's string is resolved on its own: an earlier weekend's cabin is
// a different string from the current one. A weekend the rule could not
// determine is left unplaced, as it always was, and named in the closing note --
// as is one it determined but could not place (its string maps to no unit, or
// the write failed), so the note never reads as a complete answer when it is not.
// The answer is recorded only when at least one weekend was actually placed --
// a party whose every string failed to resolve is still blocked, by the alias
// rows queued above, and its session question has not been settled on the board.
func (s *LodgingAssignmentsSync) ingestFromHistory(in *ingestContext, weekends []weekendValue) {
	answer := SessionAnswer{
		Year: in.Year, SourceField: in.SourceField,
		HouseholdCMID: in.HouseholdCMID, PersonCMID: in.PersonCMID,
	}
	for _, w := range weekends {
		switch {
		case !w.Known:
			answer.Overwritten = append(answer.Overwritten, w.Window)
		case w.Value == "":
			answer.Cleared = append(answer.Cleared, w.Window)
		default:
			one := *in
			one.Raw = w.Value
			one.fromHistory = true
			res := s.resolveObserved(&one)
			attr := Attribution{SessionID: w.Window.ID, Candidates: in.Candidates, Reason: attrSingleSession}
			switch s.deferToFamilyCard(&one, res, attr) {
			case familyCardCompared:
				// On the family's card: the family's placement answers this
				// weekend as surely as a placement of their own would.
				answer.OnFamilyCard = append(answer.OnFamilyCard, w.Window)
				continue
			case familyCardUncompared:
				answer.Unplaced = append(answer.Unplaced, w.Window)
				continue
			case ownCard:
			}
			if s.writeAttributed(&one, res, attr) {
				answer.Placed = append(answer.Placed, w.Window)
			} else {
				answer.Unplaced = append(answer.Unplaced, w.Window)
			}
		}
	}
	if len(answer.Placed) > 0 || len(answer.OnFamilyCard) > 0 {
		s.issues.Answer(answer)
	}
}

// writeAttributed writes one value already attributed to exactly one weekend,
// and reports whether the weekend now has (or on a dry run, would have) a
// placement behind it. A staff_touched row counts: the placement exists and the
// ingest leaves it alone (see upsertAssignment). A household value is written for
// every card it reaches at that weekend (its own household's, unless Cards says
// otherwise).
func (s *LodgingAssignmentsSync) writeAttributed(in *ingestContext, res AliasResolution, attr Attribution) bool {
	if in.PersonCMID > 0 {
		return s.writePlacement(in, res, attr)
	}
	cards := in.Cards[attr.SessionCMID()]
	if len(cards) == 0 {
		cards = []int{in.HouseholdCMID}
	}
	placed := true
	for _, card := range cards {
		one := *in
		one.card = card
		placed = s.writePlacement(&one, res, attr) && placed
	}
	return placed
}

func (s *LodgingAssignmentsSync) writePlacement(in *ingestContext, res AliasResolution, attr Attribution) bool {
	// History records the OBSERVED label whether or not it resolved --
	// old_unit / new_unit are TEXT for exactly this reason.
	label := in.Raw
	if res.Resolved {
		label = unitLabel(res.UnitCodes)
	}

	// Everything above this line computes; everything below it writes. The guard
	// belongs here and not further down because recordHistory -- one of the
	// write paths -- sits upstream of the placement itself, inserting into
	// lodging_assignment_history for a string no alias covers. A guard placed
	// just before upsertAssignment would honor DryRun for the placement table
	// and miss that one. The work queue is unaffected either way -- Record is
	// in-memory, and Sync returns before Flush on a dry run.
	if s.DryRun {
		// Plan only what the real run would write: a placement it keeps as stored stays out of the
		// plan (the person grain then reads the stored row), and one it refuses is a write
		// failure, as in the real run. A closed season's dry run also counts what it would do.
		if res.Resolved {
			input := s.assignmentInputFor(in, res, attr, label)
			switch s.countAndClassifyDryRunPlacement(&input) {
			case dryRunPlacedAsStored:
				return true
			case dryRunUnplaced:
				s.Stats.Errors++
				s.recordWriteFailure(in)
				return false
			case dryRunPlan: // planned below
			}
		}
		planned := PlannedPlacement{
			SessionCMID: attr.SessionCMID(), HouseholdCMID: in.card, PersonCMID: in.PersonCMID,
			Resolved: res.Resolved, FromHistory: in.fromHistory,
		}
		if res.Resolved {
			planned.UnitIDs = s.placementFor(res)
			if in.card > 0 && in.PersonCMID == 0 {
				if s.plannedHouseholdUnits == nil {
					s.plannedHouseholdUnits = make(map[householdSessionKey][]string)
				}
				s.plannedHouseholdUnits[householdSessionKey{in.card, planned.SessionCMID}] = planned.UnitIDs
			}
		}
		s.DryRunPlan = append(s.DryRunPlan, planned)
		return res.Resolved
	}

	if !res.Resolved {
		// Nothing to point a placement at, but the observation is preserved in
		// history and the string is already in the work queue.
		//
		// Every value -- single-weekend or history-attributed -- is re-read on
		// every daily run (#2760 brings adult values daily), so an unresolved
		// observation is written once, not once a day. A changed string is a
		// new label and still records.
		seen, err := s.unresolvedHistoryRecorded(in, attr.SessionCMID(), label)
		if err != nil {
			slog.Error("Checking unresolved-placement history", "raw", in.Raw, "error", err)
			s.Stats.Errors++
			return false
		}
		if seen {
			return false
		}
		if err := s.recordHistory(in, attr.SessionID, attr.SessionCMID(), label); err != nil {
			slog.Error("Recording unresolved-placement history", "raw", in.Raw, "error", err)
			s.Stats.Errors++
		}
		return false
	}

	input := s.assignmentInputFor(in, res, attr, label)

	if err := s.upsertAssignment(&input, in.Now); err != nil {
		slog.Error("Upserting lodging assignment", "raw", in.Raw, "error", err)
		s.Stats.Errors++
		s.recordWriteFailure(in)
		return false
	}
	return true
}

// loadHistory reads the season's captured cabin writes for the history rule.
// A season before capture began loads nothing: the rule does not apply to it.
//
// A read failure is fatal, like loadConfirmedSessions'. Carrying on with an
// empty index would still place parties -- the current value is a timeline on
// its own -- but would close their queue rows with a note claiming an earlier
// weekend's cabin "was overwritten before capture began" when it was merely
// unread.
func (s *LodgingAssignmentsSync) loadHistory(year int) error {
	s.valueHistory = nil
	if year < historyAttributionFirstSeason {
		return nil
	}
	history, err := loadValueHistory(s.App, year, s.location())
	if err != nil {
		return err
	}
	s.valueHistory = history
	return nil
}

// location returns the camp's timezone, resolved once per service.
func (s *LodgingAssignmentsSync) location() *time.Location {
	if s.campLoc == nil {
		s.campLoc = campLocation()
	}
	return s.campLoc
}

// currentValueClock is when CampMinder says a custom value was written: its
// last_updated.
//
// For a season the history rule covers, it is parsed defensively, and when it
// cannot be parsed at all the row's own `updated` stamp -- when our sync last
// saved it, the current value's equivalent of lodging_value_history's
// observed_at -- stands in, and the fallback is logged. A prior season keeps
// exactly the parse it always had: its only reader is AttributeSession's
// advisory suggestion, and prior years are not to move.
func (s *LodgingAssignmentsSync) currentValueClock(v *core.Record, year int) time.Time {
	raw := v.GetString("last_updated")
	if year < historyAttributionFirstSeason {
		t, _ := ParseCampMinderTimestamp(raw)
		return t
	}
	if t, ok := parseSourceChangeTime(raw, s.location()); ok {
		return t
	}
	observed := v.GetDateTime("updated").Time()
	slog.Warn("lodging_assignments_sync: last_updated unparseable; timing the current value by when it was observed",
		"custom_value_id", v.Id, "last_updated", raw, "observed_at", observed.Format(time.RFC3339))
	return observed
}

// recordWriteFailure queues a value the ingest resolved and attributed but could
// not persist.
//
// Stats.Errors and the log line already record it, but Stats is never written
// anywhere and the log rotates, so without this the value is accounted for
// nowhere the morning after -- the silent drop spec 6.2 rules out, arrived at by
// a different route than an unmapped string.
func (s *LodgingAssignmentsSync) recordWriteFailure(in *ingestContext) {
	s.issues.Record(Issue{
		Kind:          issueWriteFailed,
		RawValue:      in.Raw,
		SourceField:   in.SourceField,
		Year:          in.Year,
		HouseholdCMID: in.HouseholdCMID,
		PersonCMID:    in.PersonCMID,
	})
}

// placementFor turns a resolution into the units a placement occupies.
//
// One room or ten, the answer is the alias's own member set: a merged slot is
// the set, not a row naming it. EnsureMerge existed only because a placement
// could hold a single id.
//
// NOTHING JUDGES THE MEMBER SET HERE, deliberately. Every member_units set is
// hand-authored in the admin UI, the valid configurations are not enumerable as
// tree shape, and no consumer needs the set to match a container -- see
// docs/architecture/lodging-occupancy.md. The ingest records what CampMinder
// holds; constraints belong where a human is choosing, not here.
func (s *LodgingAssignmentsSync) placementFor(res AliasResolution) []string {
	return res.UnitIDs
}

// upsertAssignment writes the placement and appends a history row when the
// observed label differs from what is stored.
//
// A staff_touched row is left untouched. The guard is defensive: NO code path
// sets staff_touched on a live row today. lodging_write_service sets it on
// scenario rows (lodging_assignments_draft) only, where staff actually plan, and
// this ingest writes false on create. It keeps a future live-board write from
// being reverted by the next CampMinder value, so a live row skipped here is
// not evidence that a human moved that party. Where staff's scenario disagrees
// with an ingested value, the scenario/CampMinder compare is what shows it.
func (s *LodgingAssignmentsSync) upsertAssignment(in *assignmentInput, now time.Time) error {
	if err := ValidateAssignmentGrain(AssignmentGrain{
		HouseholdCMID: in.HouseholdCMID, PersonCMID: in.PersonCMID,
		UnitIDs: in.UnitIDs,
	}); err != nil {
		return fmt.Errorf("refusing to write an illegal assignment: %w", err)
	}

	existing, err := s.findAssignment(in)
	if err != nil {
		return err
	}

	if existing != nil && existing.GetBool("staff_touched") {
		s.Stats.Skipped++
		return nil
	}

	// Snapshot BEFORE the rec.Set calls below. rec aliases existing on the update
	// path, so every Set mutates the record the comparison would read -- a
	// changed-check written against existing after the Sets compares the new
	// payload with itself and concludes nothing changed, every time.
	oldLabel, oldSource := "", ""
	var oldUnits []string
	oldPartySize := 0
	if existing != nil {
		oldLabel = s.labelOf(existing)
		oldUnits = existing.GetStringSlice("units")
		oldSource = existing.GetString("source")
		oldPartySize = existing.GetInt("party_size")
	}

	rec := existing
	isNew := rec == nil
	if isNew {
		col, findErr := s.App.FindCollectionByNameOrId("lodging_assignments")
		if findErr != nil {
			return fmt.Errorf("finding lodging_assignments: %w", findErr)
		}
		rec = core.NewRecord(col)
		rec.Set("session", in.SessionID)
		// Required (migration 1500000124). PocketBase's Set on a column that does
		// not exist is a silent no-op, so a schema that has not caught up shows up
		// as a required-field validation error here rather than as a wrong row.
		rec.Set("session_cm_id", in.SessionCMID)
		rec.Set("year", in.Year)
		rec.Set("household_cm_id", in.HouseholdCMID)
		rec.Set("person_cm_id", in.PersonCMID)
		rec.Set("staff_touched", false)
	}
	rec.Set("units", in.UnitIDs)
	rec.Set("party_size", in.PartySize)
	rec.Set("source", sourceCampMinderSync)

	// The label answers "did this party MOVE"; it does not answer "did anything
	// change". party_size is recomputed every run from enrollment and the adults
	// table, both of which move independently of the cabin string, so skipping
	// on the label alone discards a corrected occupancy count for as long as the
	// household stays put -- and buildPartySizeIndexes exists precisely because
	// a wrong party size is a wrong cabin capacity.
	//
	// unitsChanged compares the member SET, not the slice -- see its own comment
	// for why a position-sensitive comparison is not safe here.
	changed := isNew || storedPlacementDiffers(oldLabel, oldUnits, oldSource, oldPartySize, in)
	if !changed {
		s.Stats.Skipped++
		return nil
	}
	// A closed season creates a missing placement but leaves a stored one as it is, however
	// CampMinder answers it today (closed_season_create_only.go): counted, with no save and no
	// history row. An old season's first cabin fill depends on the create above.
	if !isNew && s.closedSeasonRun {
		s.Stats.WouldUpdate++
		return nil
	}
	if err := s.App.Save(rec); err != nil {
		return fmt.Errorf("saving assignment: %w", err)
	}
	if isNew {
		s.Stats.Created++
	} else {
		s.Stats.Updated++
	}

	// History is a record of MOVES. A party-size correction in the same cabin is
	// not one, and appending a row for it would fill the audit trail with
	// old_unit == new_unit noise.
	if !isNew && oldLabel == in.NewUnitLabel {
		return nil
	}

	return s.writeHistory(&historyInput{
		HouseholdCMID: in.HouseholdCMID, PersonCMID: in.PersonCMID,
		SessionID: in.SessionID, SessionCMID: in.SessionCMID, Year: in.Year,
		OldUnit: oldLabel, NewUnit: in.NewUnitLabel,
		SourceField: in.SourceField, Now: now,
	})
}

// storedPlacementDiffers reports whether writing in over a stored placement, snapshotted before
// the write, would change it: the one comparison upsertAssignment and a closed season's dry run
// both judge by.
func storedPlacementDiffers(
	oldLabel string, oldUnits []string, oldSource string, oldPartySize int, in *assignmentInput,
) bool {
	return oldLabel != in.NewUnitLabel ||
		unitsChanged(oldUnits, in.UnitIDs) ||
		oldPartySize != in.PartySize ||
		oldSource != sourceCampMinderSync
}

// assignmentInputFor is the resolved placement writeAttributed would write for one attributed value.
func (s *LodgingAssignmentsSync) assignmentInputFor(
	in *ingestContext, res AliasResolution, attr Attribution, label string,
) assignmentInput {
	input := assignmentInput{
		SessionID:     attr.SessionID,
		SessionCMID:   attr.SessionCMID(),
		Year:          in.Year,
		HouseholdCMID: in.card,
		PersonCMID:    in.PersonCMID,
		SourceField:   in.SourceField,
		NewUnitLabel:  label,
		UnitIDs:       s.placementFor(res),
	}
	input.PartySize = s.partySize(in, attr.SessionID)
	return input
}

// dryRunPlacement is what the real run's upsertAssignment would do with a resolved placement.
type dryRunPlacement int

const (
	dryRunPlan           dryRunPlacement = iota // it writes (creates or updates) or keeps a match
	dryRunPlacedAsStored                        // it keeps a stored row that differs (staff_touched, or a closed season)
	dryRunUnplaced                              // it refuses the placement as a write failure
)

// countAndClassifyDryRunPlacement tells a dry run what the real run would do with a resolved
// placement, by the same checks upsertAssignment makes, and on a closed season COUNTS it as the
// real run would (created, skipped, would_update): call it once per placement. An open season's
// dry run counts nothing here. A refused placement is forecast as the real run's write failure, so
// it counts on Stats.Errors on any dry run, and the dry run reads failed as the real run would.
func (s *LodgingAssignmentsSync) countAndClassifyDryRunPlacement(in *assignmentInput) dryRunPlacement {
	if err := ValidateAssignmentGrain(AssignmentGrain{
		HouseholdCMID: in.HouseholdCMID, PersonCMID: in.PersonCMID, UnitIDs: in.UnitIDs,
	}); err != nil {
		return dryRunUnplaced
	}
	existing, err := s.findAssignment(in)
	if err != nil {
		slog.Error("Looking up assignment for the dry run", "error", err)
		return dryRunUnplaced
	}
	switch {
	case existing == nil:
		if s.closedSeasonRun {
			s.Stats.Created++
		}
	case existing.GetBool("staff_touched"):
		if s.closedSeasonRun {
			s.Stats.Skipped++
		}
		return dryRunPlacedAsStored
	case !s.closedSeasonRun:
	case storedPlacementDiffers(s.labelOf(existing), existing.GetStringSlice("units"),
		existing.GetString("source"), existing.GetInt("party_size"), in):
		s.Stats.WouldUpdate++
		return dryRunPlacedAsStored
	default:
		s.Stats.Skipped++
	}
	return dryRunPlan
}

// assignmentInput is one resolved placement ready to write.
type assignmentInput struct {
	SessionID     string
	SessionCMID   int
	Year          int
	HouseholdCMID int
	PersonCMID    int
	UnitIDs       []string
	PartySize     int
	SourceField   string
	NewUnitLabel  string
}

func (s *LodgingAssignmentsSync) findAssignment(in *assignmentInput) (*core.Record, error) {
	// Keyed on session_cm_id, NOT the `session` relation (kindred#2042,
	// migration 1500000147 re-keys idx_lodging_assign_hh_live /
	// idx_lodging_assign_person_live to match). camp_sessions is unique on
	// (cm_id, year), so the two select the same row -- until the camp_sessions
	// record is RECREATED rather than updated, which replaces its PocketBase id
	// and leaves this lookup finding nothing while the row sits in the table.
	// The next sync then writes a duplicate beside it rather than updating it.
	//
	// No scenario clause: migration 1500000132 dropped that column. The ingest
	// owns this table outright and every row in it IS the live plan -- staff
	// planning happens in lodging_assignments_draft, which this sync never
	// touches. Filtering on the column now fails the whole upsert with
	// "unknown field \"scenario\"", so do not reinstate it.
	//
	// Note `> 0` is not used on the three number columns because each is
	// compared to a known value, but never write `!= ''` against any of them:
	// PocketBase numbers are NUMERIC DEFAULT 0 NOT NULL and SQLite treats
	// 0-vs-empty-string inequality as TRUE, which would match every row of the
	// other grain.
	const filter = "session_cm_id = {:sessionCMID} && year = {:year} && " +
		"household_cm_id = {:hh} && person_cm_id = {:person}"
	rows, err := s.App.FindRecordsByFilter("lodging_assignments", filter, "", 1, 0, dbx.Params{
		"sessionCMID": in.SessionCMID, "year": in.Year,
		"hh": in.HouseholdCMID, "person": in.PersonCMID,
	})
	if err != nil {
		return nil, fmt.Errorf("looking up assignment: %w", err)
	}
	if len(rows) == 0 {
		return nil, nil
	}
	return rows[0], nil
}

// labelOf renders an existing assignment's placement the same way ingestValue
// renders an observed one, so the two are comparable.
//
// AN ID THAT RESOLVES TO NOTHING CONTRIBUTES NOTHING. UnitCode returns the
// empty string for an id it cannot map, and 1500000134's backfill can leave
// exactly that behind -- it copies member_units across verbatim, because
// filtering against lodging_units would silently change what a placement
// points at. Appending the empty code anyway made unitLabel sort it FIRST and
// join it, so a set holding one dangling id and one real room rendered as
// "+<code>" -- an empty label glued to the real one with a leading "+". The
// observed label is only ever built from resolved ids, so the
// two could never match, and upsertAssignment's `oldLabel == in.NewUnitLabel`
// short-circuit failed to fire: writeHistory appended a row claiming the
// household moved out of a cabin whose name began with a "+".
//
// The re-save still happens -- unitsChanged sees the dangling id leave the set
// -- which is right. What must not happen is the history row, because the
// audit trail records MOVES and this party never left its cabin.
func (s *LodgingAssignmentsSync) labelOf(rec *core.Record) string {
	unitIDs := rec.GetStringSlice("units")
	if len(unitIDs) == 0 {
		return ""
	}
	codes := make([]string, 0, len(unitIDs))
	for _, id := range unitIDs {
		if code := s.resolver.UnitCode(id); code != "" {
			codes = append(codes, code)
		}
	}
	if len(codes) == 0 {
		return ""
	}
	return unitLabel(codes)
}

// unitLabel renders member unit codes as a placement label.
//
// The sort is what makes the label comparable. A placement is keyed on the
// member SET, not the slice -- PocketBase returns relation ids in storage
// order, which is not guaranteed stable, so joining in stored order would make
// the label of a multi-room placement depend on which order the ids happened to
// come back in. That would make the same placement read as a move on the next
// run: a re-save and a history row for a household that never left its cabin.
func unitLabel(codes []string) string {
	sorted := slices.Clone(codes)
	slices.Sort(sorted)
	return strings.Join(sorted, "+")
}

// unitsChanged reports whether two unit id lists name a different SET, ignoring
// storage order -- see unitLabel's comment on the same trap. Comparing the
// slices positionally would read a stored reordering as a move.
func unitsChanged(old, current []string) bool {
	a, b := slices.Clone(old), slices.Clone(current)
	slices.Sort(a)
	slices.Sort(b)
	return !slices.Equal(a, b)
}

type historyInput struct {
	HouseholdCMID int
	PersonCMID    int
	SessionID     string
	SessionCMID   int
	Year          int
	OldUnit       string
	NewUnit       string
	SourceField   string
	Now           time.Time
}

func (s *LodgingAssignmentsSync) writeHistory(in *historyInput) error {
	col, err := s.App.FindCollectionByNameOrId("lodging_assignment_history")
	if err != nil {
		return fmt.Errorf("finding lodging_assignment_history: %w", err)
	}
	rec := core.NewRecord(col)
	rec.Set("household_cm_id", in.HouseholdCMID)
	rec.Set("person_cm_id", in.PersonCMID)
	rec.Set("session", in.SessionID)
	// Optional here, unlike the placement tables, because a history row is meant
	// to outlive its session with `session` blanked. This is the column that lets
	// such a row still name the weekend it described.
	rec.Set("session_cm_id", in.SessionCMID)
	rec.Set("year", in.Year)
	rec.Set("old_unit", in.OldUnit)
	rec.Set("new_unit", in.NewUnit)
	rec.Set("detected_at", in.Now.Format("2006-01-02 15:04:05.000Z"))
	rec.Set("source_field", in.SourceField)
	if err := s.App.Save(rec); err != nil {
		return fmt.Errorf("saving history: %w", err)
	}
	return nil
}

// recordHistory logs an observation that has no resolvable placement.
func (s *LodgingAssignmentsSync) recordHistory(
	in *ingestContext, sessionID string, sessionCMID int, label string,
) error {
	return s.writeHistory(&historyInput{
		HouseholdCMID: in.card, PersonCMID: in.PersonCMID,
		SessionID: sessionID, SessionCMID: sessionCMID, Year: in.Year,
		OldUnit: "", NewUnit: label,
		SourceField: in.SourceField, Now: in.Now,
	})
}

// unresolvedHistoryRecorded reports whether lodging_assignment_history already
// holds this unresolved observation: the same party, weekend and season, the
// same observed label, written as an unresolved placement (old_unit empty)
// through the same source field.
func (s *LodgingAssignmentsSync) unresolvedHistoryRecorded(
	in *ingestContext, sessionCMID int, label string,
) (bool, error) {
	params := dbx.Params{
		"hh": in.card, "person": in.PersonCMID,
		"session": sessionCMID, "year": in.Year,
	}
	filter := "household_cm_id = {:hh} && person_cm_id = {:person} && " +
		"session_cm_id = {:session} && year = {:year} && old_unit = '' && " +
		eqOrEmpty("new_unit", "label", label, params) + " && " +
		eqOrEmpty("source_field", "field", in.SourceField, params)
	rows, err := s.App.FindRecordsByFilter("lodging_assignment_history", filter, "", 1, 0, params)
	if err != nil {
		return false, fmt.Errorf("looking up unresolved-placement history: %w", err)
	}
	return len(rows) > 0, nil
}

// buildPartySizeIndexes loads everything partySize needs in three scans.
//
// persons and attendees are hard requirements -- a wrong party size is a wrong
// cabin capacity. The adults table is not: party_size is a display
// denormalisation, and a child count alone is more useful to the board than
// failing the whole ingest because that table is missing or unreadable, so a
// failure there warns and leaves the index empty.
func (s *LodgingAssignmentsSync) buildPartySizeIndexes(year int) error {
	persons, err := findAllRecords(s.App, "persons", fmt.Sprintf("year = %d", year))
	if err != nil {
		return fmt.Errorf("indexing persons for party size: %w", err)
	}
	householdCMIDs, err := s.cmIDsByPBID(householdsCollection, year)
	if err != nil {
		return fmt.Errorf("indexing households for party size: %w", err)
	}
	s.personsByHouseholdCMID = make(map[int][]*core.Record)
	s.householdOfPerson = make(map[int]int, len(persons))
	s.drawnElsewhere = make(map[int]bool)
	for _, p := range persons {
		hh := householdsOf(p, householdCMIDs)
		if hh.Card > 0 {
			s.personsByHouseholdCMID[hh.Card] = append(s.personsByHouseholdCMID[hh.Card], p)
			s.householdOfPerson[p.GetInt("cm_id")] = hh.Card
		}
		if hh.Typed != hh.Card {
			s.drawnElsewhere[hh.Typed] = true
		}
	}

	attendees, err := findAllRecords(s.App, "attendees",
		// NG-02: a retired enrollment sizes no party, as a deleted one did not.
		liveRowsFilter(fmt.Sprintf("year = %d && status_id = %d", year, statusIDActiveEnrolled)))
	if err != nil {
		return fmt.Errorf("indexing attendees for party size: %w", err)
	}
	// OD-52: an Adult Reg adult's attendee row names the Adult Reg session, but
	// they take a bed at its paired Family Camp weekend, so they are counted
	// there too -- an adults-only household's party is its Adult Reg adults.
	paired, err := loadAdultRegPairedWindows(s.App, year)
	if err != nil {
		return fmt.Errorf("indexing Adult Reg pairings for party size: %w", err)
	}
	s.enrolledByPersonSession = make(map[string]int, len(attendees))
	for _, a := range attendees {
		session := a.GetString("session")
		s.enrolledByPersonSession[a.GetString("person")+"|"+session]++
		if w, ok := paired[session]; ok {
			s.enrolledByPersonSession[a.GetString("person")+"|"+w.ID]++
		}
	}

	s.adultsByHouseholdPBID = make(map[string]int)
	adults, err := findAllRecords(s.App, "family_camp_adults", fmt.Sprintf("year = %d", year))
	if err != nil {
		slog.Warn("Adult index unavailable; party sizes will cover children only",
			"year", year, "error", err)
		return nil //nolint:nilerr // see the doc comment
	}
	for _, a := range adults {
		if hh := a.GetString("household"); hh != "" {
			s.adultsByHouseholdPBID[hh]++
		}
	}
	return nil
}

// partySize counts the people this placement has to hold: actively enrolled
// persons for the session plus, at household grain, the accompanying adults
// CampMinder does not enroll (they exist only as custom-field values, scraped
// into family_camp_adults).
func (s *LodgingAssignmentsSync) partySize(in *ingestContext, sessionID string) int {
	if in.PersonCMID > 0 {
		return 1
	}

	enrolled := 0
	householdPBIDs := make(map[string]bool, 1)
	for _, p := range s.personsByHouseholdCMID[in.card] {
		// One bed per person: a duplicate attendee row for the same person and
		// weekend is a data anomaly, not a second occupant, so this counts people
		// with an enrollment rather than enrollment rows.
		if s.enrolledByPersonSession[p.Id+"|"+sessionID] > 0 {
			enrolled++
		}
		if hh := p.GetString("household"); hh != "" {
			householdPBIDs[hh] = true
		}
	}

	// Counted over the household's DISTINCT PocketBase ids, so an adult is
	// counted once however many enrolled children share that household.
	adultCount := 0
	for hh := range householdPBIDs {
		adultCount += s.adultsByHouseholdPBID[hh]
	}
	return enrolled + adultCount
}

// activeSeasonYear resolves the primary season this deployment is maintaining
// right now, independent of s.Year. deleteLodgingOrphans runs for it and the
// season before it (sweepSeasons); any other year (an explicit ?year= sync, a
// historical replay) is one this ingest is not currently responsible
// for, and gets create/update only.
//
// s.ActiveSeasonYear, when set, is returned directly -- the injection point
// tests use instead of t.Setenv (#2289). When it is unset (the zero value),
// this falls back to CAMPMINDER_SEASON_ID via ParseSeasonYear(), same as
// before. Either way, a resolution failure fails closed: 0 can never equal a
// validated 2017-2050 year (Sync already rejected anything outside that
// range), so an unset/invalid season blocks the sweep rather than
// accidentally allowing it.
func (s *LodgingAssignmentsSync) activeSeasonYear() int {
	if s.ActiveSeasonYear != 0 {
		return s.ActiveSeasonYear
	}
	active, err := ParseSeasonYear()
	if err != nil {
		return 0
	}
	return active
}

// sweepSeasons is every season the #2028 orphan sweep may run for: the synced
// seasons, primary first ([N, N-1], SyncedSeasons). Both are synced every night,
// so their local attendees snapshot is as fresh as the primary's; N-2 and older
// are not, and stay create/update only.
//
// The pair is derived from activeSeasonYear() (the primary; s.ActiveSeasonYear
// injects it in tests) exactly as SyncedSeasons derives it. A primary that
// cannot be resolved gives nil, which matches no year: the sweep fails closed.
func (s *LodgingAssignmentsSync) sweepSeasons() []int {
	primary := s.activeSeasonYear()
	if primary == 0 {
		return nil
	}
	return []int{primary, primary - 1}
}

// deleteLodgingOrphans removes lodging_assignments rows for a party no longer
// actively enrolled in the session the row names -- #2028's mirror-table half.
//
// Callers: Sync()'s year gate above is the only call site, and it never calls
// this function for a year other than the active season. SyncSuccessful is
// checked again here regardless, matching the shared idiom every other
// derived sync in this package uses before its own orphan pass
// (BaseSyncService.DeleteOrphans; FamilyCampDerivedSync.deleteOrphanedAdults;
// NormalizeGeographicSync) -- deletion only ever runs once the
// read it is trusting has actually completed, and the check travels with the
// delete rather than living only at one call site.
//
// Orphan detection reuses findLodgingEnrollmentOrphans (stranded_assignment_
// cleanup.go) -- the SAME predicate stranded_assignment_cleanup's production
// audit runs against lodging_assignments -- instead of a hand-rolled copy, so
// the audit log and the actual deletion can never silently disagree about
// which rows are orphaned. That function is driven by absence from the
// attribution readings of s.householdIndexes / s.personIndexes
// (mirrorPresence), the indexes syncHouseholdGrain / syncPersonGrain just
// built above, not re-derived --
// exactly as bunk_assignments.deleteOrphans() is driven by absence from its own
// CampMinder pull. A household that cancels after being placed keeps its cabin
// value in household_custom_values (CampMinder does not clear it), so
// ingestValue's Candidates go empty and the row is never revisited by the
// write path; this pass is the only thing that ever will revisit it. The same
// function also carries the per-session reliability guard: a session with zero
// reliably-enrolled parties of a grain is left untouched, so an attendee-sync
// hiccup can't read as "everyone cancelled" and empty the whole session.
//
// staff_touched is NOT a guard here, unlike upsertAssignment's write-path
// skip: that skip would protect a live-row staff move (none is written today)
// from a CONFLICTING campminder_sync value, but a cancelled household is not
// attending regardless of who last touched its placement -- the same ruling
// #2028 makes for the draft-null pass in stranded_assignment_cleanup.go. A
// household whose people ARE at the weekend, on another household's card, has not
// cancelled: keepTypedHouseholdRow decides its row, and keeps a staff-touched one.
//
// Every other way a lodging_assignments row changes is recorded in
// lodging_assignment_history (writeHistory, called from upsertAssignment and
// recordHistory above); a hard delete with no history row would be
// unrecoverable AND untraceable, so this writes one too -- OldUnit the
// placement's label just before removal, NewUnit empty, SourceField
// sourceFieldOrphanSweep so it reads distinctly from a CampMinder field name.
func (s *LodgingAssignmentsSync) deleteLodgingOrphans(year int, now time.Time) error {
	if !s.SyncSuccessful {
		slog.Info("lodging_assignments_sync: skipping orphan sweep -- sync not marked successful")
		return nil
	}

	rows, err := findAllRecords(s.App, "lodging_assignments", fmt.Sprintf("year = %d", year))
	if err != nil {
		return fmt.Errorf("querying lodging_assignments for orphan sweep: %w", err)
	}

	byID := make(map[string]*core.Record, len(rows))
	candidates := make([]lodgingOrphanCandidate, 0, len(rows))
	for _, rec := range rows {
		hhCMID := rec.GetInt("household_cm_id")
		personCMID := rec.GetInt("person_cm_id")
		if hhCMID == 0 && personCMID == 0 {
			continue // grain-less row -- not this pass's concern
		}
		byID[rec.Id] = rec
		candidates = append(candidates, lodgingOrphanCandidate{
			RecordID: rec.Id, SessionCMID: rec.GetInt("session_cm_id"),
			HouseholdCMID: hhCMID, PersonCMID: personCMID,
		})
	}

	orphans := findLodgingEnrollmentOrphans(
		mirrorPresence(&s.householdIndexes), mirrorPresence(&s.personIndexes), candidates)

	placed := make(map[householdSessionKey]bool, len(byID))
	for _, rec := range byID {
		if hh := rec.GetInt("household_cm_id"); hh > 0 {
			placed[householdSessionKey{hh, rec.GetInt("session_cm_id")}] = true
		}
	}
	for _, c := range orphans {
		rec := byID[c.RecordID]
		if keep, sourceField := s.keepTypedHouseholdRow(rec, placed); !keep {
			s.removePlacement(rec, sourceField, now)
		}
	}
	return nil
}

// cmIDsByPBID maps a collection's PB record id -> its CampMinder id for one
// year. Both custom-value tables address their party by PB relation
// (household_custom_values.household, person_custom_values.person) while every
// cross-table key in this project is a CampMinder id, so each grain needs this
// translation before it can key an assignment.
func (s *LodgingAssignmentsSync) cmIDsByPBID(collection string, year int) (map[string]int, error) {
	records, err := findAllRecords(s.App, collection, fmt.Sprintf("year = %d", year))
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(records))
	for _, r := range records {
		out[r.Id] = r.GetInt("cm_id")
	}
	return out, nil
}

// valueCountsByCMID counts observed values per source field for a year, feeding
// spec 4.4's passive "no values this year, some last year" warning.
func (s *LodgingAssignmentsSync) valueCountsByCMID(year int, fieldTargets map[string]string) (map[int]int, error) {
	out := map[int]int{}
	defs, err := findAllRecords(s.App, "custom_field_defs", "")
	if err != nil {
		return out, err
	}
	cmIDByPBID := make(map[string]int, len(defs))
	for _, d := range defs {
		cmIDByPBID[d.Id] = d.GetInt("cm_id")
	}

	// Scoped to the mapped definitions for the same reason as the grain scans:
	// counting a prior year must not page through 181k person_custom_values rows.
	defIDs := make([]string, 0, len(fieldTargets))
	for defID := range fieldTargets {
		defIDs = append(defIDs, defID)
	}
	if len(defIDs) == 0 {
		return out, nil
	}
	slices.Sort(defIDs)

	for _, collection := range []string{"household_custom_values", "person_custom_values"} {
		params := dbx.Params{}
		rows, findErr := findAllRecords(s.App, collection,
			fmt.Sprintf("year = %d && value != '' && %s", year, fieldDefClause(defIDs, params)), params)
		if findErr != nil {
			return out, findErr
		}
		for _, r := range rows {
			out[cmIDByPBID[r.GetString("field_definition")]]++
		}
	}
	return out, nil
}

func (s *LodgingAssignmentsSync) forceWALCheckpoint() error {
	db := s.App.DB()
	if db == nil {
		return fmt.Errorf("unable to get database connection")
	}
	if _, err := db.NewQuery("PRAGMA wal_checkpoint(FULL)").Execute(); err != nil {
		return fmt.Errorf("WAL checkpoint failed: %w", err)
	}
	return nil
}
