package sync

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	bunkrequests "github.com/camp/kindred/pocketbase/bunk_requests"
)

// ReconcileLifecycleSync makes a camper's bunk requests follow them when they
// switch session. A request belongs to one session, and the solver reads only
// the session it is solving, so after a switch it:
//   - declines the old session's requests as a session mismatch (never deletes);
//   - clears `processed` on the answers that have no request in a session the
//     camper is enrolled in, or that lose one here which no such session has, so
//     process_requests reads them again;
//   - puts the declined requests back if the camper returns to that session,
//     once any friend they name is there too.
//
// Requests staff edited, made or merged by hand are treated the same (owner,
// 2026-12-23). A staff decline is never undone: one made before the move is not
// touched, and one made after it clears the note this job restores from (the
// staff-save hook in pocketbase/bunk_requests).
//
// This complements the orphan-purge in bunk_requests sync (which handles
// cancellations by deleting OBRs/BRs for requesters no longer enrolled) and
// the Phase C target-decline sidecar in process_requests (which handles
// requestee-side stale rows by direct UPDATE).
type ReconcileLifecycleSync struct {
	App   core.App
	Year  int
	Debug bool
	Stats Stats
}

// NewReconcileLifecycleSync constructs the sync service.
func NewReconcileLifecycleSync(app core.App) *ReconcileLifecycleSync {
	return &ReconcileLifecycleSync{App: app}
}

// GetStats returns the current stats snapshot.
func (s *ReconcileLifecycleSync) GetStats() Stats {
	return s.Stats
}

// SetDebug toggles verbose logging (orchestrator hook).
func (s *ReconcileLifecycleSync) SetDebug(debug bool) {
	s.Debug = debug
}

// SetYear sets the year for this run (orchestrator hook).
func (s *ReconcileLifecycleSync) SetYear(year int) {
	s.Year = year
}

// WasSuccessful indicates whether the last run encountered no errors.
func (s *ReconcileLifecycleSync) WasSuccessful() bool {
	return s.Stats.Errors == 0
}

// Sync runs the reconciliation against the configured year. When Year is 0
// (the daily-sync registration path in InitializeSyncServices), falls back
// to CAMPMINDER_SEASON_ID via ParseSeasonYear, matching the convention used
// by every other yearless service in this package.
func (s *ReconcileLifecycleSync) Sync(_ context.Context) error {
	// Stats describe THIS run, not the process. The orchestrator registers one
	// long-lived instance, so without this reset the first error of a process's
	// life makes WasSuccessful() false — and applyCompletionStatus records every
	// later run as failed — until the container restarts.
	s.Stats = Stats{}

	year := s.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			s.Stats.Errors++
			return fmt.Errorf("reconcile_request_lifecycle: year resolution failed: %w", err)
		}
	}
	markErrors, err := reconcileRequestLifecycle(s.App, year)
	s.Stats.Errors += markErrors
	if err != nil {
		s.Stats.Errors++
		return err
	}
	return nil
}

// staffRequestKey is where the bunkrequests.SessionMoveKey note names the request
// it is about, when that request was staff's own.
const staffRequestKey = "staff_request"

// yearEnrollments is person cm_id -> enrollment for the year.
type yearEnrollments map[int]*requesterEnrollment

// has reports whether the person is actively enrolled in the session.
func (e yearEnrollments) has(cmID, sessionCMID int) bool {
	return e[cmID] != nil && e[cmID].sessions[sessionCMID]
}

// friendStands reports whether Phase C (orchestrator/target_enrollment_reconcile.py) would leave
// the request standing for where the camper it names is enrolled: in the session, or, for a request
// to be kept apart, in another summer session. Waitlisted is not enrolled.
func (e yearEnrollments) friendStands(br *core.Record) bool {
	friend := br.GetInt("requestee_id")
	if friend <= 0 || e.has(friend, br.GetInt("session_id")) { // 0 for none, negative for an unresolved name
		return true
	}
	return br.GetString("request_type") == "not_bunk_with" && e[friend] != nil && e[friend].bunking
}

// requesterEnrollment is one person's enrollment for the year.
type requesterEnrollment struct {
	sessions map[int]bool // every session they are actively enrolled in, of any type
	bunking  bool         // at least one of those is a session with bunk requests
	// unreadable: an active enrollment's session could not be read, so sessions
	// may be missing the very one the requests belong to.
	unreadable bool
	// changedAt is when any enrollment row last changed, active or not: leaving
	// one of two sessions changes only the row being left.
	changedAt time.Time
}

// reconcileRequestLifecycle is the integration logic. It compares each
// requester's stored bunk_requests with the full set of sessions they are
// enrolled in, and handles the ones that no longer fit (see
// reconcileRequester). Requesters with no summer session left are skipped: the
// orphan purge in bunk_requests sync handles those.
//
// Returns (saveErrors, err) where saveErrors counts per-requester failures
// that did not fail the overall run (sidecar continues on partial failure
// but surfaces the count to Stats so WasSuccessful() reflects reality).
func reconcileRequestLifecycle(app core.App, year int) (int, error) {
	enrollments, err := loadRequesterEnrollments(app, year)
	if err != nil {
		return 0, fmt.Errorf("loading enrolled sessions: %w", err)
	}
	rows, err := app.FindRecordsByFilter("bunk_requests", fmt.Sprintf("year = %d", year), "", 0, 0)
	if err != nil {
		return 0, fmt.Errorf("loading bunk_requests: %w", err)
	}
	// Only a request in a session its requester is not in, or a declined one that
	// may be due back, can need work.
	requesters := map[int]bool{}
	for _, br := range rows {
		cmID := br.GetInt("requester_id")
		if !enrollments.has(cmID, br.GetInt("session_id")) || br.GetString("status") == "declined" {
			requesters[cmID] = true
		}
	}

	saveErrors := 0
	var total sessionMoveCounts
	for cmID := range requesters {
		enrollment := enrollments[cmID]
		if enrollment == nil || !enrollment.bunking || enrollment.unreadable {
			continue
		}
		var counts sessionMoveCounts
		err := app.RunInTransaction(func(txApp core.App) error {
			var txErr error
			counts, txErr = reconcileRequester(txApp, cmID, year, enrollments)
			return txErr
		})
		if err != nil { // rolled back, so the next run starts this requester again
			saveErrors++
			slog.Error("reconcile_request_lifecycle: requester not reconciled",
				"cm_id", cmID, "year", year, "error", err)
			continue
		}
		total.add(counts)
	}

	if total == (sessionMoveCounts{}) && saveErrors == 0 {
		slog.Debug("reconcile_request_lifecycle: no moved requesters", "year", year)
		return 0, nil
	}
	if _, err := app.DB().NewQuery("PRAGMA wal_checkpoint(FULL)").Execute(); err != nil {
		slog.Warn("reconcile_request_lifecycle: WAL checkpoint failed", "error", err)
	}
	slog.Info("reconcile_request_lifecycle complete", "year", year,
		"declined", total.declined, "restored", total.restored, "answers_to_reread", total.reread,
		"staff_requests_declined", total.staffDeclined, "save_errors", saveErrors)
	return saveErrors, nil
}

// sessionMoveCounts is what one run did, for the log.
type sessionMoveCounts struct {
	declined, restored, reread int
	staffDeclined              int // how many of declined were staff's own
}

func (c *sessionMoveCounts) add(o sessionMoveCounts) {
	c.declined += o.declined
	c.restored += o.restored
	c.reread += o.reread
	c.staffDeclined += o.staffDeclined
}

// reconcileRequester brings one requester's requests in line with their
// enrollment. It must run in a transaction and reads their requests inside it:
// saving writes whole rows, so a copy loaded earlier would undo a staff edit made
// since, and a decline saved without its answer cleared would lose the request.
func reconcileRequester(app core.App, cmID, year int, enrollments yearEnrollments) (sessionMoveCounts, error) {
	var counts sessionMoveCounts
	stored, err := app.FindRecordsByFilter("bunk_requests",
		fmt.Sprintf("requester_id = %d && year = %d", cmID, year), "", 0, 0)
	if err != nil {
		return counts, fmt.Errorf("find requests: %w", err)
	}

	placed := map[string]bool{}         // answers with a request in a session they are enrolled in
	placedRequests := map[string]bool{} // those requests, by requestKey
	left := map[string]bool{}           // answers with a request only elsewhere; true if one was live until now
	var declinedNow []*core.Record
	for _, br := range stored {
		field := br.GetString("source_field")
		here := enrollments.has(cmID, br.GetInt("session_id"))
		if here {
			placed[field] = true
			placedRequests[requestKey(br)] = true
		} else if _, seen := left[field]; !seen {
			left[field] = false
		}

		declined := br.GetString("status") == "declined"
		switch {
		case here && declined:
			// A friend who left meanwhile is waited for: Phase C would decline the request
			// again, and bring it back only for staff to approve once more.
			if !enrollments.friendStands(br) {
				continue
			}
			restored, saveErr := restoreAfterReturn(app, br)
			if saveErr != nil {
				return counts, saveErr
			}
			if restored {
				counts.restored++
			}
		case !here && !declined:
			if saveErr := declineForMove(app, br); saveErr != nil {
				return counts, saveErr
			}
			counts.declined++
			if isStaffWork(br) {
				counts.staffDeclined++
			}
			left[field] = true
			declinedNow = append(declinedNow, br)
		}
	}

	// One answer's requests can be in two sessions (session_to_count_in in shared/request_session.py),
	// so one of them in place does not cover another that was just declined.
	lost := map[string]bool{}
	for _, br := range declinedNow {
		if !placedRequests[requestKey(br)] {
			lost[br.GetString("source_field")] = true
		}
	}
	for field := range placed {
		if !lost[field] {
			delete(left, field)
		}
	}
	if len(left) == 0 {
		return counts, nil
	}
	counts.reread, err = markAnswersUnprocessed(app, cmID, year, left, enrollments[cmID].changedAt)
	return counts, err
}

// requestKey is what one camper's request asks for, whichever session it is in.
func requestKey(br *core.Record) string {
	return fmt.Sprintf("%s|%s|%d", br.GetString("source_field"), br.GetString("request_type"), br.GetInt("requestee_id"))
}

// isStaffWork reports whether staff edited, made or merged the request by hand. One the processor itself
// hid behind a stronger answer's is not (processing/stored_requests.py).
func isStaffWork(br *core.Record) bool {
	if br.GetBool("staff_touched") || isHandMadeBunkRequest(br) {
		return true
	}
	metadata := requestMetadata(br)
	if behind := br.GetString("merged_into"); behind != "" && metadata[bunkrequests.JoinedIntoKey] != behind {
		return true
	}
	mergedFrom, _ := metadata["merged_from"].([]any)
	return len(mergedFrom) > 0
}

// requestMetadata reads the metadata object; empty when unset or not an object.
func requestMetadata(br *core.Record) map[string]any {
	metadata := map[string]any{}
	if err := br.UnmarshalJSONField("metadata", &metadata); err != nil || metadata == nil {
		return map[string]any{}
	}
	return metadata
}

// declineForMove declines a request in a session its requester has left, noting
// what it was so a camper who switches back gets it as it stood. Reading the
// answer again could not do that: the old row still holds the unique key.
func declineForMove(app core.App, br *core.Record) error {
	metadata := requestMetadata(br)
	before := map[string]any{
		"status":             br.GetString("status"),
		"disposition_reason": br.GetString("disposition_reason"),
	}
	if isStaffWork(br) {
		before[staffRequestKey] = br.Id
	}
	metadata[bunkrequests.SessionMoveKey] = before
	br.Set("metadata", metadata)
	br.Set("status", "declined")
	br.Set("disposition_reason", bunkrequests.ReasonSessionMismatch)
	if err := app.Save(br); err != nil {
		return fmt.Errorf("decline request %s: %w", br.Id, err)
	}
	return nil
}

// restoreAfterReturn undoes declineForMove. It reports false for a request this
// job did not decline. On one that is staff's own the note must also name it: an
// older merge may have copied another request's note onto it, and staff may have
// declined that one.
func restoreAfterReturn(app core.App, br *core.Record) (bool, error) {
	metadata := requestMetadata(br)
	before, ok := metadata[bunkrequests.SessionMoveKey].(map[string]any)
	if !ok || (isStaffWork(br) && before[staffRequestKey] != br.Id) {
		return false, nil
	}
	delete(metadata, bunkrequests.SessionMoveKey)
	br.Set("metadata", metadata)
	br.Set("status", before["status"])
	br.Set("disposition_reason", before["disposition_reason"])
	if err := app.Save(br); err != nil {
		return false, fmt.Errorf("restore request %s: %w", br.Id, err)
	}
	return true, nil
}

// loadRequesterEnrollments returns person cm_id -> enrollment for the year.
func loadRequesterEnrollments(app core.App, year int) (yearEnrollments, error) {
	// Retired rows (NG-02) are read too, only to date the change: they are never
	// an active enrollment below.
	attendees, err := app.FindRecordsByFilter("attendees", fmt.Sprintf("year = %d", year), "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("query attendees: %w", err)
	}
	if errs := app.ExpandRecords(attendees, []string{"session"}, nil); len(errs) > 0 {
		slog.Warn("reconcile_request_lifecycle: some session expansions failed",
			"errors", errs)
	}

	out := yearEnrollments{}
	for _, a := range attendees {
		cmID := a.GetInt("person_id")
		e := out[cmID]
		if e == nil {
			e = &requesterEnrollment{sessions: map[int]bool{}}
			out[cmID] = e
		}
		if updated := a.GetDateTime("updated").Time(); updated.After(e.changedAt) {
			e.changedAt = updated
		}
		if a.GetInt("status_id") != 2 || !a.GetDateTime(retiredAtField).IsZero() {
			continue
		}
		session := a.ExpandedOne("session")
		if session == nil || session.GetInt("cm_id") == 0 {
			e.unreadable = true
			continue
		}
		e.sessions[session.GetInt("cm_id")] = true
		switch session.GetString("session_type") {
		case sessionTypeMain, sessionTypeEmbedded, "ag": // VALID_BUNKING_SESSION_TYPES in Python
			e.bunking = true
		}
	}
	return out, nil
}

// markAnswersUnprocessed clears `processed` on the requester's answers in
// fields, so process_requests reads them against today's enrollment. A field
// marked true had a live request declined in this run, and is always read again.
// Otherwise an answer already read since the enrollment changed is left: that
// read had its chance, and without this an answer that yields no request would be
// read every night.
//
// changedAt alone would miss two moves: a live season deletes the attendee row
// CampMinder stops returning, which leaves nothing to date the change, and
// `processed` is stamped when an AI run ends, which can be after a switch the run
// did not see.
func markAnswersUnprocessed(
	app core.App, requesterCMID, year int, fields map[string]bool, changedAt time.Time,
) (int, error) {
	// Through the relation, not a persons lookup: persons has one row per season
	// for the same cm_id, and only this season's owns these answers.
	obrs, err := app.FindRecordsByFilter(
		"original_bunk_requests",
		"requester.cm_id = {:requester} && year = {:year} && processed != ''",
		"", 0, 0,
		dbx.Params{"requester": requesterCMID, "year": year},
	)
	if err != nil {
		return 0, fmt.Errorf("find answers: %w", err)
	}

	marked := 0
	for _, obr := range obrs {
		declinedNow, wanted := fields[obr.GetString("field")]
		if !wanted {
			continue
		}
		// An unreadable time parses to zero, which counts as read before the change.
		read, _ := types.ParseDateTime(obr.GetString("processed"))
		if !declinedNow && read.Time().After(changedAt) {
			continue
		}
		obr.Set("processed", "")
		if err := app.Save(obr); err != nil {
			return marked, fmt.Errorf("save answer %s: %w", obr.Id, err)
		}
		marked++
	}
	return marked, nil
}
