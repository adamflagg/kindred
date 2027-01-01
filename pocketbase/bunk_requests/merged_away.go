package bunkrequests

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Notes the processor keeps in a request's metadata when it makes one request of several answers
// (JOINED_INTO, BEFORE_JOIN and SPLIT_APART in bunk_request_processor/shared/constants.py).
const (
	// JoinedIntoKey is on a hidden request: the one the processor itself hid it behind.
	JoinedIntoKey = "joined_into"
	// BeforeJoinKey is on the request that leads: what it took from the others.
	BeforeJoinKey = "before_join"
	// SplitApartKey is on both requests of a merge that staff split.
	SplitApartKey = "split_apart"
)

// What the processor's join writes on the request that leads (_WRITTEN_BY_A_JOIN in deduplicator.py).
var writtenByAJoin = []string{
	"merged_sources", "is_merged_duplicate", "duplicate_sources", "confidence_boosted_from", BeforeJoinKey,
}

// The metadata keys a request also holds as a column (_METADATA_COLUMNS in request_repository.py).
var metadataColumns = map[string]string{
	"source_detail":   "source_detail",
	"original_text":   "original_text",
	"parse_notes":     "parse_notes",
	"keywords_found":  "keywords_found",
	"ai_p1_reasoning": "ai_p1_reasoning",
	"ai_p3_reasoning": "ai_p3_reasoning",
	"ai_parsed":       "ai_parsed",
	"is_reciprocal":   "is_reciprocal",
	"age_preference":  "age_preference_target",
}

// deleteFreeingMerged deletes a request and, in the same transaction, undoes its part in a merge.
// Staff merge two requests by hiding one behind the other (merged_into), and the processor does the
// same when two answers ask for the same thing. Either can then go on its own, because the family
// changed or cleared its answer, while the other answer stands.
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
	if err := takeOff(app, kept, sourceFields(gone), func(metadata map[string]any) {
		if metadata["merged_from"] == nil {
			return
		}
		from, _ := metadata["merged_from"].([]any)
		from = slices.DeleteFunc(from, func(id any) bool { return id == gone.Id })
		for _, id := range moved {
			if !slices.Contains(from, any(id)) {
				from = append(from, id)
			}
		}
		metadata["merged_from"] = from
	}); err != nil {
		return fmt.Errorf("take deleted %s off request %s: %w", gone.Id, keptID, err)
	}
	return nil
}

// takeOff makes a request stop counting answers that left, unless another request still behind it, or
// its own answer, says them too. When it is itself hidden, so does the one it is behind.
func takeOff(app core.App, kept *core.Record, leaving []string, alsoChange func(metadata map[string]any)) error {
	still, err := mergedInto(app, kept.Id)
	if err != nil {
		return err
	}
	staying := []string{kept.GetString("source_field")}
	for _, r := range still {
		staying = append(staying, sourceFields(r)...)
	}
	leaving = slices.DeleteFunc(slices.Clone(leaving), func(f string) bool { return slices.Contains(staying, f) })
	kept.Set("source_fields", slices.DeleteFunc(sourceFields(kept), func(f string) bool {
		return slices.Contains(leaving, f)
	}))

	metadata := map[string]any{}
	if readErr := kept.UnmarshalJSONField("metadata", &metadata); readErr != nil || metadata == nil {
		metadata = map[string]any{}
	}
	before, _ := json.Marshal(metadata)
	takeBack(kept, metadata, leaving)
	alsoChange(metadata)
	if after, _ := json.Marshal(metadata); !bytes.Equal(before, after) {
		kept.Set("metadata", metadata)
	}
	if saveErr := app.Save(kept); saveErr != nil {
		return fmt.Errorf("save request %s: %w", kept.Id, saveErr)
	}
	if len(leaving) == 0 {
		return nil
	}
	if unlinkErr := unlink(app, kept.Id, leaving); unlinkErr != nil {
		return unlinkErr
	}
	parent, err := app.FindRecordById("bunk_requests", kept.GetString("merged_into"))
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("find the request %s is behind: %w", kept.Id, err)
	}
	return takeOff(app, parent, leaving, func(map[string]any) {})
}

// takeBack undoes what the request that leads took from the answers that leave it, as take_apart and
// join do in deduplicator.py. On a request staff worked on only the list of answers gets shorter.
func takeBack(kept *core.Record, metadata map[string]any, leaving []string) {
	leaves := func(field any) bool {
		name, _ := field.(string)
		return slices.Contains(leaving, name)
	}
	sources, _ := metadata["merged_sources"].([]any)
	sources = slices.DeleteFunc(sources, func(source any) bool {
		answer, _ := source.(map[string]any)
		return leaves(answer["source_field"])
	})
	if metadata["merged_sources"] != nil {
		metadata["merged_sources"] = sources
	}
	if kept.GetBool("staff_touched") || metadata["merged_from"] != nil || len(sources) == 0 {
		return
	}

	taken, _ := metadata[BeforeJoinKey].(map[string]any)
	added, _ := taken["added"].(map[string]any)
	for key, field := range added {
		if !leaves(field) {
			continue
		}
		delete(added, key)
		delete(metadata, key)
		if column := metadataColumns[key]; column != "" {
			kept.Set(column, nil)
		}
	}
	if leaves(taken["fuller_name_by"]) {
		delete(taken, "fuller_name_by")
		delete(metadata, "fuller_name")
	}
	if name, _ := taken["name"].(map[string]any); leaves(name["by"]) {
		delete(taken, "name")
		waitAgain(kept, metadata, name)
	}
	surest := 0.0
	for _, source := range sources {
		answer, _ := source.(map[string]any)
		confidence, _ := answer["confidence_score"].(float64)
		surest = max(surest, confidence)
	}
	kept.Set("confidence_score", surest)
	if !slices.ContainsFunc(sources, func(source any) bool { // only its own: no longer joined with anything
		answer, _ := source.(map[string]any)
		return answer["source_field"] != kept.GetString("source_field")
	}) {
		for _, key := range writtenByAJoin {
			delete(metadata, key)
		}
	}
}

// waitAgain gives a request written with a first name alone its own status back: the answer with the fuller
// name is gone. An enrollment job may have changed it since, and then that stands.
func waitAgain(kept *core.Record, metadata, name map[string]any) {
	metadata["first_name_not_enough"] = name["note"]
	was, _ := name["was"].([]any)
	now, _ := name["now"].([]any)
	if len(was) == 2 && len(now) == 2 &&
		kept.GetString("status") == now[0] && kept.GetString("disposition_reason") == now[1] {
		kept.Set("status", was[0])
		kept.Set("disposition_reason", was[1])
	}
}

// unlink removes the links to the answers that left. A request's own link stays.
func unlink(app core.App, keptID string, leaving []string) error {
	links, err := app.FindRecordsByFilter("bunk_request_sources",
		"bunk_request = {:id} && is_primary = false", "", 0, 0, dbx.Params{"id": keptID})
	if err != nil {
		return fmt.Errorf("find the sources of request %s: %w", keptID, err)
	}
	for _, link := range links {
		if !slices.Contains(leaving, link.GetString("source_field")) {
			continue
		}
		if err := app.Delete(link); err != nil {
			return fmt.Errorf("unlink source %s of request %s: %w", link.Id, keptID, err)
		}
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
