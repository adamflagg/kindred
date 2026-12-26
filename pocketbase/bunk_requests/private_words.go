package bunkrequests

import (
	"slices"

	"github.com/pocketbase/pocketbase/core"
)

// The fields holding what a family or staff member wrote are `hidden` on bunk_requests
// (migration 1500000291): PocketBase keeps them out of every reply, filter and sort for anyone
// but a superuser. Two hooks give them back to staff who may read them.

const permBunkingManage = "bunking.manage"

func mayReadWords(auth *core.Record) bool {
	return auth != nil && (auth.GetBool("is_admin") ||
		slices.Contains(auth.GetStringSlice("cached_permissions"), permBunkingManage))
}

func hiddenFields(r *core.Record) []string {
	var names []string
	for _, f := range r.Collection().Fields {
		if f.GetHidden() {
			names = append(names, f.GetName())
		}
	}
	return names
}

// sendWords puts the hidden fields in a reply to someone who may read them.
func sendWords(e *core.RecordEnrichEvent) error {
	if e.RequestInfo != nil && mayReadWords(e.RequestInfo.Auth) {
		e.Record.Unhide(hiddenFields(e.Record)...)
	}
	return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
}

// keepWrittenWords puts back the hidden fields staff sent, which PocketBase drops from the body of
// anyone but a superuser: a request made by hand has its note, an undo restores the metadata.
func keepWrittenWords(e *core.RecordRequestEvent) error {
	if !mayReadWords(e.Auth) {
		return nil
	}
	sent := map[string]any{} // the body itself: RequestInfo's copy has lost the hidden fields by now
	if err := e.BindBody(&sent); err != nil {
		return e.BadRequestError("Failed to read the submitted data.", err) //nolint:wrapcheck // as PocketBase's own
	}
	for _, name := range hiddenFields(e.Record) {
		if value, ok := sent[name]; ok {
			e.Record.Set(name, value)
		}
	}
	return nil
}
