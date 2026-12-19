package audit

import (
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/hook"
)

// ---------------------------------------------------------------------------
// Batch sub-requests do not choose the recorded address
// ---------------------------------------------------------------------------

// clientAddressHeaders are always dropped from a batch sub-request, on top of whatever the settings trust, so a
// later change to the trusted list cannot reopen the gap.
var clientAddressHeaders = []string{"X-Real-IP", "X-Forwarded-For"}

// bindBatchAddressGuard strips client-address headers from every /api/batch sub-request before it runs.
//
// PocketBase builds each sub-request from a clone of the outer request's headers and then applies the
// sub-request's own `headers` map from the JSON body (apis/batch.go processInternalRequest). RealIP() reads the
// trusted proxy header, so without this a caller could name any address and every audit row written inside the
// batch would record it. With the sub-request's copy gone, the cloned outer header -- the one the proxy set --
// is what RealIP() reads, as it is for a direct request.
func bindBatchAddressGuard(app core.App) {
	app.OnBatchRequest().Bind(&hook.Handler[*core.BatchRequestEvent]{
		Id:       "kindredAuditBatchAddress",
		Priority: guardPriority,
		Func: func(e *core.BatchRequestEvent) error {
			dropped := slices.Concat(e.App.Settings().TrustedProxy.Headers, clientAddressHeaders)
			for _, r := range e.Batch {
				for name := range r.Headers {
					if isOneOf(name, dropped) {
						delete(r.Headers, name)
					}
				}
			}
			return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
		},
	})
}

func isOneOf(name string, names []string) bool {
	for _, n := range names {
		if strings.EqualFold(strings.TrimSpace(name), n) {
			return true
		}
	}
	return false
}

// ---------------------------------------------------------------------------
// Collection truncate (no request event of its own)
// ---------------------------------------------------------------------------

// truncatePattern is the mux pattern PocketBase registers for the truncate route (apis/collection.go). Matching
// the pattern the router already matched, rather than the URL, means no spelling of the path can reach the
// handler without passing here.
var truncatePattern = http.MethodDelete + " /api/collections/{collection}/truncate"

// truncateAuditMiddleware records a superuser emptying a collection. PocketBase's truncate route fires no record
// or collection request hook (it deletes record by record through the model layer), so without this it leaves no
// entry. It runs after auth and view-as, as sync's auditSyncRunMiddleware does.
func truncateAuditMiddleware() *hook.Handler[*core.RequestEvent] {
	return &hook.Handler[*core.RequestEvent]{
		Id:       "kindredAuditTruncate",
		Priority: apis.DefaultLoadAuthTokenMiddlewarePriority + 2,
		Func:     auditTruncate,
	}
}

// auditTruncate writes the row first and then runs the truncate, in one transaction: a truncate that fails rolls
// the row back, and a row that cannot be written refuses the truncate. Truncating the audit log itself therefore
// always fails -- the append-only guard refuses deleting the row just written.
func auditTruncate(e *core.RequestEvent) error {
	if e.Request.Pattern != truncatePattern {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	cfg, registered := configFor(e.App)
	if !registered {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	actor, ok := resolveActor(e, cfg)
	if !ok || actor.Kind != ActorSuperuser {
		return e.Next() //nolint:wrapcheck // the route's own superuser check refuses everyone else
	}
	collection, err := e.App.FindCachedCollectionByNameOrId(e.Request.PathValue("collection"))
	if err != nil || collection.IsView() {
		return e.Next() //nolint:wrapcheck // the handler answers 404 or 400 and removes nothing
	}
	return inTransaction(e, func(txApp core.App) error {
		count, err := txApp.CountRecords(collection)
		if err != nil {
			return auditWriteFailed(err)
		}
		row := Row{
			Type: TypePBAdmin, Action: ActionDelete, Collection: collection.Name,
			TargetLabel: fmt.Sprintf("every record (%d)", count), IP: e.RealIP(),
			Detail: map[string]any{"operation": "truncate", "records": count},
		}
		actor.apply(&row)
		if err := writeFailClosed(txApp, &row); err != nil {
			return err
		}
		return e.Next() //nolint:wrapcheck // the handler's own error, which rolls the row back
	})
}
