package geonames

import (
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/camp/kindred/pocketbase/audit"
	"github.com/camp/kindred/pocketbase/sync"
)

// SavePath is the route, a POST. api/services/geo_service.py calls it.
const SavePath = "/api/custom/geo/save-name"

// saveRequest is a geo_overrides row, and the person who chose it.
type saveRequest struct {
	Category       string  `json:"category"`
	OverrideType   string  `json:"override_type"`
	RawValue       string  `json:"raw_value"`
	CanonicalName  string  `json:"canonical_name"`
	MergedInto     string  `json:"merged_into"`
	City           string  `json:"city"`
	State          string  `json:"state"`
	AddressCountry string  `json:"address_country"`
	Lat            float64 `json:"lat"`
	Lng            float64 `json:"lng"`
	Notes          string  `json:"notes"`
	Year           int     `json:"year"`
	By             string  `json:"by"` // the person's email
}

func (r *saveRequest) row() map[string]any {
	return map[string]any{
		categoryField: r.Category, "override_type": r.OverrideType, "raw_value": r.RawValue, canonicalField: r.CanonicalName,
		mergedField: r.MergedInto, "city": r.City, "state": r.State, "address_country": r.AddressCountry,
		"lat": r.Lat, "lng": r.Lng, "notes": r.Notes, yearField: r.Year,
	}
}

// handleSave saves one choice. FastAPI shows staff the message of a 400, here and in handleUndo, so it is a sentence
// for them.
func handleSave(e *core.RequestEvent) error {
	var req saveRequest
	if err := e.BindBody(&req); err != nil {
		return apis.NewBadRequestError("The choice could not be read.", err)
	}
	if req.By == "" {
		return errNobodyNamed()
	}
	var record *core.Record
	err := e.App.RunInTransaction(func(txApp core.App) (err error) {
		record, err = saveName(txApp, e, &req)
		return err
	})
	var refused *router.ApiError
	switch {
	case errors.As(err, &refused):
		return refused
	case err != nil:
		slog.Error("geo name not saved", "type", req.OverrideType, "error", err)
		return apis.NewInternalServerError("The choice was not saved.", err)
	}
	return e.JSON(http.StatusOK, record) //nolint:wrapcheck // the response itself
}

// errNobodyNamed refuses a choice the Audit Log could not say who made.
func errNobodyNamed() error {
	return apis.NewBadRequestError("Your account has no email address, so the Audit Log can't say who did it.", nil)
}

// saveName stores the choice and logs it, in the caller's transaction. No camper moves here: FastAPI moves the page's
// own list, and the Normalize Geo sync the rest.
func saveName(txApp core.App, e *core.RequestEvent, req *saveRequest) (*core.Record, error) {
	record, before, err := recordFor(txApp, req)
	if err != nil {
		return nil, err
	}
	if req.OverrideType != typeMerge && req.RawValue != "" && req.RawValue != req.CanonicalName {
		req.MergedInto, err = groupsNewName(txApp, req)
		if err != nil {
			return nil, err
		}
	}
	record.Load(req.row())
	saved, ok := savedNameOf(record)
	if !ok {
		return nil, apis.NewBadRequestError("The name would stay as it is, so there is nothing to save.", nil)
	}
	if saved.kind == kindApproval {
		// An approval does not cancel an earlier choice, so the name's campers would stay under the other one.
		name, endErr := sync.GeoNameEndsAt(txApp, req.Category, saved.name, req.Year)
		if endErr != nil {
			return nil, fmt.Errorf("looking for another name of it: %w", endErr)
		}
		if name != saved.name {
			return nil, apis.NewBadRequestError(
				fmt.Sprintf("It is saved as %s. Undo that in Saved Name Changes first.", name), nil)
		}
	}
	if err = txApp.Save(record); err != nil {
		// Data names the fields the table does not take, such as a state that is too long.
		if refused := apis.NewBadRequestError("It can't be saved as it is.", err); len(refused.Data) > 0 {
			return nil, refused
		}
		return nil, fmt.Errorf("storing the choice: %w", err)
	}
	after := held(record, saved.becomes)
	for key := range after {
		if _, ok := before[key]; !ok {
			before[key] = nil
		}
	}
	err = audit.WriteOnBehalf(txApp, e, req.By, &audit.Change{
		Action: audit.ActionGeoSave, Collection: overridesCollection, RecordID: record.Id, Label: saved.name,
		Before: before, After: after, Detail: saved.detail(record),
	})
	return record, err //nolint:wrapcheck // already names the audit log
}

// recordFor is the row to write, and what it held. The table takes one mapping of a name per season, so mapping it
// again rewrites that row; any other choice is a new one.
func recordFor(txApp core.App, req *saveRequest) (record *core.Record, before map[string]any, err error) {
	before = map[string]any{}
	if req.OverrideType == "alias" {
		record, err = txApp.FindFirstRecordByFilter(overridesCollection,
			"category = {:category} && year = {:year} && override_type = 'alias' && raw_value = {:raw}",
			dbx.Params{categoryField: req.Category, yearField: req.Year, "raw": req.RawValue})
		if err == nil {
			return record, held(record, record.GetString(canonicalField)), nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, nil, fmt.Errorf("looking for an earlier mapping: %w", err)
		}
	}
	collection, err := txApp.FindCollectionByNameOrId(overridesCollection)
	if err != nil {
		return nil, nil, fmt.Errorf("finding %s: %w", overridesCollection, err)
	}
	return core.NewRecord(collection), before, nil
}

// groupsNewName is the new name when the old one is what a group of spellings is listed under, and "" when it is one
// spelling in a group. The row holds it in merged_into, which is how later seasons know (addSavedNames in
// pocketbase/sync/normalize_geographic_known_names.go). A group already moved away has nobody listed under it, but its
// earlier row says it was one.
func groupsNewName(txApp core.App, req *saveRequest) (string, error) {
	params := dbx.Params{
		categoryField: req.Category, yearField: req.Year, "raw": req.RawValue,
		"next": req.Year + 1, // a save for next season counts here too
	}
	for collection, filter := range map[string]string{
		"normalized_mappings": "category = {:category} && year = {:year} && normalized_value = {:raw}",
		overridesCollection:   "category = {:category} && year <= {:next} && raw_value = {:raw} && merged_into != ''",
	} {
		_, err := txApp.FindFirstRecordByFilter(collection, filter, params)
		if err == nil {
			return req.CanonicalName, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", fmt.Errorf("looking for the name in %s: %w", collection, err)
		}
	}
	return "", nil
}
