package seasonfacts

import (
	"encoding/json"
	"errors"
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

const (
	registrarEmail = "emma.johnson@example.com"
	sessionTwo     = 9100002
	campWeekend    = 9100004
	unpriced       = 9100005
)

type server struct {
	t      *testing.T
	app    *tests.TestApp
	mux    http.Handler
	tokens map[string]string
}

// newServer serves the two routes on a clone of buildSeason's app. "service" is Kindred's own account.
func newServer(t *testing.T) *server {
	t.Helper()
	app := testapp.FromTemplate(t, "season", buildSeason)
	t.Cleanup(app.Cleanup)
	app.Settings().TrustedProxy.Headers = []string{"X-Real-IP"}
	audit.Register(app, audit.Config{ServiceEmail: audittest.ServiceEmail})

	s := &server{t: t, app: app, tokens: map[string]string{}}
	s.person("registrar", registrarEmail, "Emma Johnson", false, "registration.manage")
	s.person("admin", "liam.garcia@example.com", "Liam Garcia", true)
	s.superuser("service", audittest.ServiceEmail)
	s.superuser("owner", "owner@example.com")

	router, err := apis.NewRouter(app)
	must(t, err)
	RegisterRoutes(&core.ServeEvent{App: app, Router: router})
	s.mux, err = router.BuildMux()
	must(t, err)
	return s
}

// buildSeason is newServer's schema and one season: a priced summer session, a priced Family Camp weekend and a session
// with no fee. DB work only: it runs once per test binary.
func buildSeason(t *testing.T, app core.App) {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	must(t, err)
	users.Fields.Add(&core.BoolField{Name: "is_admin"}, &core.JSONField{Name: "cached_permissions"})
	must(t, app.Save(users))

	config := core.NewBaseCollection("config")
	config.Fields.Add(
		&core.TextField{Name: "category", Required: true}, &core.TextField{Name: "subcategory"},
		&core.TextField{Name: "config_key", Required: true}, &core.JSONField{Name: "value", Required: true},
		&core.JSONField{Name: "metadata"}, &core.TextField{Name: "description"},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	must(t, app.Save(config))

	sessions := core.NewBaseCollection("camp_sessions")
	sessions.Fields.Add(
		&core.NumberField{Name: "cm_id"}, &core.NumberField{Name: "year"}, &core.TextField{Name: "name"},
		&core.NumberField{Name: "price"}, &core.NumberField{Name: "family_rate_standard"},
		&core.NumberField{Name: "family_rate_infant"},
		&core.TextField{Name: "short_name"}, &core.TextField{Name: "tiny_name"}, &core.TextField{Name: "names_given_for"},
		&core.TextField{Name: "session_type"}, &core.NumberField{Name: "parent_id"}, &core.DateField{Name: "cancelled_at"},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	must(t, app.Save(sessions))
	for _, s := range []map[string]any{
		{"year": 2027, "cm_id": sessionTwo, "name": "Session 2", "price": 3000},
		{"year": 2026, "cm_id": sessionTwo, "name": "Session 2", "price": 2900}, // CampMinder reuses ids
		{"year": 2027, "cm_id": campWeekend, "name": "Family Camp 1", "family_rate_standard": 500, "family_rate_infant": 100},
		{"year": 2027, "cm_id": unpriced, "name": "Session 3"},
	} {
		rec := core.NewRecord(sessions)
		rec.Load(s)
		must(t, app.Save(rec))
	}
	audittest.CreateCollection(t, app)
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func (s *server) person(who, email, name string, isAdmin bool, perms ...string) {
	s.t.Helper()
	users, err := s.app.FindCollectionByNameOrId("users")
	must(s.t, err)
	rec := core.NewRecord(users)
	rec.SetEmail(email)
	rec.SetRandomPassword()
	rec.Load(map[string]any{"name": name, "is_admin": isAdmin, "cached_permissions": perms})
	must(s.t, s.app.Save(rec))
	s.token(who, rec)
}

func (s *server) superuser(who, email string) {
	s.t.Helper()
	col, err := s.app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	must(s.t, err)
	rec := core.NewRecord(col)
	rec.SetEmail(email)
	rec.SetRandomPassword()
	must(s.t, s.app.Save(rec))
	s.token(who, rec)
}

func (s *server) token(who string, rec *core.Record) {
	s.t.Helper()
	token, err := rec.NewAuthToken()
	must(s.t, err)
	s.tokens[who] = token
}

func (s *server) post(who, path, body string) int {
	s.t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Real-IP", "203.0.113.7")
	if who != "" {
		req.Header.Set("Authorization", s.tokens[who])
	}
	res := httptest.NewRecorder()
	s.mux.ServeHTTP(res, req)
	return res.Code
}

func (s *server) want(status int, who, path, body string) {
	s.t.Helper()
	if got := s.post(who, path, body); got != status {
		s.t.Fatalf("POST %s as %q %s = %d, want %d", path, who, body, got, status)
	}
}

func (s *server) session(year, cmID int) *core.Record {
	s.t.Helper()
	rec, err := s.app.FindFirstRecordByFilter("camp_sessions", "year = {:y} && cm_id = {:c}",
		map[string]any{"y": year, "c": cmID})
	must(s.t, err)
	return rec
}

func (s *server) wantFees(cmID int, price, standard, infant float64) {
	s.t.Helper()
	rec := s.session(2027, cmID)
	got := [3]float64{rec.GetFloat("price"), rec.GetFloat("family_rate_standard"), rec.GetFloat("family_rate_infant")}
	if want := [3]float64{price, standard, infant}; got != want {
		s.t.Errorf("session %d holds %v, want %v", cmID, got, want)
	}
}

func (s *server) deadlineRows() []*core.Record {
	s.t.Helper()
	recs, err := s.app.FindRecordsByFilter("config",
		"category = 'registration' && subcategory = '2027' && config_key = 'aid_application_deadline'", "", 0, 0)
	must(s.t, err)
	return recs
}

func (s *server) wantDeadline(want string) {
	s.t.Helper()
	got := ""
	if rows := s.deadlineRows(); len(rows) == 1 {
		must(s.t, json.Unmarshal([]byte(rows[0].GetString("value")), &got))
	}
	if got != want {
		s.t.Errorf("the deadline is %q, want %q", got, want)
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

func wantRow(t *testing.T, row *core.Record, text map[string]string, objects map[string]map[string]any) {
	t.Helper()
	for field, want := range text {
		if got := row.GetString(field); got != want {
			t.Errorf("%s = %q, want %q", field, got, want)
		}
	}
	for field, want := range objects {
		if got := audittest.JSON(t, row, field); !maps.Equal(got, want) {
			t.Errorf("%s = %v, want %v", field, got, want)
		}
	}
}

const (
	raiseSessionTwo = `{"year":2027,"by":"emma.johnson@example.com","prices":[{"cm_id":9100002,"price":3200}]}`
	moveDeadline    = `{"year":2027,"by":"emma.johnson@example.com","deadline":"2027-03-15"}`
)

// ---------------------------------------------------------------------------
// Fees
// ---------------------------------------------------------------------------

func TestAFeeSaveWritesTheFeeAndOneRowNamingThePerson(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", PricesPath, raiseSessionTwo)
	s.wantFees(sessionTwo, 3200, 0, 0)
	if got := s.session(2026, sessionTwo).GetFloat("price"); got != 2900 {
		t.Errorf("last season's fee is %v, want it untouched", got)
	}
	wantRow(t, s.logged(1)[0], map[string]string{
		"type": "settings", "action": "session_fee", "actor_kind": "user", "actor_email": registrarEmail,
		"actor_name": "Emma Johnson", "collection": "camp_sessions", "record_id": s.session(2027, sessionTwo).Id,
		"target_label": "Session 2", "fields": "price", "ip": "203.0.113.7",
	}, map[string]map[string]any{
		"before": {"price": 3000.0}, "after": {"price": 3200.0}, "detail": {"year": 2027.0},
	})
}

func TestEachChangedSessionGetsItsOwnRowAndAnUnchangedOneNone(t *testing.T) {
	s := newServer(t)
	untouched := s.session(2027, sessionTwo).GetString("updated")
	s.want(http.StatusNoContent, "service", PricesPath, `{"year":2027,"by":"emma.johnson@example.com","prices":[
		{"cm_id":9100002,"price":3000},
		{"cm_id":9100004,"family_rate_standard":550,"family_rate_infant":120},
		{"cm_id":9100005,"price":2800}]}`)
	s.wantFees(campWeekend, 0, 550, 120)
	s.wantFees(unpriced, 2800, 0, 0)
	if got := s.session(2027, sessionTwo).GetString("updated"); got != untouched {
		t.Error("a fee that did not change was written again")
	}
	byLabel := map[string]*core.Record{}
	for _, row := range s.logged(2) {
		byLabel[row.GetString("target_label")] = row
	}
	if byLabel["Family Camp 1"] == nil || byLabel["Session 3"] == nil {
		t.Fatalf("rows are for %v", byLabel)
	}
	wantRow(t, byLabel["Family Camp 1"], map[string]string{"fields": "family_rate_infant family_rate_standard"},
		map[string]map[string]any{
			"before": {"family_rate_standard": 500.0, "family_rate_infant": 100.0},
			"after":  {"family_rate_standard": 550.0, "family_rate_infant": 120.0},
		})
	// PocketBase stores a blank fee as 0; the log says blank.
	wantRow(t, byLabel["Session 3"], nil, map[string]map[string]any{"before": {"price": nil}, "after": {"price": 2800.0}})
}

func TestClearingAFeeLogsABlank(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", PricesPath,
		`{"year":2027,"by":"emma.johnson@example.com","prices":[{"cm_id":9100002,"price":null}]}`)
	s.wantFees(sessionTwo, 0, 0, 0)
	wantRow(t, s.logged(1)[0], nil, map[string]map[string]any{"before": {"price": 3000.0}, "after": {"price": nil}})
}

func TestAnUnknownSessionUndoesTheWholeSave(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusBadRequest, "service", PricesPath, `{"year":2027,"by":"emma.johnson@example.com","prices":[
		{"cm_id":9100002,"price":3200},{"cm_id":9999999,"price":100}]}`)
	s.wantFees(sessionTwo, 3000, 0, 0)
	s.logged(0)
}

// ---------------------------------------------------------------------------
// The deadline
// ---------------------------------------------------------------------------

func TestTheDeadlineIsSetMovedAndClearedEachWithOneRow(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", DeadlinePath,
		`{"year":2027,"by":"emma.johnson@example.com","deadline":"2027-03-01"}`)
	s.wantDeadline("2027-03-01")
	created := s.deadlineRows()[0]
	if got := audittest.JSON(t, created, "metadata"); got["friendly_name"] != "Aid Application Deadline" ||
		got["component_type"] != "date" || got["business_category"] != "registration" ||
		created.GetString("description") == "" {
		t.Errorf("the new row is not shaped like its siblings: %v", created.FieldsData())
	}
	s.want(http.StatusNoContent, "service", DeadlinePath, moveDeadline)
	s.want(http.StatusNoContent, "service", DeadlinePath, moveDeadline) // no change: no row
	s.wantDeadline("2027-03-15")
	s.want(http.StatusNoContent, "service", DeadlinePath,
		`{"year":2027,"by":"emma.johnson@example.com","deadline":null}`)
	s.want(http.StatusNoContent, "service", DeadlinePath,
		`{"year":2027,"by":"emma.johnson@example.com","deadline":null}`)
	if rows := s.deadlineRows(); len(rows) != 0 {
		t.Errorf("%d deadline rows after clearing, want none", len(rows))
	}

	found := map[[2]any]bool{}
	for _, row := range s.logged(3) {
		wantRow(t, row, map[string]string{
			"type": "settings", "action": "aid_deadline", "actor_email": registrarEmail, "collection": "config",
			"record_id": created.Id, "target_label": "registration.2027.aid_application_deadline", "fields": "value",
		}, map[string]map[string]any{"detail": {"year": 2027.0}})
		found[[2]any{audittest.JSON(t, row, "before")["value"], audittest.JSON(t, row, "after")["value"]}] = true
	}
	want := map[[2]any]bool{
		{nil, "2027-03-01"}: true, {"2027-03-01", "2027-03-15"}: true, {"2027-03-15", nil}: true,
	}
	if !maps.Equal(found, want) {
		t.Errorf("before and after = %v, want %v", found, want)
	}
}

// ---------------------------------------------------------------------------
// Every route
// ---------------------------------------------------------------------------

// FastAPI checks the permission, the Round 1 lock and the fee rules, so nobody may come in past it: not a registrar,
// not an admin, and not another superuser, who could name someone else as the editor.
func TestOnlyKindredsServiceMayCall(t *testing.T) {
	s := newServer(t)
	for who, status := range map[string]int{
		"": http.StatusUnauthorized, "registrar": http.StatusForbidden, "admin": http.StatusForbidden,
		"owner": http.StatusForbidden,
	} {
		s.want(status, who, PricesPath, raiseSessionTwo)
		s.want(status, who, DeadlinePath, moveDeadline)
		s.want(status, who, NamesPath, nameSessionTwo)
	}
	s.wantFees(sessionTwo, 3000, 0, 0)
	s.wantDeadline("")
	s.wantNames(sessionTwo, "", "", "")
	s.logged(0)
}

// A server with no service account named still saves: any superuser is then taken for the service.
func TestWithNoServiceAccountNamedASuperuserMayCall(t *testing.T) {
	s := newServer(t)
	audit.Register(s.app, audit.Config{})
	s.want(http.StatusForbidden, "admin", PricesPath, raiseSessionTwo)
	s.want(http.StatusNoContent, "owner", PricesPath, raiseSessionTwo)
	wantRow(t, s.logged(1)[0], map[string]string{"actor_email": registrarEmail}, nil)
}

func TestAFailedLogUndoesTheSave(t *testing.T) {
	s := newServer(t)
	s.app.OnRecordCreate(audit.CollectionName).BindFunc(func(*core.RecordEvent) error { return errors.New("disk full") })
	s.want(http.StatusInternalServerError, "service", PricesPath, raiseSessionTwo)
	s.want(http.StatusInternalServerError, "service", DeadlinePath, moveDeadline)
	s.want(http.StatusInternalServerError, "service", NamesPath, nameSessionTwo)
	s.wantNames(sessionTwo, "", "", "")
	s.wantFees(sessionTwo, 3000, 0, 0)
	s.wantDeadline("")
	s.logged(0)
}

func TestABadRequestSavesNothing(t *testing.T) {
	s := newServer(t)
	for path, bodies := range map[string][]string{
		PricesPath: {
			`{`, `{"year":2027,"prices":[{"cm_id":9100002,"price":3200}]}`, // nobody named
			`{"year":0,"by":"emma.johnson@example.com","prices":[{"cm_id":9100002,"price":3200}]}`,
			`{"year":2027,"by":"emma.johnson@example.com","prices":[{"cm_id":9100002,"price":-1}]}`,
		},
		DeadlinePath: {
			`{"year":2027,"deadline":"2027-03-15"}`,
			`{"year":2027,"by":"emma.johnson@example.com"}`, // clearing is an explicit null
			`{"year":2027,"by":"emma.johnson@example.com","deadline":"03/15/2027"}`,
			`{"year":2027,"by":"emma.johnson@example.com","deadline":""}`,
		},
		NamesPath: {
			`{"year":2027,"names":[{"cm_id":9100002,"short_name":"Session 2"}]}`,
			`{"year":0,"by":"emma.johnson@example.com","names":[{"cm_id":9100002,"short_name":"Session 2"}]}`,
		},
	} {
		for _, body := range bodies {
			s.want(http.StatusBadRequest, "service", path, body)
		}
	}
	s.wantFees(sessionTwo, 3000, 0, 0)
	s.wantDeadline("")
	s.logged(0)
}

// The API's dev bypass user has no users row; the save still goes through, under the email it gave.
func TestAPersonWithNoUserRecordIsLoggedByEmail(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", PricesPath,
		strings.Replace(raiseSessionTwo, registrarEmail, "dev@example.com", 1))
	wantRow(t, s.logged(1)[0],
		map[string]string{"actor_kind": "user", "actor_email": "dev@example.com", "actor_name": ""}, nil)
}
