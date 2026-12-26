// Package geonames undoes a merge, mapping or rename staff saved on Geographic Data, together with the audit row that
// says who undid it.
//
// Only Kindred's service account may call the route. FastAPI (api/routers/geo.py) checks the person's metrics.geo,
// then names the person here.
package geonames

import (
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/camp/kindred/pocketbase/audit"
)

// UndoPath is the route, a POST. api/services/geo_service.py calls it.
const UndoPath = "/api/custom/geo/undo-saved-name"

const (
	overridesCollection = "geo_overrides"
	canonicalField      = "canonical_name"
	becomesKey          = "becomes"
)

// RegisterRoute mounts it.
func RegisterRoute(e *core.ServeEvent) {
	e.Router.POST(UndoPath, audit.RequireService(handleUndo))
}

type undoRequest struct {
	ID      string `json:"id"`
	Becomes string `json:"becomes"` // the name the person saw this choice give
	By      string `json:"by"`      // the person's email
}

// savedName is a geo_overrides row read as "name is now called becomes".
type savedName struct{ kind, name, becomes string }

// savedNameOf reads record, or says it changed no name: an approval, a rejection and a spot on the map share the
// table. api/services/geo_saved_names.py lists rows by the same rule; change both together.
func savedNameOf(record *core.Record) (saved savedName, changed bool) {
	raw, canonical := record.GetString("raw_value"), record.GetString(canonicalField)
	switch record.GetString("override_type") {
	case "merge":
		saved = savedName{"merge", canonical, record.GetString("merged_into")}
	case "alias":
		saved = savedName{"mapping", raw, canonical}
	case "canonical":
		saved = savedName{"rename", raw, canonical}
	}
	return saved, saved.name != "" && saved.becomes != "" && saved.name != saved.becomes
}

func handleUndo(e *core.RequestEvent) error {
	var req undoRequest
	if err := e.BindBody(&req); err != nil {
		return apis.NewBadRequestError("The undo could not be read.", err)
	}
	if req.By == "" {
		return apis.NewBadRequestError("by is required", nil)
	}
	err := e.App.RunInTransaction(func(txApp core.App) error { return undoSavedName(txApp, e, &req) })
	var refused *router.ApiError
	switch {
	case errors.As(err, &refused):
		return refused
	case err != nil:
		slog.Error("saved name not undone", "id", req.ID, "error", err)
		return apis.NewInternalServerError("The change was not undone.", err)
	}
	return e.NoContent(http.StatusNoContent) //nolint:wrapcheck // the response itself
}

// undoSavedName deletes the row and logs it, in the caller's transaction. No camper moves here: the Normalize Geo sync
// works every name out again from what families wrote.
func undoSavedName(txApp core.App, e *core.RequestEvent, req *undoRequest) error {
	record, err := txApp.FindRecordById(overridesCollection, req.ID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("reading the saved name: %w", err)
	}
	if err != nil {
		return apis.NewNotFoundError("This was already undone.", nil)
	}
	saved, changed := savedNameOf(record)
	if !changed {
		return apis.NewNotFoundError("This changed no name.", nil)
	}
	if saved.becomes != req.Becomes { // mapping a name again rewrites its row
		return apis.NewApiError(http.StatusConflict, "This name was changed again since.", nil)
	}
	if err := txApp.Delete(record); err != nil {
		return fmt.Errorf("deleting the saved name: %w", err)
	}
	before := held(record, saved.becomes)
	after := make(map[string]any, len(before))
	for key := range before {
		after[key] = nil
	}
	return audit.WriteOnBehalf(txApp, e, req.By, &audit.Change{ //nolint:wrapcheck // already names the audit log
		Action: audit.ActionGeoUndo, Collection: overridesCollection, RecordID: record.Id, Label: saved.name,
		Before: before, After: after,
		Detail: map[string]any{
			"kind": saved.kind, "category": record.GetString("category"), "year": record.GetInt("year"),
		},
	})
}

// held is all the row said. The row is gone afterwards, so the log is where to read what it was.
func held(record *core.Record, becomes string) map[string]any {
	out := map[string]any{becomesKey: becomes}
	for _, field := range []string{"city", "state", "address_country", "notes"} {
		if value := record.GetString(field); value != "" {
			out[field] = value
		}
	}
	// PocketBase has no blank number: 0, 0 is a row saved without a spot.
	if lat, lng := record.GetFloat("lat"), record.GetFloat("lng"); lat != 0 || lng != 0 {
		out["lat"], out["lng"] = lat, lng
	}
	return out
}
