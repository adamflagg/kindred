package sync

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Work-queue kinds. These strings must match lodging_ingest_issues.kind's select
// values exactly (migration 1500000122); PocketBase rejects anything else.
const (
	// A cabin string with no alias row covering this year.
	issueUnresolvedAlias = "unresolved_alias"
	// Two or more alias rows whose year windows both contain this year, so the
	// string resolves to more than one thing. Only reachable via the Plan 3
	// admin UI, which can add overlapping windows the seed does not.
	issueAmbiguousAlias = "ambiguous_alias"
	// The household or person attends more than one weekend and CampMinder holds
	// a single cabin value for the year. Spec 3.6 calls this out as the honest
	// limit of backfill: flag it, do not guess.
	issueAmbiguousSession = "ambiguous_session"
	// A cabin value whose household or person has no active enrollment in a
	// family/adult session that year -- waitlisted, in progress, or never
	// registered. One whose registrations are all cancelled is ignored instead
	// (cancelledParties).
	issueNoSession = "no_session"
	// Spec 4.4's passive warning: a mapped field saw zero values this year.
	issueFieldZeroValues = "field_zero_values"
	// The household or person row the value hangs off does not exist for this
	// year, so there is no CampMinder id to key a placement on. Skipping the
	// value outright would be a silent drop, which spec 6.2 forbids -- and the
	// value is counted before the skip, so even the field_zero_values warning
	// stays quiet. Queue it instead: the fix is upstream, in whichever sync
	// should have produced the missing row.
	issueUnknownParty = "unknown_party"
	// The placement resolved and attributed cleanly but could not be persisted
	// -- a merge that would not materialize, or an assignment the database
	// refused. Stats.Errors and the log already carry this, but neither is
	// durable or queryable, so the value would otherwise vanish once the log
	// rotates.
	issueWriteFailed = "write_failed"
	// OD-52 (owner ruling 2026-12-08): an Adult Reg adult at the same Family
	// Camp weekend as their household's family is on the family's card, so the
	// ingest writes no person placement for them there. When CampMinder's
	// person cabin for them is not the family's cabin at that weekend, or the
	// family has none, this item lets staff sort it out. It has no placing
	// action: staff dismiss it, and the replay refuses it (migration
	// 1500000264). See lodging_cabin_conflict.go.
	issueCabinConflict = "cabin_conflict"
)

// cabinConflictClearedNote is the resolution_note the sync writes when it
// closes a cabin_conflict row because the conflict went away. It is also how
// the sync tells its own close from a staff dismissal: only a row carrying
// this exact note is reopened when the conflict comes back.
const cabinConflictClearedNote = "Closed by the sync: " +
	"CampMinder's cabins for this person and their family no longer disagree."

// cabinConflictLapsedNote replaces a staff dismissal's note once the conflict
// it dismissed has gone away. The row stays resolved, but the dismissal no
// longer stands for a live conflict, so Flush reopens the row if the values
// disagree again -- that is a new conflict staff have not seen.
const cabinConflictLapsedNote = "Dismissed by staff; later closed by the sync when " +
	"CampMinder's cabins for this person and their family no longer disagreed."

// syncClosedCabinConflict reports whether a resolved cabin_conflict row was
// last closed by the sync rather than by a standing staff dismissal.
func syncClosedCabinConflict(note string) bool {
	return note == cabinConflictClearedNote || note == cabinConflictLapsedNote
}

// noSessionSettledNote, nameSettledNote and fieldAnsweredNote are the
// resolution_notes the sync writes when it closes a no_session,
// unresolved_alias or field_zero_values row whose reason has gone
// (kindred#2464, kindred#2762). Like cabinConflictClearedNote, the exact text is how a
// later run tells its own close from a tick by staff.
const (
	noSessionSettledNote = "Closed by the sync: no cabin value is waiting for a weekend here any more. " +
		"The registration was cancelled, the cabin was removed in CampMinder, or it has a weekend now."
	nameSettledNote = "Closed by the sync: nobody waits for this cabin name any more. " +
		"The registration was cancelled, the name was changed in CampMinder, or Kindred knows it now."
	fieldAnsweredNote = "Closed by the sync: the question has answers this year."
)

// closedBySyncBefore reports whether a resolved row was last closed by the sync
// because its problem went away, so the row opens again when the problem is
// back. A tick by staff is a decision and stays.
func closedBySyncBefore(kind, note string) bool {
	switch kind {
	case issueCabinConflict:
		return syncClosedCabinConflict(note)
	case issueNoSession:
		return note == noSessionSettledNote
	case issueUnresolvedAlias:
		return note == nameSettledNote
	case issueFieldZeroValues:
		return note == fieldAnsweredNote
	}
	return false
}

// Issue is one work-queue item. Zero-valued HouseholdCMID / PersonCMID mean "not
// specific to one party" and collapse the item across parties -- an unmapped
// cabin string is one thing to fix, however many households hit it.
type Issue struct {
	Kind          string
	RawValue      string
	SourceField   string
	Year          int
	HouseholdCMID int
	PersonCMID    int
	// SuggestedSession is a camp_sessions PB record id, advisory only. No
	// assignment row is ever written from it.
	SuggestedSession string
	CandidateCMIDs   []int
}

func (i *Issue) dedupKey() string {
	return fmt.Sprintf("%d\x00%s\x00%s\x00%s\x00%d\x00%d",
		i.Year, i.Kind, i.RawValue, i.SourceField, i.HouseholdCMID, i.PersonCMID)
}

type pendingIssue struct {
	issue       Issue
	occurrences int
}

// IssueRecorder accumulates work-queue items in memory and writes them once, so
// a backfill that meets the same unmapped string hundreds of times produces one
// row carrying that count in occurrences, rather than hundreds of rows.
type IssueRecorder struct {
	app     core.App
	year    int
	pending map[string]*pendingIssue
	order   []string // insertion order, so Flush is deterministic

	// answered holds the parties whose weekend question captured history has
	// answered this run, keyed like answerKey; answeredOrder keeps
	// CloseAnswered deterministic. See Answer.
	answered      map[string]*SessionAnswer
	answeredOrder []string

	// uncompared holds the people whose person cabin value this run read but
	// could not compare with their family's (see HoldConflictsFor). Their
	// cabin_conflict rows are neither closed nor marked lapsed this run.
	uncompared map[int]bool
}

// NewIssueRecorder returns a recorder that accumulates work-queue items for one
// year. Call Flush once at the end of the run to write them.
func NewIssueRecorder(app core.App, year int) *IssueRecorder {
	return &IssueRecorder{
		app:      app,
		year:     year,
		pending:  make(map[string]*pendingIssue),
		answered: make(map[string]*SessionAnswer),
	}
}

// HoldConflictsFor records that this run read personCMID's cabin value but
// could not compare it with their family's: the string does not resolve, the
// weekend is undetermined, or a read failed. "Not observed" then says nothing
// about whether the conflict went away, so their rows are left as they are.
func (r *IssueRecorder) HoldConflictsFor(personCMID int) {
	if personCMID == 0 {
		return
	}
	if r.uncompared == nil {
		r.uncompared = make(map[int]bool)
	}
	r.uncompared[personCMID] = true
}

// Record adds one observation. Repeated identical observations increment the
// occurrence count rather than queueing another item.
//
// Issue is passed by value on purpose: callers build one inline per observation
// and the recorder keeps its own copy. Nothing here is hot path.
//
//nolint:gocritic // hugeParam, see above
func (r *IssueRecorder) Record(i Issue) {
	if i.Year == 0 {
		i.Year = r.year
	}
	key := i.dedupKey()
	if p, ok := r.pending[key]; ok {
		p.occurrences++
		// Later observations may carry a suggestion the first did not.
		if p.issue.SuggestedSession == "" {
			p.issue.SuggestedSession = i.SuggestedSession
		}
		// One person whose same cabin string conflicts at two weekends is one
		// item naming both weekends.
		if i.Kind == issueCabinConflict {
			for _, cmID := range i.CandidateCMIDs {
				if !slices.Contains(p.issue.CandidateCMIDs, cmID) {
					p.issue.CandidateCMIDs = append(p.issue.CandidateCMIDs, cmID)
				}
			}
		}
		return
	}
	r.pending[key] = &pendingIssue{issue: i, occurrences: 1}
	r.order = append(r.order, key)
}

// Recorded returns every item accumulated so far, in the order they were first
// recorded.
//
// A whole-year sync has no use for this -- it queues thousands of items and
// cares only about the flushed totals. A replay processes ONE value and has to
// answer "did this click place the value, and if not, is the thing blocking it
// still the thing the row NAMES", which is precisely "what did the pass
// record". ingestValue can record two items for one value (an alias failure and
// an attribution failure), so this returns all of them rather than the first.
//
// The items come back whole rather than as kinds, because the caller compares
// them on the full dedup tuple: the same kind for a different party is a
// different item.
func (r *IssueRecorder) Recorded() []Issue {
	out := make([]Issue, 0, len(r.order))
	for _, key := range r.order {
		out = append(out, r.pending[key].issue)
	}
	return out
}

// Observations returns the total number of Record calls this recorder has
// taken, counting repeats of an item it already held.
//
// The party-less fan-out needs "did THIS party's value come through clean",
// asked once per party, and the ITEM count cannot answer it: two parties
// blocked by the same unmapped string collapse onto one dedup key, so the
// second blocked party would look like a placement. Every Record moves this by
// one, deduplicated or not.
func (r *IssueRecorder) Observations() int {
	total := 0
	for _, p := range r.pending {
		total += p.occurrences
	}
	return total
}

// CountOf returns the total observations recorded for a kind, across items.
func (r *IssueRecorder) CountOf(kind string) int {
	total := 0
	for _, p := range r.pending {
		if p.issue.Kind == kind {
			total += p.occurrences
		}
	}
	return total
}

// Flush upserts every accumulated item. occurrences is SET to what this run
// observed rather than added to, so re-running the sync is idempotent.
// is_resolved is written only on create, or to reopen a row the sync itself
// closed -- once staff tick an item, a later sync must not un-tick it.
func (r *IssueRecorder) Flush(now time.Time) (created, updated int, err error) {
	col, err := r.app.FindCollectionByNameOrId("lodging_ingest_issues")
	if err != nil {
		return 0, 0, fmt.Errorf("finding lodging_ingest_issues: %w", err)
	}
	stamp := now.UTC().Format("2006-01-02 15:04:05.000Z")

	for _, key := range r.order {
		p := r.pending[key]
		existing, findErr := r.findExisting(&p.issue)
		if findErr != nil {
			return created, updated, findErr
		}

		rec := existing
		isNew := rec == nil
		if isNew {
			rec = core.NewRecord(col)
			rec.Set("kind", p.issue.Kind)
			rec.Set("raw_value", p.issue.RawValue)
			rec.Set("source_field", p.issue.SourceField)
			rec.Set("year", p.issue.Year)
			rec.Set("household_cm_id", p.issue.HouseholdCMID)
			rec.Set("person_cm_id", p.issue.PersonCMID)
			rec.Set("first_seen", stamp)
			rec.Set("is_resolved", false)
		}
		// A problem the sync closed because it went away has come back: reopen
		// it. So has a cabin_conflict staff dismissed whose conflict since went
		// away (cabinConflictLapsedNote), or one that now stands at a weekend the
		// dismissal did not name. A standing dismissal is a human's decision,
		// and a later sync must not un-tick it.
		if !isNew && rec.GetBool("is_resolved") &&
			(closedBySyncBefore(p.issue.Kind, rec.GetString("resolution_note")) ||
				(p.issue.Kind == issueCabinConflict && gainsWeekend(rec, p.issue.CandidateCMIDs))) {
			rec.Set("is_resolved", false)
			rec.Set("resolution_note", "")
		}
		rec.Set("occurrences", p.occurrences)
		rec.Set("last_seen", stamp)
		// The advisory fields are only overwritten when this run actually
		// produced them. Record preserves the first non-empty suggestion within a
		// run; blanking a stored one here would undo that across runs, and a
		// re-run whose last_updated stops parsing would silently strip an open
		// queue item of its one-click confirmation.
		if isNew || p.issue.SuggestedSession != "" {
			rec.Set("suggested_session", p.issue.SuggestedSession)
		}
		if isNew || len(p.issue.CandidateCMIDs) > 0 {
			rec.Set("candidate_session_cm_ids", p.issue.CandidateCMIDs)
		}

		if saveErr := r.app.Save(rec); saveErr != nil {
			return created, updated, fmt.Errorf("saving issue %q: %w", p.issue.RawValue, saveErr)
		}
		if isNew {
			created++
		} else {
			updated++
		}
	}
	return created, updated, nil
}

// eqOrEmpty renders a text-column equality clause into filter, registering a
// bound parameter unless the value is empty.
//
// Two traps in one helper, both verified against a live PocketBase:
//
//   - A bound parameter whose value is the EMPTY STRING matches nothing. For a
//     row whose scenario is the empty string, `scenario = {:sc}` with sc="" returns
//     0 rows, while the same comparison written as a bare SQL literal returns it.
//     So empty values have to be literals.
//   - Everything else must stay parameterised. Several real cabin strings carry
//     an apostrophe, and interpolating one into a quoted SQL literal is a syntax
//     error rather than a miss -- the exact bug that left Plan 1's alias verifier
//     unable to pass no matter what was seeded. (The strings themselves are not
//     quoted here: verify-no-hardcoded-lodging.sh forbids unit names in
//     application source, comments included. See lodging_issues_test.go.)
func eqOrEmpty(column, paramName, value string, params dbx.Params) string {
	if value == "" {
		return column + " = ''"
	}
	params[paramName] = value
	return column + " = {:" + paramName + "}"
}

// findExisting looks the item up on the same six columns as
// idx_lodging_issues_dedup.
func (r *IssueRecorder) findExisting(i *Issue) (*core.Record, error) {
	params := dbx.Params{
		"year":   i.Year,
		"hh":     i.HouseholdCMID,
		"person": i.PersonCMID,
	}
	filter := "year = {:year} && household_cm_id = {:hh} && person_cm_id = {:person} && " +
		eqOrEmpty("kind", "kind", i.Kind, params) + " && " +
		eqOrEmpty("raw_value", "raw", i.RawValue, params) + " && " +
		eqOrEmpty("source_field", "field", i.SourceField, params)

	rows, err := r.app.FindRecordsByFilter("lodging_ingest_issues", filter, "", 1, 0, params)
	if err != nil {
		return nil, fmt.Errorf("looking up issue %q: %w", i.RawValue, err)
	}
	if len(rows) == 0 {
		return nil, nil
	}
	return rows[0], nil
}

// SessionAnswer is one party whose "which weekend?" question captured cabin
// history answered this run (kindred#2784): the weekends it placed, and the ones
// it could not.
type SessionAnswer struct {
	Year          int
	SourceField   string
	HouseholdCMID int
	PersonCMID    int
	// Placed are the weekends history gave a cabin.
	Placed []SessionWindow
	// Overwritten started before the earliest write the timeline holds: their
	// value was overwritten before capture began.
	Overwritten []SessionWindow
	// Cleared had no cabin recorded when they started.
	Cleared []SessionWindow
	// Unplaced had a cabin string history determined, but it wrote no placement:
	// the string maps to no unit (its alias row is queued), or the write failed
	// (its own row is queued).
	Unplaced []SessionWindow
	// OnFamilyCard had a cabin string for an Adult Reg adult on their family's
	// card there (OD-52): the family's placement is theirs, so nothing is
	// written, but the weekend is as answered as a placed one.
	OnFamilyCard []SessionWindow
}

func (a *SessionAnswer) key() string {
	return fmt.Sprintf("%d\x00%s\x00%d\x00%d", a.Year, a.SourceField, a.HouseholdCMID, a.PersonCMID)
}

// note is the resolution_note written onto a closed row. It names weekends by
// session name, never the cabin string or the party.
func (a *SessionAnswer) note() string {
	var b strings.Builder
	b.WriteString("Closed by the sync: attributed from captured cabin history ")
	b.WriteString("(each weekend takes the cabin in effect when it started). ")
	if len(a.Placed) > 0 {
		b.WriteString("Placed: " + sessionNames(a.Placed) + ".")
	}
	if len(a.OnFamilyCard) > 0 {
		if len(a.Placed) > 0 {
			b.WriteString(" ")
		}
		b.WriteString("On their family's card: " + sessionNames(a.OnFamilyCard) + ".")
	}
	if len(a.Overwritten) > 0 {
		b.WriteString(" Not placed: " + sessionNames(a.Overwritten) +
			" -- that weekend's cabin was overwritten before capture began.")
	}
	if len(a.Cleared) > 0 {
		b.WriteString(" Not placed: " + sessionNames(a.Cleared) +
			" -- no cabin was recorded when that weekend started.")
	}
	if len(a.Unplaced) > 0 {
		b.WriteString(" Not placed: " + sessionNames(a.Unplaced) +
			" -- its cabin value could not be placed yet; see that value's own queue row.")
	}
	return b.String()
}

func sessionNames(windows []SessionWindow) string {
	names := make([]string, 0, len(windows))
	for _, w := range windows {
		name := w.Name
		if name == "" {
			name = fmt.Sprintf("session %d", w.CMID)
		}
		names = append(names, name)
	}
	return strings.Join(names, ", ")
}

// Answer records that history answered one party's weekend question, so the
// open ambiguous_session rows asking it can be closed once the run commits.
//
// In memory only, like Record. A replay records answers too but never closes
// them -- only Sync calls CloseAnswered -- so the next sync closes what a click
// answered, and a click cannot close a row as a side effect.
//
//nolint:gocritic // hugeParam, same reasoning as Record
func (r *IssueRecorder) Answer(a SessionAnswer) {
	if a.Year == 0 {
		a.Year = r.year
	}
	key := a.key()
	if _, seen := r.answered[key]; !seen {
		r.answeredOrder = append(r.answeredOrder, key)
	}
	r.answered[key] = &a
}

// QueueClosure is one row the sync closes, or -- on a dry run -- would close.
type QueueClosure struct {
	ID            string
	Kind          string
	HouseholdCMID int
	PersonCMID    int
	Note          string
}

// AnsweredRows returns the rows CloseAnswered would close, writing nothing. It
// is the dry-run preview of the queue half of kindred#2784.
//
// A row qualifies only when ALL of these hold: it is an ambiguous_session row
// for the answered party, through the same source field, in the same year; it
// is still open; and nobody confirmed a weekend on it. A staff-resolved or
// staff-confirmed row is never touched -- a confirmation still wins over
// history, and a tick is a human's record that must not be rewritten.
//
// Every open row for the party closes, not only the one whose raw_value is the
// current cabin string. The dedup key includes raw_value, so a party whose
// string changed carries a stale open row per earlier string; each asks the
// same question about the same party, and history has answered it.
func (r *IssueRecorder) AnsweredRows() ([]QueueClosure, error) {
	var out []QueueClosure
	for _, key := range r.answeredOrder {
		a := r.answered[key]
		params := dbx.Params{
			"year": a.Year, "hh": a.HouseholdCMID, "person": a.PersonCMID,
			"kind": issueAmbiguousSession,
		}
		// is_resolved = false and confirmed_session_cm_id = 0 are the "never
		// touch staff's rows" guard, in the query itself so no caller can skip
		// it. Note the spaces around every operator.
		filter := "year = {:year} && household_cm_id = {:hh} && person_cm_id = {:person} && " +
			"kind = {:kind} && is_resolved = false && confirmed_session_cm_id = 0 && " +
			eqOrEmpty("source_field", "field", a.SourceField, params)
		rows, err := r.app.FindRecordsByFilter("lodging_ingest_issues", filter, "id", 0, 0, params)
		if err != nil {
			return nil, fmt.Errorf("finding the rows history answered: %w", err)
		}
		note := a.note()
		for _, row := range rows {
			out = append(out, QueueClosure{
				ID: row.Id, Kind: row.GetString("kind"),
				HouseholdCMID: a.HouseholdCMID, PersonCMID: a.PersonCMID, Note: note,
			})
		}
	}
	return out, nil
}

// CloseAnswered closes every row AnsweredRows names: is_resolved = true, with a
// resolution_note saying it was attributed from captured cabin history.
//
// Flush only upserts what the current run saw, so without this the queue would
// keep listing a party the board already shows placed. Call it AFTER Flush and
// only on a committing run; Sync returns before it on a dry run.
func (r *IssueRecorder) CloseAnswered() (int, error) {
	closures, err := r.AnsweredRows()
	if err != nil {
		return 0, err
	}
	return r.closeRows(closures)
}

// closeRows ticks each row with its note.
func (r *IssueRecorder) closeRows(closures []QueueClosure) (int, error) {
	closed := 0
	for _, c := range closures {
		row, findErr := r.app.FindRecordById("lodging_ingest_issues", c.ID)
		if findErr != nil {
			return closed, fmt.Errorf("reloading issue %s to close it: %w", c.ID, findErr)
		}
		row.Set("is_resolved", true)
		row.Set("resolution_note", c.Note)
		// Marked, so replayOnResolve (lodging/hooks.go) can tell this close
		// from a staff tick. A plain Save fires that model-level hook, and a
		// replay of a row whose raw_value is an older cabin string re-records
		// it and reopens the row just closed. UnsafeWithoutHooks would skip the
		// field interceptors too, so `updated` would stop moving.
		if saveErr := r.app.SaveWithContext(closedBySyncContext(), row); saveErr != nil {
			return closed, fmt.Errorf("closing issue %s: %w", c.ID, saveErr)
		}
		closed++
	}
	return closed, nil
}

// ClearedConflictRows returns the open cabin_conflict rows for this year that
// this run did not observe, writing nothing: the dry-run preview of
// CloseClearedConflicts.
//
// The caller must only ask after a pass that read every person cabin value,
// since "not observed" is then "no longer in conflict": the adult's cabin now
// matches the family's, the family is no longer at that weekend, or the value
// is gone. A person whose value was read but not compared (HoldConflictsFor)
// is skipped. A row staff dismissed is already resolved and never listed.
func (r *IssueRecorder) ClearedConflictRows() ([]QueueClosure, error) {
	rows, err := r.unobservedConflicts(false)
	if err != nil {
		return nil, err
	}
	out := make([]QueueClosure, 0, len(rows))
	for _, row := range rows {
		out = append(out, closureOf(row, cabinConflictClearedNote))
	}
	return out, nil
}

func closureOf(row *core.Record, note string) QueueClosure {
	return QueueClosure{
		ID: row.Id, Kind: row.GetString("kind"),
		HouseholdCMID: row.GetInt("household_cm_id"), PersonCMID: row.GetInt("person_cm_id"),
		Note: note,
	}
}

// unobservedConflicts returns this year's cabin_conflict rows, open or
// resolved as asked, that this run did not observe and did not hold.
func (r *IssueRecorder) unobservedConflicts(resolved bool) ([]*core.Record, error) {
	rows, err := r.unobserved(issueCabinConflict, resolved)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(rows, func(row *core.Record) bool {
		return r.uncompared[row.GetInt("person_cm_id")]
	}), nil
}

// unobserved returns this year's rows of one kind, open or resolved as asked,
// that this run did not record.
func (r *IssueRecorder) unobserved(kind string, resolved bool) ([]*core.Record, error) {
	filter := "year = {:year} && kind = {:kind} && is_resolved = false"
	if resolved {
		filter = "year = {:year} && kind = {:kind} && is_resolved = true"
	}
	rows, err := r.app.FindRecordsByFilter("lodging_ingest_issues", filter, "id", 0, 0,
		dbx.Params{"year": r.year, "kind": kind})
	if err != nil {
		return nil, fmt.Errorf("finding %s rows: %w", kind, err)
	}
	out := rows[:0]
	for _, row := range rows {
		observed := Issue{
			Kind: kind, RawValue: row.GetString("raw_value"),
			SourceField: row.GetString("source_field"), Year: row.GetInt("year"),
			HouseholdCMID: row.GetInt("household_cm_id"), PersonCMID: row.GetInt("person_cm_id"),
		}
		if _, seen := r.pending[observed.dedupKey()]; seen {
			continue
		}
		out = append(out, row)
	}
	return out, nil
}

// CloseClearedConflicts closes every row ClearedConflictRows names, with
// cabinConflictClearedNote, so Flush can reopen it if the conflict returns.
// A staff-dismissed row whose conflict also went away is relabelled
// cabinConflictLapsedNote, still resolved, for the same reason. Saved through
// closedBySyncContext like CloseAnswered, so replayOnResolve does not read the
// close as a staff tick. Call it after Flush, on a committing run.
func (r *IssueRecorder) CloseClearedConflicts() (int, error) {
	closures, err := r.ClearedConflictRows()
	if err != nil {
		return 0, err
	}
	closed, err := r.closeRows(closures)
	if err != nil {
		return closed, err
	}

	dismissed, err := r.unobservedConflicts(true)
	if err != nil {
		return closed, err
	}
	for _, row := range dismissed {
		if syncClosedCabinConflict(row.GetString("resolution_note")) {
			continue
		}
		row.Set("resolution_note", cabinConflictLapsedNote)
		if saveErr := r.app.SaveWithContext(closedBySyncContext(), row); saveErr != nil {
			return closed, fmt.Errorf("marking dismissed issue %s lapsed: %w", row.Id, saveErr)
		}
	}
	return closed, nil
}

// grainsRead says which grain's cabin values this run read, every one of them.
// Only then does "not recorded" mean "gone" rather than "not read". No answers
// at all is not a read: a cabin emptied in CampMinder leaves a blank one.
type grainsRead struct{ households, persons bool }

// SettledRows returns the open rows whose reason has gone, writing nothing
// (kindred#2464): a no_session row this run did not record, if its grain was
// read in full; an unresolved_alias row the same way, by the question it was
// typed in; and a field_zero_values row whose question has values now.
// counts holds this run's values per source field, by CampMinder id.
func (r *IssueRecorder) SettledRows(read grainsRead, counts map[int]int) ([]QueueClosure, error) {
	var out []QueueClosure
	rows, err := r.unobserved(issueNoSession, false)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		complete := read.persons
		if row.GetInt("household_cm_id") > 0 {
			complete = read.households
		}
		if complete {
			out = append(out, closureOf(row, noSessionSettledNote))
		}
	}

	if rows, err = r.unobserved(issueUnresolvedAlias, false); err != nil {
		return nil, err
	}
	for _, row := range rows {
		// The row names no party: its question says whose values it came from.
		field := row.GetString("source_field")
		if (field == fieldNameFamilyCampCabin && read.households) ||
			(field == fieldNameReportableFamilyCampCabin && read.persons) {
			out = append(out, closureOf(row, nameSettledNote))
		}
	}

	if rows, err = r.unobserved(issueFieldZeroValues, false); err != nil {
		return nil, err
	}
	for _, row := range rows {
		// Positive evidence only: a question with no values this year or last
		// records nothing either.
		if f, ok := lodgingSourceFieldByName(row.GetString("source_field")); ok && counts[f.CMID] > 0 {
			out = append(out, closureOf(row, fieldAnsweredNote))
		}
	}
	return out, nil
}

// CloseSettled closes every row SettledRows names. Call it after Flush, on a
// committing run.
func (r *IssueRecorder) CloseSettled(read grainsRead, counts map[int]int) (int, error) {
	closures, err := r.SettledRows(read, counts)
	if err != nil {
		return 0, err
	}
	return r.closeRows(closures)
}

// gainsWeekend reports whether candidates names a weekend the row's stored
// candidate_session_cm_ids does not.
func gainsWeekend(row *core.Record, candidates []int) bool {
	var stored []int
	if err := row.UnmarshalJSONField("candidate_session_cm_ids", &stored); err != nil {
		return false
	}
	for _, cmID := range candidates {
		if !slices.Contains(stored, cmID) {
			return true
		}
	}
	return false
}

type closedBySyncKey struct{}

func closedBySyncContext() context.Context {
	return context.WithValue(context.Background(), closedBySyncKey{}, true)
}

// ClosedBySync reports whether a lodging_ingest_issues save came from the sync
// closing the row (closeRows) rather than from a person ticking it.
func ClosedBySync(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	v, _ := ctx.Value(closedBySyncKey{}).(bool)
	return v
}
