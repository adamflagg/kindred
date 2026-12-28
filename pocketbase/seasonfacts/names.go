package seasonfacts

import (
	"fmt"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/audit"
)

const (
	shortField    = "short_name"
	tinyField     = "tiny_name"
	givenForField = "names_given_for"
)

type sessionNames struct {
	CMID  int    `json:"cm_id"`
	Short string `json:"short_name"` // "" is blank
	Tiny  string `json:"tiny_name"`
}

type namesRequest struct {
	editor
	Names []sessionNames `json:"names"`
}

// handleNames saves what a season's sessions are called. FastAPI has checked the lengths and that no two are the same.
func handleNames(e *core.RequestEvent) error {
	var req namesRequest
	if err := e.BindBody(&req); err != nil {
		return apis.NewBadRequestError("The names could not be read.", err)
	}
	return save(e, func(txApp core.App) error {
		if err := req.check(); err != nil {
			return err
		}
		for i := range req.Names {
			if err := saveNames(txApp, e, req.editor, &req.Names[i]); err != nil {
				return err
			}
		}
		return nil
	})
}

// saveNames writes one session's two names and the CampMinder name they are for, and one audit row. Names kept as they
// are after CampMinder renamed the session are a change too: the row then says for which name.
func saveNames(txApp core.App, e *core.RequestEvent, who editor, n *sessionNames) error {
	session, err := findSession(txApp, who.Year, n.CMID)
	if err != nil {
		return err
	}
	name := session.GetString("name")
	before := map[string]any{shortField: session.GetString(shortField), tinyField: session.GetString(tinyField)}
	after := map[string]any{shortField: n.Short, tinyField: n.Tiny}
	givenFor := session.GetString(givenForField)
	if before[shortField] == n.Short && before[tinyField] == n.Tiny {
		if givenFor == name || (n.Short == "" && n.Tiny == "") {
			return nil
		}
		before, after = map[string]any{givenForField: givenFor}, map[string]any{givenForField: name}
	}
	session.Set(shortField, n.Short)
	session.Set(tinyField, n.Tiny)
	session.Set(givenForField, name)
	if err := txApp.Save(session); err != nil {
		return fmt.Errorf("saving session %d's names: %w", n.CMID, err)
	}
	return audit.WriteOnBehalf(txApp, e, who.By, &audit.Change{ //nolint:wrapcheck // already names the audit log
		Action: audit.ActionSessionNames, Collection: sessionsCollection, RecordID: session.Id,
		Label: name, Before: blankText(before), After: blankText(after), Detail: who.detail(),
	})
}

// blankText puts null for an empty text, as the log writes a blank fee.
func blankText(fields map[string]any) map[string]any {
	for field, value := range fields {
		if value == "" {
			fields[field] = nil
		}
	}
	return fields
}
