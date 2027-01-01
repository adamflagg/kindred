package seasonfacts

import (
	"fmt"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/audit"
)

const (
	cancelledField = "cancelled_at" // '' while the session runs (migration 1500000306)

	// The lodging board's own list of cancelled weekends. It is kept in step until nothing reads it any more.
	statusCollection = "lodging_session_status"
	statusField      = "status"
	statusCancelled  = "cancelled"
)

type sessionMark struct {
	CMID      int  `json:"cm_id"`
	Cancelled bool `json:"cancelled"`
}

type marksRequest struct {
	editor
	Sessions []sessionMark `json:"sessions"`
}

// handleCancelled marks sessions as cancelled by camp, or takes the mark off.
func handleCancelled(e *core.RequestEvent) error {
	var req marksRequest
	if err := e.BindBody(&req); err != nil {
		return apis.NewBadRequestError("The cancelled sessions could not be read.", err)
	}
	return save(e, func(txApp core.App) error {
		if err := req.check(); err != nil {
			return err
		}
		seen := map[int]bool{}
		for _, mark := range req.Sessions {
			if seen[mark.CMID] {
				return fmt.Errorf("%w: session %d is in this save twice", errBadSave, mark.CMID)
			}
			seen[mark.CMID] = true
			if err := saveMark(txApp, e, req.editor, mark); err != nil {
				return err
			}
		}
		return nil
	})
}

// saveMark writes one session's mark, the same on its all-gender session and Adult Registration, and for a weekend on
// the lodging board's list; then one audit row. The records themselves are saved, so `updated` moves: Camperships asks
// by it what changed since a price was worked out.
func saveMark(txApp core.App, e *core.RequestEvent, who editor, mark sessionMark) error {
	session, err := findSession(txApp, who.Year, mark.CMID)
	if err != nil {
		return err
	}
	if refused := refuseCompanion(txApp, session); refused != nil {
		return refused
	}
	// Read before anything is written: the lodging hook marks these in the database, and then none would be saved here.
	companions, err := txApp.FindRecordsByFilter(sessionsCollection,
		"year = {:year} && parent_id = {:cm} && (session_type = 'ag' || session_type = 'family_adult')", "", 0, 0,
		dbx.Params{yearKey: who.Year, "cm": mark.CMID})
	if err != nil {
		return fmt.Errorf("reading the sessions that go with %d: %w", mark.CMID, err)
	}
	before := session.GetString(cancelledField)
	at := ""
	if mark.Cancelled {
		// A session marked before keeps its day.
		if at = before; at == "" {
			at = types.NowDateTime().String()
		}
	}
	// The weekend's row goes first: the lodging hook dates the session by it, and this does the same.
	if at, err = saveWeekendStatus(txApp, session, at); err != nil {
		return err
	}
	for _, one := range append(companions, session) {
		if one.GetString(cancelledField) == at {
			continue
		}
		one.Set(cancelledField, at)
		if err := txApp.Save(one); err != nil {
			return fmt.Errorf("marking session %d: %w", one.GetInt("cm_id"), err)
		}
	}
	if (before == "") == (at == "") {
		return nil
	}
	return audit.WriteOnBehalf(txApp, e, who.By, &audit.Change{ //nolint:wrapcheck // already names the audit log
		Action: audit.ActionUpdate, Collection: sessionsCollection, RecordID: session.Id, Label: session.GetString("name"),
		Before: blankText(map[string]any{cancelledField: before}), After: blankText(map[string]any{cancelledField: at}),
		Detail: who.detail(),
	})
}

// refuseCompanion refuses an all-gender session or an Adult Registration: its mark is its main session's. One whose
// main session is not stored stands by itself.
func refuseCompanion(txApp core.App, session *core.Record) error {
	kind, parent := session.GetString("session_type"), session.GetInt("parent_id")
	if parent == 0 || (kind != "ag" && kind != "family_adult") {
		return nil
	}
	n, err := txApp.CountRecords(sessionsCollection, dbx.HashExp{"cm_id": parent, yearKey: session.GetInt(yearKey)})
	if err != nil {
		return fmt.Errorf("reading the main session of %d: %w", session.GetInt("cm_id"), err)
	}
	if n > 0 {
		return fmt.Errorf("%w: session %d goes with session %d", errBadSave, session.GetInt("cm_id"), parent)
	}
	return nil
}

// saveWeekendStatus puts a weekend on the lodging board's list of cancelled ones, or takes it off: no row means it
// runs. It answers the date the mark carries: the row's own, when this wrote one.
func saveWeekendStatus(txApp core.App, session *core.Record, at string) (string, error) {
	if kind := session.GetString("session_type"); kind != "family" && kind != "adult" {
		return at, nil
	}
	cmID, year := session.GetInt("cm_id"), session.GetInt(yearKey)
	rows, err := txApp.FindRecordsByFilter(statusCollection, "session_cm_id = {:cm} && year = {:year}", "", 1, 0,
		dbx.Params{"cm": cmID, yearKey: year})
	if err != nil {
		return "", fmt.Errorf("reading the status of weekend %d: %w", cmID, err)
	}
	listed := len(rows) == 1 && rows[0].GetString(statusField) == statusCancelled
	switch {
	case listed == (at != ""):
		return at, nil
	case listed:
		if err := txApp.Delete(rows[0]); err != nil {
			return "", fmt.Errorf("taking weekend %d off the cancelled ones: %w", cmID, err)
		}
		return at, nil
	}
	if len(rows) == 0 {
		col, err := txApp.FindCollectionByNameOrId(statusCollection)
		if err != nil {
			return "", fmt.Errorf("finding %s: %w", statusCollection, err)
		}
		rows = append(rows, core.NewRecord(col))
		rows[0].Load(map[string]any{"session_cm_id": cmID, yearKey: year})
	}
	rows[0].Set(statusField, statusCancelled)
	if err := txApp.Save(rows[0]); err != nil {
		return "", fmt.Errorf("putting weekend %d on the cancelled ones: %w", cmID, err)
	}
	return rows[0].GetString("updated"), nil
}
