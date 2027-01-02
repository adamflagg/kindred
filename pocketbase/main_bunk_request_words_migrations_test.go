//go:build !race

// Applies every JS migration, so CI runs it in the non-race "Migrated-schema
// tests" step; see main_anonymous_access_test.go for why.

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	bunkrequests "github.com/camp/kindred/pocketbase/bunk_requests"
)

// privateWords is in every field of the seeded request that needs bunking.manage, and nowhere else.
const privateWords = "PRIVATE-WORDS"

// openRequestFields are the text and JSON fields of bunk_requests every signed-in user reads: who is
// asked for, what kind, and where the request stands. Any other text or JSON field must be hidden, so
// a new one that could carry a family's or staff's words fails here until someone decides.
var openRequestFields = map[string]string{
	"id":                    "the row",
	"requested_person_name": "the name asked for",
	"age_preference_target": "older or younger",
	"source_field":          "which form question it came from",
	"source_fields":         "the same, for a merged request",
	"disposition_reason":    "a code for the status",
	"resolution_method":     "a code for how the name was matched",
	"confidence_level":      "a word for the score",
	"conflict_group_id":     "an id",
}

const requestsPath = "/api/collections/bunk_requests/records"

type wordsApp struct {
	app *tests.TestApp
	mux http.Handler
	req *core.Record
}

func newWordsApp(t *testing.T) *wordsApp {
	t.Helper()
	app := newMigratedTestApp(t)
	bunkrequests.RegisterHooks(app)
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatalf("build router: %v", err)
	}
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatalf("build mux: %v", err)
	}
	w := &wordsApp{app: app, mux: mux}
	kept := w.seed(t, "internal_notes", "")
	w.req = w.seed(t, "bunking_notes", kept.Id)
	return w
}

// seed saves a request whose every field that is not open holds privateWords.
func (w *wordsApp) seed(t *testing.T, sourceField, mergedInto string) *core.Record {
	t.Helper()
	col, err := w.app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	r := core.NewRecord(col)
	r.Load(map[string]any{
		"requester_id": 1000011, "requestee_id": 1000012, "request_type": "bunk_with", "status": "pending",
		"year": 2026, "session_id": 1000001, "requested_person_name": "Pilar Birdsong",
		"source_field": sourceField, "merged_into": mergedInto,
	})
	for _, name := range wordFields(col) {
		if col.Fields.GetByName(name).Type() == core.FieldTypeJSON {
			r.Set(name, map[string]any{"original_text": privateWords})
		} else {
			r.Set(name, privateWords)
		}
	}
	if err := w.app.SaveNoValidate(r); err != nil {
		t.Fatalf("seed a request: %v", err)
	}
	return r
}

// wordFields are the text and JSON fields of bunk_requests that are not open.
func wordFields(col *core.Collection) []string {
	var names []string
	for _, f := range col.Fields {
		if _, open := openRequestFields[f.GetName()]; open {
			continue
		}
		if slices.Contains([]string{core.FieldTypeText, core.FieldTypeJSON, core.FieldTypeEditor}, f.Type()) {
			names = append(names, f.GetName())
		}
	}
	return names
}

func (w *wordsApp) signIn(t *testing.T, set map[string]any) string {
	t.Helper()
	users, err := w.app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users: %v", err)
	}
	u := core.NewRecord(users)
	u.SetEmail("reader-" + core.GenerateDefaultRandomId() + "@example.com")
	u.SetRandomPassword()
	u.Load(set)
	if err = w.app.SaveNoValidate(u); err != nil {
		t.Fatalf("seed the user: %v", err)
	}
	token, err := u.NewAuthToken()
	if err != nil {
		t.Fatalf("token: %v", err)
	}
	return token
}

func (w *wordsApp) send(method, path, token, body string) (status int, reply string) {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", token)
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, req)
	return rec.Code, rec.Body.String()
}

// Owner ruling, 2026-12-26: a request's own words (some come from Internal Notes and Bunking Notes)
// need bunking.manage. Who asked for whom, the kind and the status stay open to everyone signed in.
func TestBunkRequestWordsNeedBunkingManage(t *testing.T) {
	w := newWordsApp(t)
	reads := map[string]string{
		"list":   "?filter=" + url.QueryEscape("year = 2026"),
		"view":   "/" + w.req.Id,
		"expand": "/" + w.req.Id + "?expand=merged_into",
		"fields": "?fields=id,requested_person_name,original_text,metadata.original_text",
	}
	fields := wordFields(w.req.Collection())
	readers := []struct {
		name  string
		user  map[string]any
		words bool
	}{
		{"no role", nil, false},
		{"another permission", map[string]any{"cached_permissions": []string{"metrics.geo"}}, false},
		{"bunking.manage", map[string]any{"cached_permissions": []string{"bunking.manage"}}, true},
		{"admin", map[string]any{"is_admin": true}, true},
	}
	for _, reader := range readers {
		token := w.signIn(t, reader.user)
		for name, path := range reads {
			status, reply := w.send(http.MethodGet, requestsPath+path, token, "")
			if status != http.StatusOK || !strings.Contains(reply, "Pilar Birdsong") {
				t.Errorf("%s, %s: got %d without the request: %s", reader.name, name, status, reply)
			}
			if got := strings.Contains(reply, privateWords); got != reader.words {
				t.Errorf("%s, %s: words sent = %v, want %v", reader.name, name, got, reader.words)
			}
		}
		_, reply := w.send(http.MethodGet, requestsPath+"/"+w.req.Id, token, "")
		var row map[string]any
		if err := json.Unmarshal([]byte(reply), &row); err != nil {
			t.Fatalf("%s: %v", reader.name, err)
		}
		for _, field := range fields {
			if _, sent := row[field]; sent != reader.words {
				t.Errorf("%s: %s sent = %v, want %v", reader.name, field, sent, reader.words)
			}
		}
		// Asking which requests hold a word would give the words away one guess at a time.
		if !reader.words {
			for _, ask := range []string{
				"?filter=" + url.QueryEscape(`original_text ~ "PRIVATE"`),
				"?filter=" + url.QueryEscape(`merged_into.original_text ~ "PRIVATE"`),
				"?filter=" + url.QueryEscape(`metadata.original_text ~ "PRIVATE"`),
				"?sort=original_text",
			} {
				if status, _ := w.send(http.MethodGet, requestsPath+ask, token, ""); status != http.StatusBadRequest {
					t.Errorf("%s: %s answered %d, want 400", reader.name, ask, status)
				}
			}
		}
	}
}

// PocketBase drops a hidden field from what anyone but a superuser saves. Staff with the permission
// still write these: a request made by hand has its note, and an undo puts the metadata back.
func TestBunkingStaffStillSaveARequestsWords(t *testing.T) {
	w := newWordsApp(t)
	token := w.signIn(t, map[string]any{"cached_permissions": []string{"bunking.manage"}})

	status, reply := w.send(http.MethodPost, requestsPath, token, `{"requester_id":1000013,"requestee_id":1000014,`+
		`"request_type":"bunk_with","status":"pending","year":2026,"session_id":1000001,"source_field":"manual",`+
		`"original_text":"made by hand","parse_notes":"asked by phone","metadata":{"target":"older"}}`)
	if status != http.StatusOK {
		t.Fatalf("create: %d %s", status, reply)
	}
	var made struct{ ID string }
	if err := json.Unmarshal([]byte(reply), &made); err != nil {
		t.Fatal(err)
	}
	w.requireSaved(t, made.ID, "made by hand", "asked by phone", `{"target":"older"}`)

	status, reply = w.send(http.MethodPatch, requestsPath+"/"+made.ID, token,
		`{"parse_notes":"asked twice","metadata":{"target":"younger"}}`)
	if status != http.StatusOK || !strings.Contains(reply, "asked twice") {
		t.Fatalf("update: %d %s", status, reply)
	}
	w.requireSaved(t, made.ID, "made by hand", "asked twice", `{"target":"younger"}`)

	status, reply = w.send(http.MethodPost, "/api/batch", token, `{"requests":[{"method":"PATCH","url":"`+
		requestsPath+"/"+made.ID+`","body":{"parse_notes":"asked again"}}]}`)
	if status != http.StatusOK {
		t.Fatalf("batch: %d %s", status, reply)
	}
	w.requireSaved(t, made.ID, "made by hand", "asked again", `{"target":"younger"}`)

	status, _ = w.send(http.MethodPatch, requestsPath+"/"+made.ID, token, `{"status":"resolved"}`)
	if status != http.StatusOK {
		t.Fatalf("approve: %d", status)
	}
	// The day of the new status is noted beside it (keepStatusDay, tested on its own).
	w.requireSaved(t, made.ID, "made by hand", "asked again", `{"target":"younger"}`, bunkrequests.StatusDayKey)
}

// requireSaved compares what is stored; the `noted` metadata keys have to be there too, whatever they say.
func (w *wordsApp) requireSaved(t *testing.T, id, text, notes, metadata string, noted ...string) {
	t.Helper()
	r, err := w.app.FindRecordById("bunk_requests", id)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	stored := map[string]any{}
	if err = r.UnmarshalJSONField("metadata", &stored); err != nil {
		t.Fatalf("metadata: %v", err)
	}
	for _, key := range noted {
		if stored[key] == nil {
			t.Errorf("metadata = %v, want %s in it", stored, key)
		}
		delete(stored, key)
	}
	rest, err := json.Marshal(stored)
	if err != nil {
		t.Fatal(err)
	}
	got := []string{r.GetString("original_text"), r.GetString("parse_notes"), string(rest)}
	if want := []string{text, notes, metadata}; !slices.Equal(got, want) {
		t.Errorf("saved %q, want %q", got, want)
	}
}
