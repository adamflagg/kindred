package rbac

import (
	"github.com/pocketbase/pocketbase/core"
)

// registerRealtimeSubscribeGuard limits what a realtime client may subscribe to.
//
// PocketBase lets an anonymous client open the stream (sign-in needs that) and
// attach up to a thousand topics. Each topic on a collection whose list or view
// rule is a non-empty expression costs one rule-check query on every record
// save, for as long as the connection is open, and the anonymous client is
// never sent the events. The app uses no record subscriptions, so only the
// sign-in topic ("@oauth2", exactly what the pinned JS SDK sends) and the empty
// list (unsubscribe) are allowed, except for a superuser, whose dashboard may
// subscribe to anything.
func registerRealtimeSubscribeGuard(app core.App) {
	app.OnRealtimeSubscribeRequest().BindFunc(func(e *core.RealtimeSubscribeRequestEvent) error {
		if !e.HasSuperuserAuth() {
			for _, topic := range e.Subscriptions {
				if topic != oauth2Topic {
					return e.ForbiddenError("Realtime subscriptions aren't available.", nil)
				}
			}
		}
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})
}
