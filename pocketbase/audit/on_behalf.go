package audit

import (
	"errors"
	"fmt"
	"strings"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

// ErrNoPerson is returned by WriteOnBehalf when the caller named nobody.
var ErrNoPerson = errors.New("admin audit log: a change made for a person must name them")

// RequireService lets only Kindred's service account reach a route FastAPI calls for a person, after checking that
// person's permission and the change itself. Everybody else is refused, admins and other superusers included: they
// could skip those checks, or name someone else. With no service account configured any superuser passes, because
// nothing can then tell FastAPI's account from another.
func RequireService(handler func(*core.RequestEvent) error) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if e.Auth == nil {
			return apis.NewUnauthorizedError("Authentication required", nil)
		}
		cfg, registered := configFor(e.App)
		if !registered {
			return apis.NewInternalServerError("", ErrNotRegistered)
		}
		if !e.Auth.IsSuperuser() || (cfg.ServiceEmail != "" && !cfg.isService(e.Auth)) {
			return apis.NewForbiddenError("Only Kindred's API may call this", nil)
		}
		return handler(e)
	}
}

// Change is a Settings change Kindred's service made for a person. Before and After hold the same keys.
type Change struct {
	Action     string
	Collection string
	RecordID   string
	Label      string
	Before     map[string]any
	After      map[string]any
	Detail     map[string]any
}

// WriteOnBehalf records a Settings change against the person who asked FastAPI for it, by the email FastAPI signed
// them in with (under view-as, the real admin's). Call it only behind RequireService, with the transaction that made
// the change, and return its error so the change rolls back. A change with no difference writes nothing.
func WriteOnBehalf(txApp core.App, e *core.RequestEvent, email string, c *Change) error {
	if _, registered := configFor(txApp); !registered {
		return ErrNotRegistered
	}
	email = strings.TrimSpace(email)
	if email == "" {
		return ErrNoPerson
	}
	row := Row{
		Type: TypeSettings, Action: c.Action, Collection: c.Collection, RecordID: c.RecordID, TargetLabel: c.Label,
		Detail: c.Detail, IP: e.RealIP(),
	}
	row.Before, row.After, row.Fields = changes(c.Collection, plainMap(c.Before), plainMap(c.After))
	if len(row.Fields) == 0 {
		return nil
	}
	// FastAPI's dev bypass user has no users record: the email is all there is.
	actor := Actor{Kind: ActorUser, Email: email}
	if user, err := txApp.FindAuthRecordByEmail(usersCollection, email); err == nil {
		actor = actorFromRecord(user)
	}
	actor.apply(&row)
	if err := write(txApp, &row); err != nil {
		return fmt.Errorf("for a person: %w", err)
	}
	return nil
}

func plainMap(m map[string]any) map[string]any {
	out := make(map[string]any, len(m))
	for k, v := range m {
		out[k] = plain(v)
	}
	return out
}
