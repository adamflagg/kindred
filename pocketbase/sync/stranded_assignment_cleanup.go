// Package sync provides synchronization services between CampMinder and PocketBase.
package sync

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// msgOrphanProd is the Warn message for the observe-only production audit.
// Hoisted to a const to keep the call site within the line-length limit.
const msgOrphanProd = "stranded_assignment_cleanup: orphaned production assignments detected " +
	"(bunk lost its plan or camper no longer enrolled) — not deleted (bunk_assignments sync owns prod cleanup)"

// msgOrphanLodgingProd is the Warn message for the lodging mirror's
// observe-only audit -- lodging_assignments' actual deletion is
// LodgingAssignmentsSync.deleteLodgingOrphans' job (#2028), driven by absence
// from the CampMinder cabin value, the same split of responsibility
// bunk_assignments has with msgOrphanProd above.
const msgOrphanLodgingProd = "stranded_assignment_cleanup: orphaned production lodging_assignments detected " +
	"(party no longer enrolled) — not deleted (lodging_assignments_sync owns prod cleanup)"

// orphanLogSampleSize caps how many record triplets either WARN line above prints. F8: prod
// hit a few hundred orphaned production bunk_assignments in one run and the log dumped them all into a
// single ~30 KB line. The true count is always in the "count" field regardless; this only
// bounds the sample, matching the precedent financial_transactions.go's logCrossSeason set for
// an unbounded per-run list.
const orphanLogSampleSize = 10

// strandedCandidate is the minimal projection of an assignment row needed for
// orphan-detection — decoupled from *core.Record so the detection logic is
// unit-testable without a database. BunkID drives bunk-stranding (the bunk lost
// its plan); PersonID drives enrollment-orphaning (the camper cancelled).
type strandedCandidate struct {
	RecordID  string
	SessionID string
	BunkID    string
	PersonID  string
}

// strandedPairKey builds the composite key used to test membership of a
// (session, X) pair — X is a bunk for plan validity, or a person for enrollment.
// Both args are PocketBase record IDs.
func strandedPairKey(sessionID, otherID string) string {
	return sessionID + ":" + otherID
}

// findStrandedAssignments returns the candidates whose (session, bunk) pair is
// absent from validPairs — i.e. the bunk has no bunk_plan for that session.
// Candidates with no bunk are skipped (already unassigned). Candidates whose
// session is absent from plannedSessions are also skipped: a session with zero
// bunk_plans is unreliable (that session's plans may have failed to sync), so
// sweeping its drafts would null every valid assignment for the session.
func findStrandedAssignments(
	validPairs, plannedSessions map[string]bool,
	candidates []strandedCandidate,
) []strandedCandidate {
	stranded := []strandedCandidate{}
	for _, c := range candidates {
		if c.BunkID == "" {
			continue
		}
		if !plannedSessions[c.SessionID] {
			continue
		}
		if !validPairs[strandedPairKey(c.SessionID, c.BunkID)] {
			stranded = append(stranded, c)
		}
	}
	return stranded
}

// findEnrollmentOrphans returns the candidates whose (session, person) pair is
// absent from enrolledPairs — i.e. the camper is no longer actively enrolled
// (status_id=2) in that session. Candidates with no person are skipped.
// Candidates whose session is absent from enrolledSessions are also skipped: a
// session with zero enrolled attendees is unreliable (attendees may have failed
// to sync), so sweeping its drafts would delete every draft for the session.
// Mirrors findStrandedAssignments — the same guard shape, keyed on the camper
// instead of the bunk.
func findEnrollmentOrphans(
	enrolledSessions, enrolledPairs map[string]bool,
	candidates []strandedCandidate,
) []strandedCandidate {
	orphans := []strandedCandidate{}
	for _, c := range candidates {
		if c.PersonID == "" {
			continue
		}
		if !enrolledSessions[c.SessionID] {
			continue
		}
		if !enrolledPairs[strandedPairKey(c.SessionID, c.PersonID)] {
			orphans = append(orphans, c)
		}
	}
	return orphans
}

// dedupeByRecordID merges candidate slices, keeping the first occurrence of each
// RecordID — a production row flagged by both passes (bunk gone AND camper
// cancelled) is counted once.
func dedupeByRecordID(groups ...[]strandedCandidate) []strandedCandidate {
	seen := make(map[string]bool)
	merged := []strandedCandidate{}
	for _, g := range groups {
		for _, c := range g {
			if seen[c.RecordID] {
				continue
			}
			seen[c.RecordID] = true
			merged = append(merged, c)
		}
	}
	return merged
}

// splitDraftsToDeleteAndUnassign decides what happens to each flagged draft.
// Owner ruling 2026-10-29: "if someone moves from enrolled to another status? we
// can kill their draft placements." So an enrollment orphan is DELETED, whatever
// its bunk; a bunk-stranded draft whose camper is still enrolled is only
// UNASSIGNED. A draft flagged by both is deleted, once, and never also unassigned.
func splitDraftsToDeleteAndUnassign(
	stranded, orphaned []strandedCandidate,
) (toDelete, toUnassign []strandedCandidate) {
	toDelete = dedupeByRecordID(orphaned)
	deleting := make(map[string]bool, len(toDelete))
	for _, c := range toDelete {
		deleting[c.RecordID] = true
	}
	toUnassign = []strandedCandidate{}
	for _, c := range dedupeByRecordID(stranded) {
		if !deleting[c.RecordID] {
			toUnassign = append(toUnassign, c)
		}
	}
	return toDelete, toUnassign
}

// loadEnrolledAttendeeSets returns (enrolledSessions, enrolledPairs) built from
// status_id=2 attendees for the year. On query failure it records the error and
// returns empty maps — the enrollment-orphan pass then becomes a no-op via its
// per-session guard (fail closed: never sweep on enrollment we couldn't read).
func loadEnrolledAttendeeSets(app core.App, year int, stats *Stats) (enrolledSessions, enrolledPairs map[string]bool) {
	enrolledSessions = make(map[string]bool)
	enrolledPairs = make(map[string]bool)
	// NG-02: a retired enrollment is not enrolled, as a deleted one was not.
	attendees, err := app.FindRecordsByFilter("attendees",
		liveRowsFilter(fmt.Sprintf("year = %d && status_id = 2", year)), "", 0, 0)
	if err != nil {
		stats.Errors++
		slog.Error("stranded_assignment_cleanup: query attendees (enrollment pass skipped)", "error", err)
		return enrolledSessions, enrolledPairs
	}
	for _, a := range attendees {
		sessionID := a.GetString("session")
		enrolledSessions[sessionID] = true
		enrolledPairs[strandedPairKey(sessionID, a.GetString("person"))] = true
	}
	return enrolledSessions, enrolledPairs
}

// attendeeSyncRun is the part of a recorded attendees run (sync_runs) the enrollment-delete gate
// reads.
type attendeeSyncRun struct {
	Status                    string
	Errors, Rejected, Deleted int
	// Retired counts the attendee rows the run retired rather than deleted (NG-02 = D: a closed
	// season keeps its stale enrollment, stamped). The same short feed, so it holds the same way.
	Retired int
}

// enrollmentDeleteHoldReason says why the deletes that go by enrollment must wait, or "" when the
// season's newest attendee sync (nil: none on record) was complete enough to trust (UB-3327-3,
// CodeRabbit's Major on #3327). They are this job's two draft deletes and the bunk request cleanup
// (purgeOrphanedRequests). The nightly's declines of a request whose friend is not enrolled wait by
// the same rule, in target_enrollment_reconcile.py.
//
// All of them read "no longer enrolled" off the attendees table, and an incomplete attendee
// sync can drop an enrolled camper's row from it. Each condition below is one way that happens:
//
//   - a failed run, or one that counted an infrastructure error: a person that errors before it
//     is tracked -- no PersonID -- is swept from attendees as an orphan by that same run;
//   - a rejected record: the run's own orphan sweep already stands down for it, and so do we;
//   - a run that removed attendee rows: CampMinder stopped returning those people. That is how a
//     silently short feed looks, so the deletes wait one sync. A short feed is put right by the
//     next full one, which re-creates the rows and leaves the drafts alone; a person who really
//     left is still gone next time, and that run removes nothing, so the deletes go ahead then.
//
// Holding costs a day. Deleting on a bad night costs staff their hand-placed drafts, or the
// requests they made and decided on. A hold that lasts is told to staff (enrollmentHoldNights).
func enrollmentDeleteHoldReason(run *attendeeSyncRun) string {
	switch {
	case run == nil:
		return "no attendee sync is on record for this season"
	case run.Status != statusSuccess:
		return "the season's latest attendee sync failed"
	case run.Errors > 0:
		return fmt.Sprintf("the season's latest attendee sync counted %d errors", run.Errors)
	case run.Rejected > 0:
		return fmt.Sprintf("the season's latest attendee sync rejected %d records", run.Rejected)
	case run.Deleted > 0:
		return fmt.Sprintf("the season's latest attendee sync removed %d attendee rows CampMinder "+
			"stopped returning; deletes wait for the next sync to confirm them", run.Deleted)
	case run.Retired > 0:
		return fmt.Sprintf("the season's latest attendee sync retired %d attendee rows CampMinder "+
			"stopped returning; deletes wait for the next sync to confirm them", run.Retired)
	}
	return ""
}

// enrollmentDeleteHold reads the season's newest real (non-dry) attendees run from sync_runs and
// returns enrollmentDeleteHoldReason for it. It reads the table rather than the orchestrator's
// memory so a manual run, the nightly and the prior-season pass all judge the same record. A
// query that fails holds too: never delete on an attendee sync we could not read.
func enrollmentDeleteHold(app core.App, year int) string {
	runs, err := app.FindRecordsByFilter(syncRunsCollection,
		"service = {:svc} && year = {:year} && dry_run = false", "-started", 1, 0,
		dbx.Params{"svc": serviceNameAttendees, "year": year})
	if err != nil {
		return "the attendee sync history could not be read: " + err.Error()
	}
	if len(runs) == 0 {
		return enrollmentDeleteHoldReason(nil)
	}
	r := runs[0]
	retired, err := attendeesRetiredSince(app, year, r.GetDateTime("started"))
	if err != nil {
		return "the season's retired attendee rows could not be read: " + err.Error()
	}
	return enrollmentDeleteHoldReason(&attendeeSyncRun{
		Status: r.GetString("status"), Errors: r.GetInt("errors_count"),
		Rejected: r.GetInt("rejected_count"), Deleted: r.GetInt("deleted_count"), Retired: retired,
	})
}

// attendeesRetiredSince counts the season's attendee rows retired at or after started: the ones
// that run retired. A retire is a save, so it lands in the run's updated_count, not deleted_count;
// retired_at is stamped once, when the row first goes, so an earlier run's retire is not counted.
func attendeesRetiredSince(app core.App, year int, started types.DateTime) (int, error) {
	if started.IsZero() {
		return 0, nil
	}
	rows, err := app.FindRecordsByFilter(attendeesCollection,
		"year = {:year} && "+retiredAtField+" >= {:started}", "", 0, 0,
		dbx.Params{"year": year, "started": started.String()})
	if err != nil {
		return 0, fmt.Errorf("reading retired attendees: %w", err)
	}
	return len(rows), nil
}

// msgEnrollmentDeletesHeld is the Warn logged when the gate above holds a pass's deletes.
const msgEnrollmentDeletesHeld = "stranded_assignment_cleanup: deletes of drafts for campers no longer " +
	"enrolled held until a complete attendee sync"

// lodgingOrphanCandidate is the minimal projection of a lodging placement row
// (draft or mirror) needed for enrollment-orphan detection. Dual grain: at
// most one of HouseholdCMID / PersonCMID is set, matching lodging_assignments'
// own dual-grain rule (1500000119).
type lodgingOrphanCandidate struct {
	RecordID string
	// The weekend's CampMinder id, read off the row's own `session_cm_id`
	// rather than its `session` relation (kindred#2042). The relation's PB id
	// is replaced when a camp_sessions record is recreated rather than
	// updated, which re-points the attendees but not the lodging rows -- and
	// every candidate then falls through the per-session reliability guard, so
	// the sweep silently becomes a permanent no-op.
	SessionCMID   int
	HouseholdCMID int
	PersonCMID    int
}

// lodgingPresence is one grain's side of the orphan predicate: the windows that
// count a party present, and the sessions trusted enough to judge at all.
type lodgingPresence struct {
	windows  map[int][]SessionWindow
	reliable map[int]bool
}

// draftPresence judges scenario drafts by ENROLMENT: a draft is staff's
// placement of a party that is at the weekend, however it got there, so an
// adults-only Adult Reg household's card is never swept as not enrolled.
func draftPresence(idx *sessionIndexes) lodgingPresence {
	return lodgingPresence{windows: idx.Enrolment, reliable: reliableEnrolledSessions(idx.Direct)}
}

// mirrorPresence judges CampMinder mirror rows (lodging_assignments) by
// ATTRIBUTION: a mirror row is CampMinder's value placed at a weekend, and one
// at a weekend the value can no longer reach is stale. OD-52: a household
// placed at its Adult Reg weekend while adults-only stops reaching it once its
// family enrolls elsewhere (like for like), and its row there must go, or the
// grandparent's card keeps reading the family's cabin through the household
// fallback. LodgingAssignmentsSync.deleteLodgingOrphans deletes by this and
// reconcileLodgingOrphans' production audit reports by it, so the two agree.
func mirrorPresence(idx *sessionIndexes) lodgingPresence {
	return lodgingPresence{windows: idx.Attribution, reliable: reliableEnrolledSessions(idx.Direct)}
}

// findLodgingEnrollmentOrphans returns the candidates whose party (household or
// person, by CampMinder id) is absent from its named session in household /
// person -- the household/person-grain analog of findEnrollmentOrphans above,
// built from buildSessionIndexes rather than a second attendees query, per
// #2028's insistence on reuse over re-derivation. A candidate naming neither id
// is skipped (grain-less); a session with zero reliably-enrolled parties of
// that grain is skipped entirely, mirroring findEnrollmentOrphans' own
// per-session guard.
func findLodgingEnrollmentOrphans(
	household, person lodgingPresence,
	candidates []lodgingOrphanCandidate,
) []lodgingOrphanCandidate {
	orphans := []lodgingOrphanCandidate{}
	for _, c := range candidates {
		switch {
		case c.HouseholdCMID > 0:
			if !household.reliable[c.SessionCMID] {
				continue
			}
			if !sessionIndexHasWindow(household.windows[c.HouseholdCMID], c.SessionCMID) {
				orphans = append(orphans, c)
			}
		case c.PersonCMID > 0:
			if !person.reliable[c.SessionCMID] {
				continue
			}
			if !sessionIndexHasWindow(person.windows[c.PersonCMID], c.SessionCMID) {
				orphans = append(orphans, c)
			}
		}
	}
	return orphans
}

// lodgingCandidatesFromRecords projects lodging_assignments /
// lodging_assignments_draft rows into candidates for
// findLodgingEnrollmentOrphans. Shared by the draft-delete and prod-audit
// halves of reconcileLodgingOrphans below, which otherwise duplicate this loop
// verbatim except for the by-id index the draft half needs to delete by.
//
// placedOnly skips rows with no units. The prod audit passes true, exactly as
// it always has: an unplaced mirror row has nothing to report. The draft pass
// passes false, because a party no longer enrolled loses its draft row even
// when an earlier run (or staff) already cleared its units -- the lodging twin
// of the summer pass reading drafts whose bunk is already null.
func lodgingCandidatesFromRecords(
	records []*core.Record, placedOnly bool,
) (map[string]*core.Record, []lodgingOrphanCandidate) {
	byID := make(map[string]*core.Record, len(records))
	candidates := make([]lodgingOrphanCandidate, 0, len(records))
	for _, r := range records {
		if placedOnly && len(r.GetStringSlice("units")) == 0 {
			continue // already unplaced -- nothing to report
		}
		byID[r.Id] = r
		candidates = append(candidates, lodgingOrphanCandidate{
			RecordID: r.Id, SessionCMID: r.GetInt("session_cm_id"),
			HouseholdCMID: r.GetInt("household_cm_id"), PersonCMID: r.GetInt("person_cm_id"),
		})
	}
	return byID, candidates
}

// StrandedAssignmentCleanupSync silently cleans up scenario draft assignments
// that no longer make sense, for either of two reasons:
//   - the bunk no longer has a bunk_plan for their session (staff reorganized
//     the session's bunk plan): the draft is UNASSIGNED (bunk + bunk_plan
//     nulled) and the camper falls back into the scenario's Unassigned pool;
//   - the camper is no longer actively enrolled (status_id=2) in that session
//     (they cancelled/withdrew after the scenario was built): the draft row is
//     DELETED (owner ruling 2026-10-29), whether or not it still had a bunk --
//     but only after a complete attendee sync for the season; on any other
//     night the deletes wait and the reason is logged (enrollmentDeleteHold).
//
// It audits production for the same (observe-only). It also runs #2028's
// lodging twin: deleting lodging_assignments_draft rows for a household/person
// no longer enrolled, and auditing (never deleting) lodging_assignments the
// same way. Runs as the
// final step of the sync orchestrator — after attendees sync, so enrollment is
// current. PocketBase-only — no CampMinder client.
type StrandedAssignmentCleanupSync struct {
	App   core.App
	Year  int
	Debug bool
	Stats Stats
	// DryRun, when true, computes the same stranded/orphan sets and updates
	// Stats exactly as a normal run would (Updated for unassigns, Deleted for
	// deletes), but skips every write in reconcileStrandedAssignments/
	// reconcileLodgingOrphans: the app.Save that nulls bunk on a draft and the
	// app.Delete calls that remove drafts (kindred#2351). The two production audits are read-only
	// already and are unaffected either way.
	DryRun bool
}

// NewStrandedAssignmentCleanupSync constructs the service.
func NewStrandedAssignmentCleanupSync(app core.App) *StrandedAssignmentCleanupSync {
	return &StrandedAssignmentCleanupSync{App: app}
}

// GetStats returns the current stats snapshot.
func (s *StrandedAssignmentCleanupSync) GetStats() Stats { return s.Stats }

// SetDebug toggles verbose logging (orchestrator hook).
func (s *StrandedAssignmentCleanupSync) SetDebug(debug bool) { s.Debug = debug }

// SetYear sets the year for this run (orchestrator hook).
func (s *StrandedAssignmentCleanupSync) SetYear(year int) { s.Year = year }

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2351).
func (s *StrandedAssignmentCleanupSync) SetDryRun(dryRun bool) { s.DryRun = dryRun }

// WasSuccessful indicates whether the last run encountered no errors.
func (s *StrandedAssignmentCleanupSync) WasSuccessful() bool { return s.Stats.Errors == 0 }

// Sync runs the reconciliation against the configured year. When Year is 0
// (the daily-sync registration path), falls back to CAMPMINDER_SEASON_ID via
// ParseSeasonYear, matching every other yearless service in this package.
func (s *StrandedAssignmentCleanupSync) Sync(_ context.Context) error {
	// Stats describe THIS run, not every run since boot. The orchestrator holds
	// one instance for the process lifetime, so without this the counters climb
	// forever and GetStats() reports a sweep that happened days ago (matching
	// LodgingAssignmentsSync.Sync()'s reset).
	s.Stats = Stats{}

	year := s.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			s.Stats.Errors++
			return fmt.Errorf("stranded_assignment_cleanup: year resolution failed: %w", err)
		}
	}
	// One read for both passes, so they agree on the night.
	hold := enrollmentDeleteHold(s.App, year)
	if err := reconcileStrandedAssignments(s.App, year, &s.Stats, s.DryRun, hold); err != nil {
		return err
	}
	return reconcileLodgingOrphans(s.App, year, &s.Stats, s.DryRun, hold)
}

// reconcileStrandedAssignments is the integration logic:
//  1. Build the valid (session, bunk) set + planned-session set from bunk_plans,
//     and the enrolled (session, person) set + enrolled-session set from
//     status_id=2 attendees, for the year.
//  2. GATE: if there are zero bunk_plans for the year, the plan set is
//     unreliable (bunk_plans sync failed or never ran) — skip entirely. The
//     same per-session guard protects both passes: a session with zero
//     bunk_plans (or zero enrolled attendees) is left untouched, so a partial
//     sync can't sweep an entire session's drafts.
//  3. Sweep bunk_assignments_draft: DELETE rows whose camper is
//     enrollment-orphaned (bunk or no bunk), and null bunk + bunk_plan on rows
//     that are only bunk-stranded, so a still-enrolled camper falls back into
//     the Unassigned pool. See splitDraftsToDeleteAndUnassign.
//  4. Audit bunk_assignments (production): log flagged rows — but do NOT
//     delete. The bunk_assignments sync's own deleteOrphans() owns prod.
//
// holdDeletes, when non-empty, is why this season's attendee sync cannot be trusted
// (enrollmentDeleteHold): no draft is deleted, and the reason is logged. The unassign still
// runs, including for a draft flagged by both reasons -- its camper's enrollment is unknown,
// but its bunk has certainly lost its plan.
func reconcileStrandedAssignments(app core.App, year int, stats *Stats, dryRun bool, holdDeletes string) error {
	yearFilter := fmt.Sprintf("year = %d", year)

	plans, err := app.FindRecordsByFilter("bunk_plans", yearFilter, "", 0, 0)
	if err != nil {
		stats.Errors++
		return fmt.Errorf("stranded_assignment_cleanup: query bunk_plans: %w", err)
	}
	// GATE.
	if len(plans) == 0 {
		slog.Warn("stranded_assignment_cleanup: skipping — no bunk_plans for year (sync may have failed)", "year", year)
		return nil
	}
	validPairs := make(map[string]bool, len(plans))
	plannedSessions := make(map[string]bool)
	for _, p := range plans {
		sessionID := p.GetString("session")
		validPairs[strandedPairKey(sessionID, p.GetString("bunk"))] = true
		plannedSessions[sessionID] = true
	}

	enrolledSessions, enrolledPairs := loadEnrolledAttendeeSets(app, year, stats)

	// --- Draft sweep ---
	// Every draft for the year, not only placed ones: a camper no longer enrolled
	// loses a row whose bunk an earlier run already nulled, too.
	// findStrandedAssignments still skips a draft with no bunk.
	drafts, err := app.FindRecordsByFilter("bunk_assignments_draft", yearFilter, "", 0, 0)
	if err != nil {
		stats.Errors++
		return fmt.Errorf("stranded_assignment_cleanup: query bunk_assignments_draft: %w", err)
	}
	draftByID := make(map[string]*core.Record, len(drafts))
	draftCandidates := make([]strandedCandidate, 0, len(drafts))
	// Bunk validity is derived from the (session, bunk) pair, NOT the draft's own
	// bunk_plan relation: that relation is non-authoritative and may dangle
	// (point at a since-deleted plan) even when the bunk is still planned. A
	// draft whose bunk is still planned and whose camper is still enrolled is
	// left untouched here, stale bunk_plan and all.
	for _, d := range drafts {
		draftByID[d.Id] = d
		draftCandidates = append(draftCandidates, strandedCandidate{
			RecordID:  d.Id,
			SessionID: d.GetString("session"),
			BunkID:    d.GetString("bunk"),
			PersonID:  d.GetString("person"),
		})
	}
	strandedDrafts := findStrandedAssignments(validPairs, plannedSessions, draftCandidates)
	orphanDrafts := findEnrollmentOrphans(enrolledSessions, enrolledPairs, draftCandidates)
	deletable := orphanDrafts
	if holdDeletes != "" {
		if len(orphanDrafts) > 0 {
			slog.Warn(msgEnrollmentDeletesHeld, "pass", "bunk", "year", year,
				"held", len(orphanDrafts), "reason", holdDeletes)
		}
		deletable = nil
	}
	draftsToDelete, draftsToUnassign := splitDraftsToDeleteAndUnassign(strandedDrafts, deletable)

	// writes gates the WAL checkpoint; deleted/unassigned are what this pass did
	// or, on a dry run, would have done -- local, like the lodging pass's, so the
	// log reports this pass alone.
	writes, deleted, unassigned := 0, 0, 0
	for _, c := range draftsToDelete {
		if !dryRun {
			if delErr := app.Delete(draftByID[c.RecordID]); delErr != nil {
				stats.Errors++
				slog.Error("stranded_assignment_cleanup: delete draft", "id", c.RecordID, "error", delErr)
				continue
			}
			writes++
		}
		deleted++
		stats.Deleted++
	}
	for _, c := range draftsToUnassign {
		rec := draftByID[c.RecordID]
		rec.Set("bunk", "")
		rec.Set("bunk_plan", "")
		if !dryRun {
			if saveErr := app.Save(rec); saveErr != nil {
				stats.Errors++
				slog.Error("stranded_assignment_cleanup: unassign draft", "id", c.RecordID, "error", saveErr)
				continue
			}
			writes++
		}
		unassigned++
		stats.Updated++
	}

	// --- Production audit (observe only — bunk_assignments sync owns prod deletion) ---
	prod, err := app.FindRecordsByFilter(
		"bunk_assignments",
		fmt.Sprintf("%s && bunk != ''", yearFilter),
		"", 0, 0,
	)
	if err != nil {
		// Audit-only failure: the draft sweep above already succeeded, so we
		// log + flag it (WasSuccessful() will report false) but do NOT return —
		// a prod-query hiccup must not abort the run or roll back the sweep.
		stats.Errors++
		slog.Error("stranded_assignment_cleanup: query bunk_assignments", "error", err)
	} else {
		prodCandidates := make([]strandedCandidate, 0, len(prod))
		for _, p := range prod {
			prodCandidates = append(prodCandidates, strandedCandidate{
				RecordID:  p.Id,
				SessionID: p.GetString("session"),
				BunkID:    p.GetString("bunk"),
				PersonID:  p.GetString("person"),
			})
		}
		strandedProd := findStrandedAssignments(validPairs, plannedSessions, prodCandidates)
		// Bunk staff have no attendee row by design, so "not enrolled" is not a
		// signal for them. Their assignments are retained on purpose (they record
		// who worked which bunks), so they stay out of the ENROLLMENT-orphan count
		// only; a staff row whose bunk lost its plan is still stranded above.
		orphanProd := findEnrollmentOrphans(enrolledSessions, enrolledPairs,
			dropBunkStaff(app, year, prodCandidates))
		flaggedProd := dedupeByRecordID(strandedProd, orphanProd)
		stats.ProdAuditWarnings = len(flaggedProd)
		if len(flaggedProd) > 0 {
			sample := flaggedProd[:min(len(flaggedProd), orphanLogSampleSize)]
			recs := make([]string, len(sample))
			for i, c := range sample {
				recs[i] = fmt.Sprintf("%s(session=%s,bunk=%s,person=%s)", c.RecordID, c.SessionID, c.BunkID, c.PersonID)
			}
			slog.Warn(msgOrphanProd, "year", year,
				"count", len(flaggedProd), "stranded", len(strandedProd), "orphaned", len(orphanProd), "records", recs)
		}
	}

	// WAL checkpoint after writes.
	if writes > 0 {
		if _, err := app.DB().NewQuery("PRAGMA wal_checkpoint(FULL)").Execute(); err != nil {
			slog.Warn("stranded_assignment_cleanup: WAL checkpoint failed", "error", err)
		}
	}

	slog.Info("stranded_assignment_cleanup complete",
		"year", year,
		"stranded_drafts", len(strandedDrafts),
		"orphaned_drafts", len(orphanDrafts),
		"drafts_deleted", deleted,
		"drafts_unassigned", unassigned,
		"dry_run", dryRun,
		"errors", stats.Errors,
	)
	return nil
}

// dropBunkStaff returns candidates minus those held by the year's bunk staff
// (staff.bunk_staff = true, matched to persons by CampMinder id, the way
// BunkAssignmentsSync.loadMappings identifies them). Read-only. If the staff
// lookup fails it returns the candidates unchanged: this feeds an observe-only
// audit, and over-reporting is the safe failure.
func dropBunkStaff(app core.App, year int, candidates []strandedCandidate) []strandedCandidate {
	staff, err := app.FindRecordsByFilter("staff", fmt.Sprintf("bunk_staff = true && year = %d", year), "", 0, 0)
	if err != nil {
		slog.Warn("stranded_assignment_cleanup: bunk staff lookup failed; staff rows left in audit", "error", err)
		return candidates
	}
	staffCMIDs := make(map[int]bool, len(staff))
	for _, st := range staff {
		if id := st.GetInt("person_id"); id > 0 {
			staffCMIDs[id] = true
		}
	}
	if len(staffCMIDs) == 0 {
		return candidates
	}
	persons, err := app.FindRecordsByFilter("persons", fmt.Sprintf("year = %d", year), "", 0, 0)
	if err != nil {
		slog.Warn("stranded_assignment_cleanup: persons lookup failed; staff rows left in audit", "error", err)
		return candidates
	}
	staffPBIDs := make(map[string]bool, len(staffCMIDs))
	for _, p := range persons {
		if staffCMIDs[p.GetInt("cm_id")] {
			staffPBIDs[p.Id] = true
		}
	}
	kept := make([]strandedCandidate, 0, len(candidates))
	for _, c := range candidates {
		if !staffPBIDs[c.PersonID] {
			kept = append(kept, c)
		}
	}
	return kept
}

// reconcileLodgingOrphans is #2028's weekend mirror of the enrollment-orphan
// half of reconcileStrandedAssignments above. Lodging has no analog of the
// OTHER summer orphan class (a bunk losing its plan): guardUnitDelete
// (lodging/hooks.go) already refuses to delete a unit still held by a
// placement, so there is no equivalent "stranded" state for a unit to fall
// into -- only the enrollment-orphan pass applies here.
//
//  1. lodging_assignments_draft: DELETE rows whose party is no longer
//     enrolled, across every scenario for the year, placed or not. This
//     mirrors the summer pass above, which deletes a no-longer-enrolled
//     camper's drafts (owner ruling 2026-10-29) -- Family Camp models summer,
//     and the two passes used to agree on unassigning, so they now agree on
//     deleting. staff_touched is NOT a skip guard here: a cancelled household
//     is gone whether or not staff moved it, as a cancelled camper's
//     hand-placed summer draft is.
//  2. lodging_assignments (the mirror): audit only. Logs and counts; never
//     deletes. Deletion belongs to LodgingAssignmentsSync: deleteLodgingOrphans
//     for a party no longer enrolled, sweepClearedPlacements for one whose
//     CampMinder cabin was cleared -- the same split of responsibility
//     bunk_assignments already has with the pass above.
//
// holdDeletes holds step 1 exactly as it holds the summer delete above (enrollmentDeleteHold).
func reconcileLodgingOrphans(app core.App, year int, stats *Stats, dryRun bool, holdDeletes string) error {
	householdIndex, err := buildSessionIndexes(app, year, []string{sessionTypeFamily}, true, allParties)
	if err != nil {
		stats.Errors++
		return fmt.Errorf("stranded_assignment_cleanup: building household session index: %w", err)
	}
	personIndex, err := buildSessionIndexes(app, year, []string{sessionTypeAdult}, false, allParties)
	if err != nil {
		stats.Errors++
		return fmt.Errorf("stranded_assignment_cleanup: building person session index: %w", err)
	}

	yearFilter := fmt.Sprintf("year = %d", year)

	// --- Draft sweep ---
	drafts, err := app.FindRecordsByFilter("lodging_assignments_draft", yearFilter, "", 0, 0)
	if err != nil {
		stats.Errors++
		return fmt.Errorf("stranded_assignment_cleanup: query lodging_assignments_draft: %w", err)
	}
	// Family Camp models summer: placed or not, like the summer pass's drafts.
	draftByID, draftCandidates := lodgingCandidatesFromRecords(drafts, false)
	orphanDrafts := findLodgingEnrollmentOrphans(
		draftPresence(&householdIndex), draftPresence(&personIndex), draftCandidates)
	deletable := orphanDrafts
	if holdDeletes != "" {
		if len(orphanDrafts) > 0 {
			slog.Warn(msgEnrollmentDeletesHeld, "pass", "lodging", "year", year,
				"held", len(orphanDrafts), "reason", holdDeletes)
		}
		deletable = nil
	}

	// writes counts only persisted App.Delete calls (gates the WAL checkpoint below,
	// which has nothing to flush on a dry run). deleted counts what this pass DID or
	// WOULD delete -- real or simulated -- and is what the completion log reports,
	// so an operator previewing a dry run sees the household this pass found, not
	// a misleading 0. Deliberately local rather than stats.Deleted: Sync() runs
	// reconcileStrandedAssignments before this function against the same shared
	// *Stats, so stats.Deleted already carries the bunk pass's own count by the
	// time this one logs -- reading it here would double-count that into this
	// pass's number.
	writes := 0
	deleted := 0
	for _, c := range deletable {
		if !dryRun {
			if delErr := app.Delete(draftByID[c.RecordID]); delErr != nil {
				stats.Errors++
				slog.Error("stranded_assignment_cleanup: delete lodging draft", "id", c.RecordID, "error", delErr)
				continue
			}
			writes++
		}
		deleted++
		stats.Deleted++
	}

	// --- Production audit (observe only — LodgingAssignmentsSync owns prod deletion) ---
	prod, err := app.FindRecordsByFilter("lodging_assignments", yearFilter, "", 0, 0)
	if err != nil {
		// Audit-only failure, same convention as the bunk pass: the draft sweep
		// above already succeeded, so this is logged + flagged but must not
		// abort the run or roll back the sweep.
		stats.Errors++
		slog.Error("stranded_assignment_cleanup: query lodging_assignments", "error", err)
	} else {
		_, prodCandidates := lodgingCandidatesFromRecords(prod, true)
		orphanProd := findLodgingEnrollmentOrphans(
			mirrorPresence(&householdIndex), mirrorPresence(&personIndex), prodCandidates)
		stats.LodgingProdAuditWarnings = len(orphanProd)
		if len(orphanProd) > 0 {
			sample := orphanProd[:min(len(orphanProd), orphanLogSampleSize)]
			recs := make([]string, len(sample))
			for i, c := range sample {
				recs[i] = fmt.Sprintf("%s(session_cm_id=%d,household_cm_id=%d,person_cm_id=%d)",
					c.RecordID, c.SessionCMID, c.HouseholdCMID, c.PersonCMID)
			}
			slog.Warn(msgOrphanLodgingProd, "year", year, "count", len(orphanProd), "records", recs)
		}
	}

	if writes > 0 {
		if _, err := app.DB().NewQuery("PRAGMA wal_checkpoint(FULL)").Execute(); err != nil {
			slog.Warn("stranded_assignment_cleanup: WAL checkpoint failed (lodging)", "error", err)
		}
	}

	slog.Info("stranded_assignment_cleanup lodging pass complete",
		"year", year,
		"orphaned_drafts", len(orphanDrafts),
		"drafts_deleted", deleted,
		"dry_run", dryRun,
		"lodging_prod_audit_warnings", stats.LodgingProdAuditWarnings,
		"errors", stats.Errors,
	)
	return nil
}
