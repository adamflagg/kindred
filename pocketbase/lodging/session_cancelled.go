package lodging

import (
	"fmt"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	collectionSessionStatus = "lodging_session_status"
	statusCancelled         = "cancelled"
)

// markSession runs after a write of lodging_session_status, in its transaction, and sets camp_sessions.cancelled_at
// (migration 1500000306) to what the row says now. Weekend > Setup's Cancel and Reinstate write only the row, and
// the people who may cancel there need not hold registration.manage, so the screen cannot set both. It goes with the
// table, once nothing reads that.
func markSession(e *core.RecordEvent) error {
	if err := e.Next(); err != nil {
		return err //nolint:wrapcheck // standard PocketBase hook pattern
	}
	at := ""
	if e.Type != core.ModelEventTypeDelete && e.Record.GetString("status") == statusCancelled {
		at = e.Record.GetString("updated")
	}
	return setSessionCancelled(e.App, e.Record.GetInt("session_cm_id"), e.Record.GetInt("year"), at)
}

// setSessionCancelled writes the mark ("" takes it off) on a session and on its all-gender session and Adult
// Registration, which take its answer. Asked about one of those two alone, it changes nothing: theirs is their main
// session's, unless that one is not stored.
func setSessionCancelled(app core.App, cmID, year int, at string) error {
	_, err := app.NonconcurrentDB().NewQuery(`
		UPDATE camp_sessions SET cancelled_at = {:at}
		WHERE year = {:year} AND CASE
			WHEN session_type IN ('ag', 'family_adult') AND EXISTS (
				SELECT 1 FROM camp_sessions AS main WHERE main.cm_id = camp_sessions.parent_id AND main.year = camp_sessions.year
			) THEN parent_id = {:cm}
			ELSE cm_id = {:cm}
		END`).Bind(dbx.Params{"at": at, "cm": cmID, "year": year}).Execute()
	if err != nil {
		return fmt.Errorf("marking session %d of %d: %w", cmID, year, err)
	}
	return nil
}
