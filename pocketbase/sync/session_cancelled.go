package sync

import "github.com/pocketbase/pocketbase/core"

// Is a session cancelled? Staff mark it in camp_sessions.cancelled_at (migration 1500000306); empty means it runs.
// CampMinder has no such field, so the sync never writes it (TestTheSyncNeverWritesTheCancelledMark). An all-gender
// session and an Adult Registration carry the date of the session they belong to, so no reader has to look that up; one
// CampMinder adds later takes it from a hook (lodging/session_cancelled.go).
//
// A cancelled session and its people are left out everywhere but Manage > Registration. What keeps reading it is on a
// list with the reason: main_cancelled_session_readers_test.go. The same answer in Python is api/utils/cancelled.py,
// and in the screens frontend/src/utils/cancelled.ts.

// CancelledAtField is the mark on camp_sessions.
const CancelledAtField = "cancelled_at"

// RunningFilter keeps the sessions that are not cancelled, in a PocketBase filter on camp_sessions.
const RunningFilter = CancelledAtField + " = ''"

// RunningSessionsFilter is a camp_sessions filter narrowed to the sessions that are not cancelled.
func RunningSessionsFilter(filter string) string { return narrowed(filter, RunningFilter) }

// RunningSignUpsFilter is the filter of a table with a session relation (attendees, bunk_assignments, ...) narrowed to
// the rows of sessions that are not cancelled.
func RunningSignUpsFilter(filter string) string { return narrowed(filter, "session."+RunningFilter) }

func narrowed(filter, clause string) string {
	if filter == "" {
		return clause
	}
	return "(" + filter + ") && " + clause
}

// SessionIsCancelled reports whether staff marked the session cancelled.
func SessionIsCancelled(session *core.Record) bool {
	return session != nil && !session.GetDateTime(CancelledAtField).IsZero()
}
