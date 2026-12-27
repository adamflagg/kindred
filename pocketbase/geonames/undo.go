// Package geonames saves and undoes what staff choose about a name on Geographic Data: a merge, a mapping, a rename, an
// approval or a rejection. Each goes together with the audit row that says who did it.
//
// Only Kindred's service account may call the routes. FastAPI (api/routers/geo.py) checks the person's metrics.geo,
// then names the person here.
package geonames

import (
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"

	"github.com/pocketbase/dbx"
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
	mergedField         = "merged_into"
	categoryField       = "category"
	yearField           = "year"
	typeMerge           = "merge"
	becomesKey          = "becomes"
)

// RegisterRoutes mounts both.
func RegisterRoutes(e *core.ServeEvent) {
	e.Router.POST(SavePath, audit.RequireService(handleSave))
	e.Router.POST(UndoPath, audit.RequireService(handleUndo))
}

type undoRequest struct {
	ID      string `json:"id"`
	Becomes string `json:"becomes"` // the name the person saw this choice give
	By      string `json:"by"`      // the person's email
}

// The kinds that keep the name they are about.
const (
	kindApproval  = "approval"
	kindRejection = "rejection"
)

// savedName is a geo_overrides row read as "name is now called becomes". An approval and a rejection keep the name.
type savedName struct{ kind, name, becomes string }

// savedNameOf reads record, or says it chooses nothing about a name: a spot on the map shares the table.
// api/services/geo_saved_names.py lists rows by the same rule; change both together.
func savedNameOf(record *core.Record) (saved savedName, ok bool) {
	raw, canonical := record.GetString("raw_value"), record.GetString(canonicalField)
	switch record.GetString("override_type") {
	case typeMerge:
		saved = savedName{typeMerge, canonical, record.GetString(mergedField)}
	case "alias":
		saved = savedName{"mapping", raw, canonical}
	case "rejected":
		return savedName{kindRejection, canonical, canonical}, canonical != ""
	case "canonical":
		if raw == canonical || (raw == "" && !isSpot(record)) {
			return savedName{kindApproval, canonical, canonical}, canonical != ""
		}
		saved = savedName{"rename", raw, canonical}
	}
	return saved, saved.name != "" && saved.becomes != "" && saved.name != saved.becomes
}

// isSpot reports a row that only says where a place is: typed by staff, or looked up by Auto-fill.
func isSpot(record *core.Record) bool {
	return record.GetString("raw_value") == "" &&
		(record.GetFloat("lat") != 0 || record.GetFloat("lng") != 0 || record.GetString("nominatim_status") != "")
}

func (s savedName) detail(record *core.Record) map[string]any {
	return map[string]any{
		"kind": s.kind, categoryField: record.GetString(categoryField), yearField: record.GetInt(yearField),
	}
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
	saved, ok := savedNameOf(record)
	if !ok {
		return apis.NewNotFoundError("This chose nothing about a name.", nil)
	}
	if saved.becomes != req.Becomes { // mapping a name again rewrites its row
		return apis.NewApiError(http.StatusConflict, "This name was changed again since.", nil)
	}
	if err := txApp.Delete(record); err != nil {
		return fmt.Errorf("deleting the saved name: %w", err)
	}
	before := held(record, saved.becomes)
	if saved.kind == kindApproval {
		if err := dropSpots(txApp, record, before); err != nil {
			return err
		}
	}
	after := make(map[string]any, len(before))
	for key := range before {
		after[key] = nil
	}
	return audit.WriteOnBehalf(txApp, e, req.By, &audit.Change{ //nolint:wrapcheck // already names the audit log
		Action: audit.ActionGeoUndo, Collection: overridesCollection, RecordID: record.Id, Label: saved.name,
		Before: before, After: after, Detail: saved.detail(record),
	})
}

// dropSpots takes away the spots saved for a name nobody approves any more, and notes the last one in before. A place
// with a spot counts as known, so leaving them would leave the name approved. They stay while another approval, or a
// rename to it, still makes the name one.
func dropSpots(txApp core.App, approval *core.Record, before map[string]any) error {
	rows, err := txApp.FindRecordsByFilter(overridesCollection,
		"category = {:category} && override_type = 'canonical' && canonical_name = {:name}", "year", 0, 0,
		dbx.Params{categoryField: approval.GetString(categoryField), "name": approval.GetString(canonicalField)})
	if err != nil {
		return fmt.Errorf("reading the spots of an undone name: %w", err)
	}
	if slices.ContainsFunc(rows, func(row *core.Record) bool { return !isSpot(row) }) {
		return nil
	}
	for _, row := range rows {
		if err := txApp.Delete(row); err != nil {
			return fmt.Errorf("deleting the spot of an undone name: %w", err)
		}
		holdSpot(before, row)
	}
	return nil
}

// held is all the row says. An undo deletes it, so the log is where to read what it was.
func held(record *core.Record, becomes string) map[string]any {
	out := map[string]any{becomesKey: becomes}
	for _, field := range []string{"city", "state", "address_country", "notes"} {
		if value := record.GetString(field); value != "" {
			out[field] = value
		}
	}
	holdSpot(out, record)
	return out
}

func holdSpot(out map[string]any, record *core.Record) {
	// PocketBase has no blank number: 0, 0 is a row saved without a spot.
	if lat, lng := record.GetFloat("lat"), record.GetFloat("lng"); lat != 0 || lng != 0 {
		out["lat"], out["lng"] = lat, lng
	}
}
