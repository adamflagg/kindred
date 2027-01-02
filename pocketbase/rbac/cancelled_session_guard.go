package rbac

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/sync"
)

// registerCancelledSessionGuard keeps the plans of a session staff marked cancelled as they are. FastAPI refuses such
// a session, but a board left open also writes straight to PocketBase, and what it deletes there would not come back
// when the mark is taken off. So a scenario can't be created, changed or deleted, and a friend group can't lose
// anybody. A group's color, a new group and a camper request's answer still save: staff can set those back.
//
// REQUEST hooks only, and never for a superuser: FastAPI (which signs in as one), the sync jobs and migrations go on
// writing. Cabin placements need nothing here: every screen sends those to FastAPI.
func registerCancelledSessionGuard(app core.App) {
	scenarios := refuseIfCancelled("its scenarios can't be changed", ownSession)
	app.OnRecordCreateRequest("saved_scenarios").BindFunc(scenarios)
	app.OnRecordUpdateRequest("saved_scenarios").BindFunc(scenarios)
	app.OnRecordDeleteRequest("saved_scenarios").BindFunc(scenarios)

	// A group that only gets another color or name still saves.
	groups := refuseIfCancelled("its friend groups can't be deleted or moved", ownSession)
	app.OnRecordDeleteRequest("locked_groups").BindFunc(groups)
	app.OnRecordUpdateRequest("locked_groups").BindFunc(func(e *core.RecordRequestEvent) error {
		was := e.Record.Original()
		if e.Record.GetString("session") == was.GetString("session") &&
			e.Record.GetString("scenario") == was.GetString("scenario") {
			return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
		}
		return groups(e)
	})

	members := refuseIfCancelled("nobody can be taken out of its friend groups", groupsSession)
	app.OnRecordDeleteRequest("locked_group_members").BindFunc(members)
	app.OnRecordUpdateRequest("locked_group_members").BindFunc(members)
}

// refuseIfCancelled refuses a person's write when the session sessionOf names is cancelled, before the write or after
// it: "This session was cancelled, so <what>.", or "This weekend", as that weekend's own board says it. An all-gender
// session carries its main session's mark, so its own row answers.
func refuseIfCancelled(
	what string, sessionOf func(core.App, *core.Record) (string, error),
) func(*core.RecordRequestEvent) error {
	return func(e *core.RecordRequestEvent) error {
		if e.HasSuperuserAuth() {
			return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
		}
		var ids []string
		for _, r := range []*core.Record{e.Record.Original(), e.Record} {
			id, err := sessionOf(e.App, r)
			if err != nil {
				return err
			}
			if id != "" && !slices.Contains(ids, id) {
				ids = append(ids, id)
			}
		}
		for _, id := range ids {
			session, err := findIfStored(e.App, "camp_sessions", id)
			if err != nil {
				return err
			}
			if sync.SessionIsCancelled(session) {
				message := fmt.Sprintf("This %s was cancelled, so %s.", calledByStaff(session), what)
				return apis.NewBadRequestError(message, nil)
			}
		}
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
}

// calledByStaff is the word for a session: _WEEKEND_TYPES in api/utils/cancelled.py.
func calledByStaff(session *core.Record) string {
	switch session.GetString("session_type") {
	case "family", "adult", "family_adult":
		return "weekend"
	}
	return "session"
}

func ownSession(_ core.App, r *core.Record) (string, error) { return r.GetString("session"), nil }

func groupsSession(app core.App, member *core.Record) (string, error) {
	group, err := findIfStored(app, "locked_groups", member.GetString("group"))
	if err != nil || group == nil {
		return "", err
	}
	return group.GetString("session"), nil
}

// findIfStored is nil for a record that does not exist: PocketBase's own checks answer that.
func findIfStored(app core.App, collection, id string) (*core.Record, error) {
	record, err := app.FindRecordById(collection, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading %s %s: %w", collection, id, err)
	}
	return record, nil
}
