package geonames

import (
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/audit"
	"github.com/camp/kindred/pocketbase/audit/audittest"
	"github.com/camp/kindred/pocketbase/internal/testapp"
)

const editorEmail = "emma.johnson@example.com"

type server struct {
	t      *testing.T
	app    *tests.TestApp
	mux    http.Handler
	tokens map[string]string
}

// newServer serves the route on a clone of buildTable's app. "service" is Kindred's own account.
func newServer(t *testing.T) *server {
	t.Helper()
	app := testapp.FromTemplate(t, "geonames", buildTable)
	t.Cleanup(app.Cleanup)
	app.Settings().TrustedProxy.Headers = []string{"X-Real-IP"}
	audit.Register(app, audit.Config{ServiceEmail: audittest.ServiceEmail})
	RegisterHooks(app)

	s := &server{t: t, app: app, tokens: map[string]string{}}
	s.account("editor", "users", editorEmail, map[string]any{
		"name": "Emma Johnson", "cached_permissions": []string{"metrics.geo"},
	})
	s.account("admin", "users", "liam.garcia@example.com", map[string]any{"name": "Liam Garcia", "is_admin": true})
	s.account("service", core.CollectionNameSuperusers, audittest.ServiceEmail, nil)
	s.account("owner", core.CollectionNameSuperusers, "owner@example.com", nil)

	router, err := apis.NewRouter(app)
	must(t, err)
	RegisterRoutes(&core.ServeEvent{App: app, Router: router})
	s.mux, err = router.BuildMux()
	must(t, err)
	return s
}

func buildTable(t *testing.T, app core.App) {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	must(t, err)
	users.Fields.Add(&core.BoolField{Name: "is_admin"}, &core.JSONField{Name: "cached_permissions"})
	must(t, app.Save(users))

	overrides := core.NewBaseCollection("geo_overrides")
	overrides.Fields.Add(
		&core.TextField{Name: "category"}, &core.TextField{Name: "override_type"}, &core.TextField{Name: "raw_value"},
		&core.TextField{Name: "canonical_name"}, &core.TextField{Name: "city"}, &core.TextField{Name: "state"},
		&core.TextField{Name: "address_country"}, &core.NumberField{Name: "lat"}, &core.NumberField{Name: "lng"},
		&core.TextField{Name: "merged_into"}, &core.TextField{Name: "notes"}, &core.NumberField{Name: "year"},
		&core.TextField{Name: "nominatim_status"}, &core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	must(t, app.Save(overrides))
	mappings := core.NewBaseCollection("normalized_mappings")
	mappings.Fields.Add(
		&core.TextField{Name: "category"}, &core.TextField{Name: "original_value"},
		&core.TextField{Name: "normalized_value"}, &core.NumberField{Name: "year"},
	)
	must(t, app.Save(mappings))
	audittest.CreateCollection(t, app)
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func (s *server) account(who, collection, email string, fields map[string]any) {
	s.t.Helper()
	col, err := s.app.FindCollectionByNameOrId(collection)
	must(s.t, err)
	rec := core.NewRecord(col)
	rec.SetEmail(email)
	rec.SetRandomPassword()
	rec.Load(fields)
	must(s.t, s.app.Save(rec))
	s.tokens[who], err = rec.NewAuthToken()
	must(s.t, err)
}

// saved is one row of geo_overrides for a 2026 school.
func (s *server) saved(fields map[string]any) string {
	s.t.Helper()
	col, err := s.app.FindCollectionByNameOrId("geo_overrides")
	must(s.t, err)
	rec := core.NewRecord(col)
	rec.Load(map[string]any{"category": "school", "year": 2026})
	rec.Load(fields)
	must(s.t, s.app.Save(rec))
	return rec.Id
}

func (s *server) merge() string {
	s.t.Helper()
	return s.saved(map[string]any{
		"override_type": "merge", "canonical_name": "Oakwood Academy", "merged_into": "Oakwood Day School",
	})
}

func (s *server) want(status int, who, body string) {
	s.t.Helper()
	if res := s.post(UndoPath, who, body); res.Code != status {
		s.t.Fatalf("undo as %q %s = %d, want %d", who, body, res.Code, status)
	}
}

func (s *server) post(path, who, body string) *httptest.ResponseRecorder {
	s.t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Real-IP", "203.0.113.7")
	if who != "" {
		req.Header.Set("Authorization", s.tokens[who])
	}
	res := httptest.NewRecorder()
	s.mux.ServeHTTP(res, req)
	return res
}

func (s *server) wantStored(id string, want bool) {
	s.t.Helper()
	_, err := s.app.FindRecordById("geo_overrides", id)
	if got := err == nil; got != want {
		s.t.Errorf("row %s stored = %v, want %v", id, got, want)
	}
}

func (s *server) logged(want int) []*core.Record {
	s.t.Helper()
	rows := audittest.Rows(s.t, s.app)
	if len(rows) != want {
		s.t.Fatalf("%d audit rows, want %d", len(rows), want)
	}
	return rows
}

func undo(id, becomes string) string {
	return fmt.Sprintf(`{"id":%q,"becomes":%q,"by":%q}`, id, becomes, editorEmail)
}

func wantJSON(t *testing.T, row *core.Record, field string, want map[string]any) {
	t.Helper()
	if got := audittest.JSON(t, row, field); !maps.Equal(got, want) {
		t.Errorf("%s = %v, want %v", field, got, want)
	}
}

func TestAnUndoTakesTheRowAwayAndLogsWhoDidIt(t *testing.T) {
	s := newServer(t)
	id, other := s.merge(), s.merge()

	s.want(http.StatusNoContent, "service", undo(id, "Oakwood Day School"))

	s.wantStored(id, false)
	s.wantStored(other, true)
	row := s.logged(1)[0]
	for field, want := range map[string]string{
		"type": "settings", "action": "geo_undo", "actor_kind": "user", "actor_email": editorEmail,
		"actor_name": "Emma Johnson", "collection": "geo_overrides", "record_id": id,
		"target_label": "Oakwood Academy", "fields": "becomes", "ip": "203.0.113.7",
	} {
		if got := row.GetString(field); got != want {
			t.Errorf("%s = %q, want %q", field, got, want)
		}
	}
	wantJSON(t, row, "before", map[string]any{"becomes": "Oakwood Day School"})
	wantJSON(t, row, "after", map[string]any{"becomes": nil})
	wantJSON(t, row, "detail", map[string]any{"kind": "merge", "category": "school", "year": 2026.0})
}

// The row is gone after this, so the log holds what it takes to save the choice again.
func TestTheLogKeepsWhatARenameHeld(t *testing.T) {
	s := newServer(t)
	id := s.saved(map[string]any{
		"override_type": "canonical", "raw_value": "Rivrbank", "canonical_name": "Riverbank Elementary",
		"city": "Riverbank", "state": "CA", "lat": 37.5, "lng": -122.0, "notes": "asked the family",
	})

	s.want(http.StatusNoContent, "service", undo(id, "Riverbank Elementary"))

	s.wantStored(id, false)
	row := s.logged(1)[0]
	if got := row.GetString("target_label"); got != "Rivrbank" {
		t.Errorf("target_label = %q, want the name the family wrote", got)
	}
	wantJSON(t, row, "before", map[string]any{
		"becomes": "Riverbank Elementary", "city": "Riverbank", "state": "CA",
		"lat": 37.5, "lng": -122.0, "notes": "asked the family",
	})
	wantJSON(t, row, "detail", map[string]any{"kind": "rename", "category": "school", "year": 2026.0})
}

func TestAMappingIsUndoneByTheNameThatWasMapped(t *testing.T) {
	s := newServer(t)
	id := s.saved(map[string]any{
		"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Oakwood Academy", "category": "city",
	})

	s.want(http.StatusNoContent, "service", undo(id, "Oakwood Academy"))

	row := s.logged(1)[0]
	if got := row.GetString("target_label"); got != "The Oaks" {
		t.Errorf("target_label = %q", got)
	}
	wantJSON(t, row, "detail", map[string]any{"kind": "mapping", "category": "city", "year": 2026.0})
}

func TestAChoiceThatMovedOnIsLeftAlone(t *testing.T) {
	s := newServer(t)
	id := s.merge()

	s.want(http.StatusConflict, "service", undo(id, "Riverside Elementary")) // mapped again since the list loaded
	s.want(http.StatusNotFound, "service", undo("abcdefghijklmno", "Oakwood Day School"))

	s.wantStored(id, true)
	s.logged(0)
}

// A spot on the map shares the table, typed by staff or looked up by Auto-fill. It says nothing about the name.
func TestASpotIsNotAChoiceAboutAName(t *testing.T) {
	s := newServer(t)
	for _, fields := range []map[string]any{
		{"override_type": "canonical", "canonical_name": "Oakwood Academy", "lat": 37.5, "lng": -122.0},
		{"override_type": "canonical", "canonical_name": "Oakwood Academy", "nominatim_status": "no_result"},
	} {
		id := s.saved(fields)
		s.want(http.StatusNotFound, "service", undo(id, "Oakwood Academy"))
		s.wantStored(id, true)
	}
	s.logged(0)
}

func TestTheUndoNamesAPerson(t *testing.T) {
	s := newServer(t)
	id := s.merge()

	s.want(http.StatusBadRequest, "service", fmt.Sprintf(`{"id":%q,"becomes":"Oakwood Day School"}`, id))

	s.wantStored(id, true)
	s.logged(0)
}

// FastAPI checks metrics.geo, so nobody comes in past it: a caller here could name someone else.
func TestOnlyKindredsServiceMayCall(t *testing.T) {
	s := newServer(t)
	id := s.merge()

	s.want(http.StatusUnauthorized, "", undo(id, "Oakwood Day School"))
	for _, who := range []string{"editor", "admin", "owner"} {
		s.want(http.StatusForbidden, who, undo(id, "Oakwood Day School"))
	}

	s.wantStored(id, true)
	s.logged(0)
}

func TestARejectionIsUndone(t *testing.T) {
	s := newServer(t)
	id := s.saved(map[string]any{"override_type": "rejected", "canonical_name": "Oakwood Academy"})

	s.want(http.StatusNoContent, "service", undo(id, "Oakwood Academy"))

	s.wantStored(id, false)
	row := s.logged(1)[0]
	if got := row.GetString("target_label"); got != "Oakwood Academy" {
		t.Errorf("target_label = %q", got)
	}
	wantJSON(t, row, "detail", map[string]any{"kind": "rejection", "category": "school", "year": 2026.0})
}

// A place with a spot is a known one, so an approval undone without its spots would leave the name approved.
func TestAnUndoneApprovalTakesTheNamesSpotsAlong(t *testing.T) {
	approval := map[string]any{"override_type": "canonical", "canonical_name": "Oakwood Academy", "city": "Oakdale"}
	typed := map[string]any{
		"override_type": "canonical", "canonical_name": "Oakwood Academy", "lat": 37.5, "lng": -122.0, "year": 2027,
	}
	lookedUp := map[string]any{
		"override_type": "canonical", "canonical_name": "Oakwood Academy", "nominatim_status": "ambiguous",
	}
	elsewhere := map[string]any{
		"override_type": "canonical", "canonical_name": "Oakwood Academy", "lat": 1.0, "lng": 2.0, "category": "city",
	}
	t.Run("the only approval", func(t *testing.T) {
		s := newServer(t)
		id, first, second, other := s.saved(approval), s.saved(typed), s.saved(lookedUp), s.saved(elsewhere)

		s.want(http.StatusNoContent, "service", undo(id, "Oakwood Academy"))

		s.wantStored(id, false)
		s.wantStored(first, false)
		s.wantStored(second, false)
		s.wantStored(other, true)
		row := s.logged(1)[0]
		wantJSON(t, row, "before",
			map[string]any{"becomes": "Oakwood Academy", "city": "Oakdale", "lat": 37.5, "lng": -122.0})
		wantJSON(t, row, "detail", map[string]any{"kind": "approval", "category": "school", "year": 2026.0})
	})
	for name, still := range map[string]map[string]any{
		"approved in another season": {"override_type": "canonical", "canonical_name": "Oakwood Academy", "year": 2025},
		"a rename leads to it": {
			"override_type": "canonical", "canonical_name": "Oakwood Academy", "raw_value": "The Oaks",
		},
	} {
		t.Run(name, func(t *testing.T) {
			s := newServer(t)
			id, spot, other := s.saved(approval), s.saved(typed), s.saved(still)

			s.want(http.StatusNoContent, "service", undo(id, "Oakwood Academy"))

			s.wantStored(id, false)
			s.wantStored(spot, true)
			s.wantStored(other, true)
		})
	}
}
