package bunkrequests

import (
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

const leadingID, behindID = "leaderrequest01", "hiddenrequest01"

var errRefused = errors.New("refused")

// saveJoined stores an internal note's request behind a bunking note's, as the processor joins them, each with
// what the test wants different.
func saveJoined(t testing.TB, app core.App, leading, behind map[string]any) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatal(err)
	}
	source := func(field string) map[string]any {
		return map[string]any{"source_field": field, "confidence_score": 0.9}
	}
	note := map[string]any{"target_name": "Liam Garcia"}
	both := []string{"bunking_notes", "internal_notes"}
	save := func(id string, fields ...map[string]any) {
		r := core.NewRecord(col)
		r.Id = id
		r.Load(map[string]any{
			"requester_id": 1001, "requestee_id": 1002, "session_id": 100, "year": 2025,
			"request_type": "not_bunk_with", "status": "resolved", "disposition_reason": "auto_resolved",
		})
		for _, f := range fields {
			r.Load(f)
		}
		if saveErr := app.Save(r); saveErr != nil {
			t.Fatalf("save %s: %v", id, saveErr)
		}
	}
	save(leadingID, map[string]any{"source_field": both[0], "source_fields": both, "metadata": map[string]any{
		"target_name": "Liam Garcia", "merged_sources": []any{source(both[0]), source(both[1])},
	}}, leading)
	note[JoinedIntoKey] = leadingID
	save(behindID, map[string]any{"source_field": both[1], "source_fields": both[1:], "merged_into": leadingID,
		"metadata": note}, behind)
	links, err := app.FindCollectionByNameOrId("bunk_request_sources")
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range both {
		r := core.NewRecord(links)
		r.Load(map[string]any{"bunk_request": leadingID, "source_field": field, "is_primary": field == both[0]})
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
	}
}

// What staff decided about the request that leads must not be undone when its answer goes: the one that was behind
// it waits for them instead of coming back approved.
func TestWhatWasBehindAStaffDecisionWaitsForStaff(t *testing.T) {
	type fields = map[string]any
	for _, tc := range []struct {
		name            string
		leading, behind fields
		wantStatus      string
	}{
		{"staff declined it", fields{"status": "declined", "staff_touched": true}, nil, "pending"},
		{"Kindred declined it", fields{"status": "declined"}, nil, "resolved"},
		{"staff approved it", fields{"staff_touched": true}, nil, "resolved"},
		{"staff said somebody else was meant", fields{"requestee_id": 1003, "staff_touched": true}, nil, "pending"},
		{"staff changed the kind", fields{"request_type": "bunk_with", "staff_touched": true}, nil, "pending"},
		{
			"it was declined too", fields{"status": "declined", "staff_touched": true},
			fields{"status": "declined"}, "declined",
		},
		{
			"staff merged the two by hand", fields{"status": "declined", "staff_touched": true},
			fields{"metadata": map[string]any{}}, "resolved",
		},
		{
			"the family's pick in the dropdown", fields{"status": "declined", "staff_touched": true},
			fields{"source_field": "socialize_with"}, "resolved",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := testapp.FromTemplate(testing.TB(t), "setupStaffWritableRequests", setupStaffWritableRequests)
			wireHooks(app)
			saveJoined(t, app, tc.leading, tc.behind)
			if err := app.Delete(stored(t, app, leadingID)); err != nil {
				t.Fatal(err)
			}
			got := stored(t, app, behindID)
			if got.GetString("merged_into") != "" || got.GetString("status") != tc.wantStatus {
				t.Errorf("it is %q behind %q, want %q in the open",
					got.GetString("status"), got.GetString("merged_into"), tc.wantStatus)
			}
			if tc.wantStatus == "pending" && got.GetString("disposition_reason") != "needs_review" {
				t.Errorf("it waits with the reason %q", got.GetString("disposition_reason"))
			}
		})
	}
}

// Staff declined a note, so their own field waits with that note and the other one behind it. However those come back,
// the other note is not approved beside the one they declined.
func TestANoteDoesNotComeBackApprovedBesideOneStaffDeclined(t *testing.T) {
	const declinedID = "declinedrequest"
	type fields = map[string]any
	goes := func(app core.App, leading *core.Record) error { return app.Delete(leading) }
	changes := func(app core.App, leading *core.Record) error {
		behind, err := mergedInto(app, leadingID)
		return errors.Join(err, comeApart(app, leading, behind, nil))
	}
	for _, tc := range []struct {
		name, wantStatus string
		leading          fields
		leave            func(app core.App, leading *core.Record) error
	}{
		{"the field goes", "pending", fields{"status": "pending"}, goes},
		{"staff approved the field since", "resolved", fields{"staff_touched": true}, goes},
		{"staff change the kind of the field", "pending", fields{"status": "pending"}, changes},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := testapp.FromTemplate(testing.TB(t), "setupStaffWritableRequests", setupStaffWritableRequests)
			wireHooks(app)
			saveJoined(t, app, tc.leading, nil)
			declined := core.NewRecord(stored(t, app, leadingID).Collection())
			declined.Load(stored(t, app, behindID).FieldsData())
			declined.Id = declinedID
			declined.Load(fields{"source_field": "staff_not_bunk_with", "source_fields": []string{"staff_not_bunk_with"},
				"status": "declined", "staff_touched": true})
			if err := app.Save(declined); err != nil {
				t.Fatal(err)
			}
			if err := tc.leave(app, stored(t, app, leadingID)); err != nil {
				t.Fatal(err)
			}
			got := stored(t, app, behindID)
			if got.GetString("merged_into") != "" || got.GetString("status") != tc.wantStatus {
				t.Errorf("it is %q behind %q, want %q in the open",
					got.GetString("status"), got.GetString("merged_into"), tc.wantStatus)
			}
			if status := stored(t, app, declinedID).GetString("status"); status != "declined" {
				t.Errorf("the one staff declined is %q", status)
			}
		})
	}
}

// The camper left the session, so both requests are declined with a note of what they were. What comes apart meanwhile
// changes that note, or the camper's return would bring it back approved.
func TestWhatComesApartWhileTheCamperIsAwayWaitsWhenTheyReturn(t *testing.T) {
	type fields = map[string]any
	before := func(status, reason string) fields { return fields{"status": status, "disposition_reason": reason} }
	away := func(metadata fields) fields {
		return fields{"status": "declined", "disposition_reason": ReasonSessionMismatch, "metadata": metadata}
	}
	const waits = "first_name_grades_apart"
	for _, tc := range []struct {
		name            string
		leading, behind fields
		goes, left      string
		want            fields
	}{
		{
			"staff had declined the one that led",
			fields{"status": "declined", "staff_touched": true},
			away(fields{JoinedIntoKey: leadingID, SessionMoveKey: before("resolved", "auto_resolved")}),
			leadingID, behindID, before("pending", "needs_review"),
		},
		{
			"the note with the full name goes",
			away(fields{
				"merged_sources": []any{fields{"source_field": "bunking_notes"}, fields{"source_field": "internal_notes"}},
				BeforeJoinKey: fields{"name": fields{"by": "internal_notes", "note": waits,
					"was": []any{"pending", waits}, "now": []any{"resolved", "exact_match"}}},
				SessionMoveKey: before("resolved", "exact_match"),
			}),
			nil, behindID, leadingID, before("pending", waits),
		},
		{
			"the leading one was only declined by the move",
			away(fields{SessionMoveKey: before("resolved", "auto_resolved")}),
			away(fields{JoinedIntoKey: leadingID, SessionMoveKey: before("resolved", "auto_resolved")}),
			leadingID, behindID, before("resolved", "auto_resolved"),
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := testapp.FromTemplate(testing.TB(t), "setupStaffWritableRequests", setupStaffWritableRequests)
			wireHooks(app)
			saveJoined(t, app, tc.leading, tc.behind)
			if err := app.Delete(stored(t, app, tc.goes)); err != nil {
				t.Fatal(err)
			}
			left := stored(t, app, tc.left)
			note, _ := metadataOf(left)[SessionMoveKey].(map[string]any)
			if left.GetString("status") != "declined" || !maps.Equal(note, tc.want) {
				t.Errorf("it is %q and comes back as %v, want %v", left.GetString("status"), note, tc.want)
			}
		})
	}
}

// A first name alone was settled by a note with the full name. When that note goes, an answer that only names the child
// and was put behind the request settles nothing and gives it nothing: the doubt about the name is back.
func TestAnAnswerThatOnlyNamesTheChildSettlesNothing(t *testing.T) {
	type fields = map[string]any
	const waits, formID = "first_name_grades_apart", "onlynamesreques"
	for name, listed := range map[string]bool{"of the other speaker": false, "joined with it": true} {
		t.Run(name, func(t *testing.T) {
			app := testapp.FromTemplate(testing.TB(t), "setupStaffWritableRequests", setupStaffWritableRequests)
			wireHooks(app)
			sources := []any{fields{"source_field": "bunking_notes"}, fields{"source_field": "internal_notes"}}
			if listed {
				sources = append(sources, fields{"source_field": "bunk_request_form"})
			}
			saveJoined(t, app, fields{"metadata": fields{
				"merged_sources": sources, "parse_notes": "from the note",
				BeforeJoinKey: fields{
					"added": fields{"parse_notes": "internal_notes"},
					"name": fields{"by": "internal_notes", "note": waits,
						"was": []any{"pending", waits}, "now": []any{"resolved", "auto_resolved"}},
				},
			}}, nil)
			form := core.NewRecord(stored(t, app, leadingID).Collection())
			form.Load(stored(t, app, behindID).FieldsData())
			form.Id = formID
			metadata := fields{"target_name": "Liam Garcia", JoinedIntoKey: leadingID, OnlyNamedKey: true}
			if !listed {
				metadata["parse_notes"] = "from the form"
			}
			form.Load(fields{"source_field": "bunk_request_form", "source_fields": []string{"bunk_request_form"},
				"status": "pending", "disposition_reason": "enrollment_change", "metadata": metadata})
			if err := app.Save(form); err != nil {
				t.Fatal(err)
			}
			if err := app.Delete(stored(t, app, behindID)); err != nil {
				t.Fatal(err)
			}
			left := stored(t, app, leadingID)
			if left.GetString("status") != "pending" || left.GetString("disposition_reason") != waits {
				t.Errorf("it is %q for %q, want it to wait for %q",
					left.GetString("status"), left.GetString("disposition_reason"), waits)
			}
			if notes := metadataOf(left)["parse_notes"]; notes != nil {
				t.Errorf("it says %q, which is another answer's", notes)
			}
		})
	}
}

// Staff change who or what the leading request is about. The answer behind it does not say that, so it is a request
// of its own again, in the same save.
func TestAStaffEditFreesWhatNoLongerAsksForTheSame(t *testing.T) {
	type fields = map[string]any
	otherName := fields{"metadata": map[string]any{"target_name": "Liam G", JoinedIntoKey: leadingID}}
	onlyNames := fields{"metadata": map[string]any{"target_name": "Liam G", JoinedIntoKey: leadingID, OnlyNamedKey: true}}
	for _, tc := range []struct {
		name      string
		body      string
		superuser bool
		behind    fields
		wantFree  bool
	}{
		{name: "another child", body: `{"requestee_id":1003,"staff_touched":true}`, behind: otherName, wantFree: true},
		{name: "another child, and both wrote the same name", body: `{"requestee_id":1003,"staff_touched":true}`},
		{name: "another kind", body: `{"request_type":"bunk_with","staff_touched":true}`, wantFree: true},
		{
			name: "another kind and child", body: `{"request_type":"bunk_with","requestee_id":1003,"staff_touched":true}`,
			wantFree: true,
		},
		{ // staff have just answered what it would ask
			name: "another kind, and the note only names the child",
			body: `{"request_type":"bunk_with","staff_touched":true}`, behind: onlyNames,
		},
		{
			name: "another kind and child, and the note only names the first",
			body: `{"request_type":"bunk_with","requestee_id":1003,"staff_touched":true}`, behind: onlyNames, wantFree: true,
		},
		{name: "another age", body: `{"age_preference_target":"younger","staff_touched":true}`, wantFree: true},
		{name: "a decline", body: `{"status":"declined","staff_touched":true}`, behind: otherName},
		{name: "the same child again", body: `{"requestee_id":1002,"staff_touched":true}`, behind: otherName},
		{name: "the server's own save", body: `{"requestee_id":1003}`, superuser: true, behind: otherName},
		{
			name: "one staff merged into it", body: `{"requestee_id":1003,"staff_touched":true}`,
			behind: fields{"metadata": map[string]any{"target_name": "Liam G"}},
		},
	} {
		headers := map[string]string{}
		scenario := tests.ApiScenario{
			Name:    tc.name,
			Method:  http.MethodPatch,
			URL:     "/api/collections/bunk_requests/records/" + leadingID,
			Body:    strings.NewReader(tc.body),
			Headers: headers,
			TestAppFactory: func(t testing.TB) *tests.TestApp {
				app := testapp.FromTemplate(t, "setupStaffWritableRequests", setupStaffWritableRequests)
				wireHooks(app)
				saveJoined(t, app, nil, tc.behind)
				headers["Authorization"] = signIn(t, app, tc.superuser)
				return app
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{leadingID},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				leading, behind := stored(t, app, leadingID), stored(t, app, behindID)
				if free := behind.GetString("merged_into") == ""; free != tc.wantFree {
					t.Errorf("in the open: %v, want %v", free, tc.wantFree)
				}
				if behind.GetString("status") != "resolved" || behind.GetInt("requestee_id") != 1002 {
					t.Errorf("it is %q about %d now", behind.GetString("status"), behind.GetInt("requestee_id"))
				}
				want := []string{"bunking_notes", "internal_notes"}
				if tc.wantFree {
					want = want[:1]
				}
				listed, _ := metadataOf(leading)["merged_sources"].([]any)
				if got := sourceFields(leading); !slices.Equal(got, want) || len(listed) != len(want) {
					t.Errorf("the one that leads says it came from %v and lists %v, want %v", got, listed, want)
				}
				links, err := app.FindAllRecords("bunk_request_sources")
				if err != nil {
					t.Fatal(err)
				}
				owner := leadingID
				if tc.wantFree {
					owner = behindID
				}
				for _, link := range links {
					own := link.GetString("source_field") == "bunking_notes"
					if !own && (link.GetString("bunk_request") != owner || link.GetBool("is_primary") != tc.wantFree) {
						t.Errorf("the other note's answer is linked to %s, want %s", link.GetString("bunk_request"), owner)
					}
				}
			},
		}
		scenario.Test(t)
	}
}

// Nothing comes apart when the edit itself is refused.
func TestARefusedStaffEditFreesNothing(t *testing.T) {
	headers := map[string]string{}
	scenario := tests.ApiScenario{
		Name:    "refused",
		Method:  http.MethodPatch,
		URL:     "/api/collections/bunk_requests/records/" + leadingID,
		Body:    strings.NewReader(`{"request_type":"bunk_with","staff_touched":true}`),
		Headers: headers,
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			app := testapp.FromTemplate(t, "setupStaffWritableRequests", setupStaffWritableRequests)
			wireHooks(app)
			saveJoined(t, app, nil, nil)
			app.OnRecordUpdate("bunk_requests").BindFunc(func(e *core.RecordEvent) error {
				if e.Record.Id == leadingID {
					return errRefused
				}
				return e.Next()
			})
			headers["Authorization"] = signIn(t, app, false)
			return app
		},
		ExpectedStatus:  http.StatusBadRequest,
		ExpectedContent: []string{`"status":400`},
		AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
			if stored(t, app, behindID).GetString("merged_into") != leadingID {
				t.Error("it came out from behind a request that did not change")
			}
		},
	}
	scenario.Test(t)
}

func stored(t testing.TB, app core.App, id string) *core.Record {
	t.Helper()
	r, err := app.FindRecordById("bunk_requests", id)
	if err != nil {
		t.Fatal(err)
	}
	return r
}
