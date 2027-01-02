package bunkrequests

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

const movedRequestID = "movedrequest001"

// setupStaffWritableRequests is bunk_requests with the fields a staff save and the session-move
// job share. PocketBase hides `metadata`, as in 1500000291.
func setupStaffWritableRequests(t testing.TB, app core.App) {
	t.Helper()
	col := core.NewBaseCollection("bunk_requests")
	for _, name := range []string{"requester_id", "requestee_id", "session_id", "year"} {
		col.Fields.Add(&core.NumberField{Name: name})
	}
	for _, name := range []string{
		"request_type", "status", "disposition_reason", "source_field", "age_preference_target",
	} {
		col.Fields.Add(&core.TextField{Name: name})
	}
	col.Fields.Add(&core.BoolField{Name: "is_reciprocal"}, &core.BoolField{Name: "staff_touched"})
	col.Fields.Add(&core.JSONField{Name: "metadata", Hidden: true, MaxSize: 2000000})
	col.Fields.Add(&core.JSONField{Name: "source_fields"})
	col.UpdateRule = types.Pointer(`@request.auth.id != ""`)
	if err := app.Save(col); err != nil {
		t.Fatalf("save bunk_requests: %v", err)
	}
	// A relation to itself, as in 1500000018: PocketBase blanks it on every row that points at a
	// deleted one.
	col.Fields.Add(&core.RelationField{Name: "merged_into", CollectionId: col.Id, MaxSelect: 1})
	if err := app.Save(col); err != nil {
		t.Fatalf("add merged_into: %v", err)
	}
	links := core.NewBaseCollection("bunk_request_sources")
	links.Fields.Add(&core.TextField{Name: "bunk_request"}, &core.TextField{Name: "source_field"},
		&core.BoolField{Name: "is_primary"})
	if err := app.Save(links); err != nil {
		t.Fatalf("save bunk_request_sources: %v", err)
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users: %v", err)
	}
	users.Fields.Add(&core.JSONField{Name: "cached_permissions"})
	if err := app.Save(users); err != nil {
		t.Fatalf("add cached_permissions: %v", err)
	}
}

// A request reconcile_request_lifecycle declined because its camper left the session comes back if
// they return. Once staff save it themselves it is theirs: a Reject changes nothing in the row but
// staff_touched, which an edited request already had, so without this the job could not tell and
// would bring back a request staff had turned down.
func TestStaffSaveEndsASessionMoveSetAside(t *testing.T) {
	note := map[string]any{"status": "resolved", "disposition_reason": "exact_match", "staff_request": movedRequestID}
	for _, tc := range []struct {
		name       string
		superuser  bool
		stored     map[string]any
		body       string
		wantStatus string
		wantReason string
		wantNote   bool
	}{
		{
			name:       "staff reject it",
			stored:     map[string]any{SessionMoveKey: note, "merged_from": []string{"abc"}},
			body:       `{"status":"declined","staff_touched":true}`,
			wantStatus: "declined", wantReason: "",
		},
		{
			name:       "staff approve it",
			stored:     map[string]any{SessionMoveKey: note, "merged_from": []string{"abc"}},
			body:       `{"status":"resolved","staff_touched":true}`,
			wantStatus: "resolved", wantReason: "",
		},
		{
			name:       "the server saves it",
			superuser:  true,
			stored:     map[string]any{SessionMoveKey: note, "merged_from": []string{"abc"}},
			body:       `{"is_reciprocal":false}`,
			wantStatus: "declined", wantReason: ReasonSessionMismatch, wantNote: true,
		},
		{
			name:       "staff reject one the job never declined",
			stored:     map[string]any{"merged_from": []string{"abc"}},
			body:       `{"status":"declined","staff_touched":true}`,
			wantStatus: "declined", wantReason: ReasonSessionMismatch,
		},
		{
			// Undo writes back what the row was, note included, onto a row the Reject took the note off.
			name:   "staff undo that",
			stored: map[string]any{"merged_from": []string{"abc"}},
			body: `{"status":"declined","disposition_reason":"session_mismatch","staff_touched":false,` +
				`"metadata":{"merged_from":["abc"],"before_session_move":{"status":"resolved"}}}`,
			wantStatus: "declined", wantReason: ReasonSessionMismatch, wantNote: true,
		},
	} {
		headers := map[string]string{}
		scenario := tests.ApiScenario{
			Name:    tc.name,
			Method:  http.MethodPatch,
			URL:     "/api/collections/bunk_requests/records/" + movedRequestID,
			Body:    strings.NewReader(tc.body),
			Headers: headers,
			TestAppFactory: func(t testing.TB) *tests.TestApp {
				app := testapp.FromTemplate(t, "setupStaffWritableRequests", setupStaffWritableRequests)
				wireHooks(app)
				saveSetAsideRequest(t, app, tc.stored)
				headers["Authorization"] = signIn(t, app, tc.superuser)
				return app
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{movedRequestID},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				got, err := app.FindRecordById("bunk_requests", movedRequestID)
				if err != nil {
					t.Fatalf("reload: %v", err)
				}
				status, reason := got.GetString("status"), got.GetString("disposition_reason")
				if status != tc.wantStatus || reason != tc.wantReason {
					t.Errorf("saved as %q/%q, want %q/%q", status, reason, tc.wantStatus, tc.wantReason)
				}
				metadata := map[string]any{}
				if err := got.UnmarshalJSONField("metadata", &metadata); err != nil {
					t.Fatalf("metadata: %v", err)
				}
				if _, noted := metadata[SessionMoveKey]; noted != tc.wantNote {
					t.Errorf("metadata = %v, want the note kept: %v", metadata, tc.wantNote)
				}
				if metadata["merged_from"] == nil {
					t.Errorf("metadata = %v, want the other keys kept", metadata)
				}
			},
		}
		scenario.Test(t)
	}
}

func saveSetAsideRequest(t testing.TB, app core.App, metadata map[string]any) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	r := core.NewRecord(col)
	r.Id = movedRequestID
	r.Load(map[string]any{
		"requester_id": 1001, "requestee_id": 1002, "session_id": 100, "year": 2025,
		"request_type": requestTypeBunkWith, "status": "declined", "disposition_reason": ReasonSessionMismatch,
		"staff_touched": true, "metadata": metadata,
	})
	if err := app.Save(r); err != nil {
		t.Fatalf("save request: %v", err)
	}
}

// signIn returns a token for a new staff account, or for a superuser (how Kindred's own services sign in).
func signIn(t testing.TB, app core.App, superuser bool) string {
	t.Helper()
	collection := "users"
	if superuser {
		collection = core.CollectionNameSuperusers
	}
	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatalf("find %s: %v", collection, err)
	}
	account := core.NewRecord(col)
	account.SetEmail("staff@example.com")
	account.SetPassword("a-test-password")
	if !superuser {
		account.Set("cached_permissions", []string{permBunkingManage})
	}
	if err = app.Save(account); err != nil {
		t.Fatalf("save account: %v", err)
	}
	token, err := account.NewAuthToken()
	if err != nil {
		t.Fatalf("token: %v", err)
	}
	return token
}
