package bunkrequests

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// deleteFreeingMerged deletes a request and, in the same transaction, undoes its part in a merge.
// Staff merge two requests by hiding one behind the other (merged_into). Either can then go on its
// own, because the family changed or cleared its answer, while the other answer stands.
func deleteFreeingMerged(e *core.RecordEvent) error {
	app := e.App
	defer func() { e.App = app }()
	err := app.RunInTransaction(func(txApp core.App) error {
		e.App = txApp
		// Read first: merged_into is a relation, so the delete blanks it on every row that points here.
		behind, err := mergedInto(txApp, e.Record.Id)
		if err != nil {
			return err
		}
		// As stored, not as the caller read it: deleting one of a camper's requests can have moved this one.
		gone, err := txApp.FindRecordById("bunk_requests", e.Record.Id)
		if errors.Is(err, sql.ErrNoRows) {
			return e.Next() // gone already: nothing to put right
		}
		if err != nil {
			return fmt.Errorf("read it again: %w", err)
		}
		if err := e.Next(); err != nil {
			return err
		}
		return freeMerged(txApp, gone, behind)
	})
	if err != nil {
		return fmt.Errorf("delete request %s: %w", e.Record.Id, err)
	}
	return nil
}

// freeMerged settles the rows that were hidden behind gone. The delete has put them back in the open.
// When gone was itself merged into another request they go behind that one, and gone's answers come
// off it, as a split would.
func freeMerged(app core.App, gone *core.Record, behind []*core.Record) error {
	keptID := gone.GetString("merged_into")
	if keptID == "" {
		return nil
	}
	kept, err := app.FindRecordById("bunk_requests", keptID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil // deleted too, a moment ago: there is nothing to put right
	}
	if err != nil {
		return fmt.Errorf("find request %s: %w", keptID, err)
	}
	moved := make([]string, 0, len(behind))
	for _, r := range behind {
		r.Set("merged_into", keptID)
		if saveErr := app.Save(r); saveErr != nil {
			return fmt.Errorf("move request %s from deleted %s: %w", r.Id, gone.Id, saveErr)
		}
		moved = append(moved, r.Id)
	}
	still, err := mergedInto(app, keptID)
	if err != nil {
		return err
	}
	staying := []string{kept.GetString("source_field")}
	for _, r := range still {
		staying = append(staying, sourceFields(r)...)
	}
	leaving := sourceFields(gone)
	kept.Set("source_fields", slices.DeleteFunc(sourceFields(kept), func(f string) bool {
		return slices.Contains(leaving, f) && !slices.Contains(staying, f)
	}))

	metadata := map[string]any{}
	if err := kept.UnmarshalJSONField("metadata", &metadata); err == nil && metadata["merged_from"] != nil {
		from, _ := metadata["merged_from"].([]any)
		from = slices.DeleteFunc(from, func(id any) bool { return id == gone.Id })
		for _, id := range moved {
			if !slices.Contains(from, any(id)) {
				from = append(from, id)
			}
		}
		metadata["merged_from"] = from
		kept.Set("metadata", metadata)
	}
	if err := app.Save(kept); err != nil {
		return fmt.Errorf("take deleted %s off request %s: %w", gone.Id, keptID, err)
	}
	return nil
}

func mergedInto(app core.App, id string) ([]*core.Record, error) {
	rows, err := app.FindRecordsByFilter("bunk_requests", "merged_into = {:id}", "", 0, 0, dbx.Params{"id": id})
	if err != nil {
		return nil, fmt.Errorf("find requests merged into %s: %w", id, err)
	}
	return rows, nil
}

// sourceFields is every question a request came from: its own and those merged into it.
func sourceFields(r *core.Record) []string {
	var fields []string
	if err := r.UnmarshalJSONField("source_fields", &fields); err != nil || len(fields) == 0 {
		return []string{r.GetString("source_field")}
	}
	return fields
}
