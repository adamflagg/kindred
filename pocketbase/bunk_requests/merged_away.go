package bunkrequests

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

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
	// OnlyNamedKey is on a request for a camper whom an answer only names (processing/only_named.py). The processor puts
	// it behind any request for that camper, also of another kind or speaker: then it is no part of a join.
	OnlyNamedKey = "only_named"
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
// off it, as a split would. What staff had decided about gone is not undone by that (waitForStaff).
func freeMerged(app core.App, gone *core.Record, behind []*core.Record) error {
	keptID := gone.GetString("merged_into")
	if keptID == "" {
		return waitForStaff(app, gone, behind)
	}
	kept, err := app.FindRecordById("bunk_requests", keptID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil // deleted too, a moment ago: there is nothing to put right
	}
	if err != nil {
		return fmt.Errorf("find request %s: %w", keptID, err)
	}
	moved := make([]string, 0, len(behind))
	byProcessor := metadataOf(gone)[JoinedIntoKey] == keptID
	for _, r := range behind {
		r.Set("merged_into", keptID)
		// Still the processor's own doing, unless staff had merged the one in between.
		if metadata := metadataOf(r); byProcessor && metadata[JoinedIntoKey] == gone.Id {
			metadata[JoinedIntoKey] = keptID
			r.Set("metadata", metadata)
		}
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

// waitForStaff puts up for review what the processor had hidden behind a request that is gone, when staff had
// declined that one or said it was about somebody or something else, or had declined another behind it and not
// decided since: approved again, it would undo what they decided without a word. What staff merged by hand comes
// back as it was, and so does the family's pick in the dropdown, which is always approved.
func waitForStaff(app core.App, gone *core.Record, behind []*core.Record) error {
	wasLeft, _ := standing(gone)
	for _, r := range behind {
		decided := gone.GetBool("staff_touched") && (wasLeft == "declined" || len(asksElse(gone, r)) > 0) ||
			wasLeft != statusResolved && staffDeclinedTheSame(behind, r)
		if !decided || !joinedInto(r, gone.Id) || !askStaff(r) {
			continue
		}
		r.Set("merged_into", "")
		if err := app.Save(r); err != nil {
			return fmt.Errorf("put request %s up for review after %s went: %w", r.Id, gone.Id, err)
		}
	}
	return nil
}

// staffDeclinedTheSame reports whether staff declined another of these requests that asks for what r does.
func staffDeclinedTheSame(among []*core.Record, r *core.Record) bool {
	return slices.ContainsFunc(among, func(other *core.Record) bool {
		status, _ := standing(other)
		return other.Id != r.Id && other.GetBool("staff_touched") && status == "declined" && len(asksElse(other, r)) == 0
	})
}

// askStaff has an approved request wait for staff, and reports whether it did. The family's pick in the dropdown
// is always approved.
func askStaff(r *core.Record) bool {
	if status, _ := standing(r); status != statusResolved || r.GetString("source_field") == "socialize_with" {
		return false
	}
	metadata := metadataOf(r)
	setStanding(r, metadata, "pending", "needs_review")
	r.Set("metadata", metadata)
	return true
}

// standing is a request's status and reason. One declined only because its camper left the session has those it
// comes back with.
func standing(r *core.Record) (status, reason string) {
	if before, ok := metadataOf(r)[SessionMoveKey].(map[string]any); ok {
		status, _ = before["status"].(string)
		reason, _ = before["disposition_reason"].(string)
		return status, reason
	}
	return r.GetString("status"), r.GetString("disposition_reason")
}

// setStanding changes what standing reads: on the request, or in the note it comes back with, which is in metadata.
// The caller saves metadata.
func setStanding(r *core.Record, metadata map[string]any, status, reason any) {
	if before, ok := metadata[SessionMoveKey].(map[string]any); ok {
		before["status"], before["disposition_reason"] = status, reason
		return
	}
	r.Set("status", status)
	r.Set("disposition_reason", reason)
}

// whatItAsks is who or what a request is about. Requests are only joined when all of it is the same.
var whatItAsks = []string{"requestee_id", "request_type", "age_preference_target"}

// asksElse names what the two requests do not ask for alike.
func asksElse(one, other *core.Record) []string {
	return slices.DeleteFunc(slices.Clone(whatItAsks), func(field string) bool {
		return one.GetString(field) == other.GetString(field)
	})
}

// joinedInto reports whether the processor itself hid the request behind that one. Staff's own merges it is not.
func joinedInto(r *core.Record, id string) bool {
	return metadataOf(r)[JoinedIntoKey] == id
}

// saveStaffEdit saves an edit by staff. When it changes who or what a request is about, the answers the processor
// had hidden behind it do not say that, so in the same transaction each is a request of its own again. Only one
// that writes the same name stays when staff pick another child: what they say about the name goes for it too. And
// one that only names the child stays when staff change the kind: that is what it would ask them.
func saveStaffEdit(e *core.RecordRequestEvent) error {
	changed := asksElse(e.Record, e.Record.Original())
	if len(changed) == 0 {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	app := e.App
	defer func() { e.App = app }()
	//nolint:wrapcheck // PocketBase answers a refused save with the error as it is
	return app.RunInTransaction(func(txApp core.App) error {
		e.App = txApp
		behind, err := mergedInto(txApp, e.Record.Id)
		if err != nil {
			return err
		}
		free, still := []*core.Record{}, []*core.Record{}
		for _, r := range behind {
			sameName := writtenName(r) != "" && writtenName(r) == writtenName(e.Record)
			answered := onlyNames(r) && (sameName || !slices.Contains(changed, "requestee_id"))
			if !joinedInto(r, e.Record.Id) || answered || (sameName && slices.Equal(changed, whatItAsks[:1])) {
				still = append(still, r)
				continue
			}
			free = append(free, r)
		}
		if err := comeApart(txApp, e.Record, free, still); err != nil {
			return err
		}
		return e.Next()
	})
}

// onlyNames reports whether it is for a camper whom an answer only names.
func onlyNames(r *core.Record) bool {
	return metadataOf(r)[OnlyNamedKey] == true
}

// comeApart makes each of free a request of its own, as it was, and takes its answers off kept. The caller saves
// kept. One that asks for what staff declined in another of them waits for staff.
func comeApart(app core.App, kept *core.Record, free, still []*core.Record) error {
	if len(free) == 0 {
		return nil
	}
	var leaving []string
	for _, r := range free {
		metadata := metadataOf(r)
		delete(metadata, JoinedIntoKey)
		r.Set("metadata", metadata)
		r.Set("merged_into", "")
		if staffDeclinedTheSame(slices.Concat(free, still), r) {
			askStaff(r)
		}
		if err := app.Save(r); err != nil {
			return fmt.Errorf("bring request %s back from behind %s: %w", r.Id, kept.Id, err)
		}
		if err := giveLinks(app, kept.Id, r); err != nil {
			return err
		}
		leaving = append(leaving, sourceFields(r)...)
	}
	stopCounting(kept, leaving, still, func(map[string]any) {})
	return nil
}

// giveLinks moves the links to a request's answers back to it from the one it was behind.
func giveLinks(app core.App, fromID string, to *core.Record) error {
	links, err := sharedLinks(app, fromID)
	if err != nil {
		return err
	}
	for _, link := range links {
		if !slices.Contains(sourceFields(to), link.GetString("source_field")) {
			continue
		}
		link.Set("bunk_request", to.Id)
		link.Set("is_primary", link.GetString("source_field") == to.GetString("source_field"))
		if err := app.Save(link); err != nil {
			return fmt.Errorf("give source %s back to request %s: %w", link.Id, to.Id, err)
		}
	}
	return nil
}

func writtenName(r *core.Record) string {
	name, _ := metadataOf(r)["target_name"].(string)
	return strings.ToLower(strings.TrimSpace(name))
}

// takeOff makes a request stop counting answers that left, unless another request still behind it, or
// its own answer, says them too. When it is itself hidden, so does the one it is behind.
func takeOff(app core.App, kept *core.Record, leaving []string, alsoChange func(metadata map[string]any)) error {
	still, err := mergedInto(app, kept.Id)
	if err != nil {
		return err
	}
	leaving = stopCounting(kept, leaving, still, alsoChange)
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

// stopCounting takes the answers that left off the request itself, and saves nothing. It returns those that nothing
// still there says too.
func stopCounting(
	kept *core.Record, leaving []string, still []*core.Record, alsoChange func(metadata map[string]any),
) []string {
	staying := make([]string, 0, len(still)+1)
	staying = append(staying, kept.GetString("source_field"))
	for _, r := range still {
		staying = append(staying, sourceFields(r)...)
	}
	leaving = slices.DeleteFunc(slices.Clone(leaving), func(f string) bool { return slices.Contains(staying, f) })
	kept.Set("source_fields", slices.DeleteFunc(sourceFields(kept), func(f string) bool {
		return slices.Contains(leaving, f)
	}))

	metadata := metadataOf(kept)
	before, _ := json.Marshal(metadata)
	takeBack(kept, metadata, leaving, still)
	alsoChange(metadata)
	if after, _ := json.Marshal(metadata); !bytes.Equal(before, after) {
		kept.Set("metadata", metadata)
	}
	return leaving
}

// takeBack undoes what the request that leads took from the answers that leave it, as take_apart and
// join do in deduplicator.py. What another request still behind it says as well stays, now as that one's.
// On a request staff worked on only the list of answers gets shorter.
func takeBack(kept *core.Record, metadata map[string]any, leaving []string, still []*core.Record) {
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

	staying := strongestFirst(still, sources)
	taken, _ := metadata[BeforeJoinKey].(map[string]any)
	takeBackAdded(kept, metadata, taken, leaves, staying)
	if leaves(taken["fuller_name_by"]) {
		delete(taken, "fuller_name_by")
		delete(metadata, "fuller_name")
		if i := slices.IndexFunc(staying, givesFullerName); i >= 0 {
			taken["fuller_name_by"] = staying[i].GetString("source_field")
			metadata["fuller_name"] = metadataOf(staying[i])["target_name"]
		}
	}
	if name, _ := taken["name"].(map[string]any); leaves(name["by"]) {
		if i := slices.IndexFunc(staying, settlesName); i >= 0 {
			settleBy(kept, metadata, name, staying[i])
		} else {
			delete(taken, "name")
			waitAgain(kept, metadata, name)
		}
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

// takeBackAdded does it for the metadata the answers that leave had added, and the columns that mirror it.
func takeBackAdded(
	kept *core.Record, metadata, taken map[string]any, leaves func(field any) bool, staying []*core.Record,
) {
	added, _ := taken["added"].(map[string]any)
	for key, field := range added {
		if !leaves(field) {
			continue
		}
		delete(added, key)
		delete(metadata, key)
		for _, r := range staying {
			if value, says := metadataOf(r)[key]; says {
				metadata[key], added[key] = value, r.GetString("source_field")
				break
			}
		}
		if column := metadataColumns[key]; column != "" {
			kept.Set(column, metadata[key])
		}
	}
}

// strongestFirst puts the requests in the order the one they are behind lists their answers in. One that it does not
// list is no part of the join (OnlyNamedKey) and is left out.
func strongestFirst(requests []*core.Record, sources []any) []*core.Record {
	place := func(r *core.Record) int {
		return slices.IndexFunc(sources, func(source any) bool {
			answer, _ := source.(map[string]any)
			return answer["source_field"] == r.GetString("source_field")
		})
	}
	joined := slices.DeleteFunc(slices.Clone(requests), func(r *core.Record) bool { return place(r) < 0 })
	return slices.SortedStableFunc(slices.Values(joined), func(a, b *core.Record) int { return place(a) - place(b) })
}

// settlesName reports whether the request says enough of the name to settle one that waits with a first name
// alone (_settles_name in deduplicator.py).
func settlesName(r *core.Record) bool {
	_, waits := metadataOf(r)["first_name_not_enough"]
	_, reason := standing(r)
	return !waits && reason != "stale_dated_note" && !onlyNames(r)
}

// givesFullerName is _note_fuller_name in deduplicator.py.
func givesFullerName(r *core.Record) bool {
	written, _ := metadataOf(r)["target_name"].(string)
	status, reason := standing(r)
	sure := status == statusResolved || reason == "boy_and_girl"
	return sure && len(strings.Fields(written)) > 1
}

// settleBy has another answer's request settle the name from now on. An enrollment job may have changed the
// status since the join, and then that stands.
func settleBy(kept *core.Record, metadata, name map[string]any, other *core.Record) {
	name["by"] = other.GetString("source_field")
	if stillAs(kept, name["now"]) {
		status, reason := standing(other)
		setStanding(kept, metadata, status, reason)
		name["now"] = []any{status, reason}
	}
}

// stillAs reports whether a request has the status and reason the join gave it.
func stillAs(kept *core.Record, given any) bool {
	now, _ := given.([]any)
	status, reason := standing(kept)
	return len(now) == 2 && status == now[0] && reason == now[1]
}

// waitAgain gives a request written with a first name alone its own status back: the answer with the fuller
// name is gone. An enrollment job may have changed it since, and then that stands.
func waitAgain(kept *core.Record, metadata, name map[string]any) {
	metadata["first_name_not_enough"] = name["note"]
	if was, _ := name["was"].([]any); len(was) == 2 && stillAs(kept, name["now"]) {
		setStanding(kept, metadata, was[0], was[1])
	}
}

// unlink removes the links to the answers that left. A request's own link stays.
func unlink(app core.App, keptID string, leaving []string) error {
	links, err := sharedLinks(app, keptID)
	if err != nil {
		return err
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

// sharedLinks is a request's links to the answers of those behind it.
func sharedLinks(app core.App, id string) ([]*core.Record, error) {
	links, err := app.FindRecordsByFilter("bunk_request_sources",
		"bunk_request = {:id} && is_primary = false", "", 0, 0, dbx.Params{"id": id})
	if err != nil {
		return nil, fmt.Errorf("find the sources of request %s: %w", id, err)
	}
	return links, nil
}

// metadataOf reads the metadata object; empty when unset or not an object.
func metadataOf(r *core.Record) map[string]any {
	metadata := map[string]any{}
	if err := r.UnmarshalJSONField("metadata", &metadata); err != nil || metadata == nil {
		return map[string]any{}
	}
	return metadata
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
