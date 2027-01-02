package bunkrequests

import (
	"errors"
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

// Staff change who or what the leading request is about. The answer behind it does not say that, so it is a request
// of its own again, in the same save.
func TestAStaffEditFreesWhatNoLongerAsksForTheSame(t *testing.T) {
	type fields = map[string]any
	otherName := fields{"metadata": map[string]any{"target_name": "Liam G", JoinedIntoKey: leadingID}}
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
