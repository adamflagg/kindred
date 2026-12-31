package lineage

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

const auditPath = "/api/custom/lineage/audit"

// signInWith saves a user holding the given permissions and puts its token in headers.
func signInWith(t testing.TB, app core.App, headers map[string]string, admin bool, perms ...string) {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	if users.Fields.GetByName("is_admin") == nil {
		users.Fields.Add(&core.BoolField{Name: "is_admin"}, &core.JSONField{Name: "cached_permissions"})
		if err = app.Save(users); err != nil {
			t.Fatal(err)
		}
	}
	u := core.NewRecord(users)
	u.SetEmail("emma.johnson@example.com")
	u.SetPassword("correct-horse-battery-staple")
	u.Set("is_admin", admin)
	u.Set("cached_permissions", perms)
	if err = app.Save(u); err != nil {
		t.Fatal(err)
	}
	token, err := u.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	headers["Authorization"] = token
}

type auditScenario struct {
	signIn func(t testing.TB, app core.App, headers map[string]string)
	setup  func(t testing.TB, app core.App, season int)
	status int
	after  func(t testing.TB, res *http.Response)
}

func runAudit(t *testing.T, name string, o auditScenario) {
	season, err := primarySeasonNow()
	if err != nil {
		t.Fatal(err)
	}
	headers := map[string]string{}
	(&tests.ApiScenario{
		Name: name, Method: http.MethodGet, URL: auditPath, Headers: headers,
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			clear(headers)
			return newLineageApp(t)
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			RegisterRoutes(e)
			if o.setup != nil {
				o.setup(t, app, season)
			}
			if o.signIn != nil {
				o.signIn(t, app, headers)
			}
		},
		ExpectedStatus: o.status,
		// ApiScenario insists on a body assertion; the real ones run in AfterTestFunc.
		NotExpectedContent: []string{"\x00"},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if o.after != nil {
				o.after(t, res)
			}
		},
	}).Test(t)
}

func manager(t testing.TB, app core.App, h map[string]string) {
	signInWith(t, app, h, false, "bunking.manage")
}

func administrator(t testing.TB, app core.App, h map[string]string) {
	signInWith(t, app, h, true)
}

func TestAuditRouteRefusesAnonymous(t *testing.T) {
	runAudit(t, "anonymous", auditScenario{status: http.StatusUnauthorized})
}

// Its one reader is Admin > Sync, which is for administrators (owner ruling 309).
func TestAuditRouteRefusesEverybodyButAdministrators(t *testing.T) {
	for name, perms := range map[string][]string{
		"no role":                     nil,
		"only bunking.manage":         {"bunking.manage"},
		"only registration.manage":    {"registration.manage"},
		"only metrics.geo":            {"metrics.geo"},
		"only sheets.export":          {"sheets.export"},
		"only users.manage":           {"users.manage"},
		"only staff.hiring":           {"staff.hiring"},
		"only financial_aid.view":     {"financial_aid.view"},
		"only financial_aid.summary":  {"financial_aid.summary"},
		"only financial_aid.rules":    {"financial_aid.rules"},
		"only financial_aid.grantors": {"financial_aid.grantors"},
	} {
		runAudit(t, name, auditScenario{
			signIn: func(t testing.TB, app core.App, h map[string]string) {
				signInWith(t, app, h, false, perms...)
			},
			status: http.StatusForbidden,
			after: func(t testing.TB, res *http.Response) {
				data, err := io.ReadAll(res.Body)
				if err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(string(data), "administrator") {
					t.Errorf("%s: the refusal doesn't say who may: %s", name, data)
				}
			},
		})
	}
}

type auditBody struct {
	Loaded             bool             `json:"loaded"`
	Unreviewed         []map[string]any `json:"unreviewed"`
	LengthChanged      []map[string]any `json:"length_changed"`
	RowsWithoutSession *int             `json:"rows_without_session"`
}

func readAudit(t testing.TB, res *http.Response) (body auditBody, raw string) {
	t.Helper()
	data, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &body); err != nil {
		t.Fatalf("body %s: %v", data, err)
	}
	return body, string(data)
}

func TestAuditRouteNotLoaded(t *testing.T) {
	runAudit(t, "not loaded", auditScenario{
		signIn: administrator, status: http.StatusOK,
		after: func(t testing.TB, res *http.Response) {
			b, raw := readAudit(t, res)
			if b.Loaded || len(b.Unreviewed) != 0 || len(b.LengthChanged) != 0 {
				t.Errorf("not-loaded body = %s", raw)
			}
			if b.Unreviewed == nil || b.LengthChanged == nil {
				t.Errorf("lists must be [] not null: %s", raw)
			}
		},
	})
}

func TestAuditRouteReportsFindings(t *testing.T) {
	runAudit(t, "findings", auditScenario{
		signIn: administrator, status: http.StatusOK,
		setup: func(t testing.TB, app core.App, season int) {
			anyRow(t, app)
			seedRow(t, app, &Row{Year: season, SessionCMID: 9100050, LineageKey: "GONE:one", Role: RoleMember})
			addCampSessions(t, app,
				sess{year: season - 2, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
				sess{year: season - 1, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
				sess{year: season, cmID: 9100001, name: "Session Alpha", typ: "main", nights: 14}, // renamed + longer
				sess{year: season, cmID: 9100002, name: "Session B", typ: "main", nights: 12},     // new
			)
		},
		after: func(t testing.TB, res *http.Response) {
			b, raw := readAudit(t, res)
			if !b.Loaded || len(b.Unreviewed) != 2 || len(b.LengthChanged) != 1 {
				t.Fatalf("body = %s", raw)
			}
			first := b.Unreviewed[0]
			if first["kind"] != KindRenamed || first["name"] != "Session Alpha" || first["cm_id"].(float64) != 9100001 {
				t.Errorf("first unreviewed = %v", first)
			}
			lc := b.LengthChanged[0]
			if lc["prev_nights"].(float64) != 12 || lc["nights"].(float64) != 14 {
				t.Errorf("length change = %v", lc)
			}
			if b.RowsWithoutSession == nil || *b.RowsWithoutSession != 1 {
				t.Errorf("rows_without_session = %s", raw)
			}
			if _, leaked := first["lineage_key"]; leaked {
				t.Errorf("a file value leaked: %s", raw)
			}
		},
	})
}

func TestAuditRouteErrorIsGeneric(t *testing.T) {
	runAudit(t, "audit error", auditScenario{
		signIn: administrator, status: http.StatusInternalServerError,
		setup: func(t testing.TB, app core.App, _ int) {
			anyRow(t, app)
			// no camp_sessions collection: the audit fails
		},
		after: func(t testing.TB, res *http.Response) {
			raw, _ := io.ReadAll(res.Body)
			if len(raw) == 0 || !json.Valid(raw) {
				t.Fatalf("body %s", raw)
			}
			if strings.Contains(string(raw), "camp_sessions") {
				t.Errorf("error leaks detail: %s", raw)
			}
		},
	})
}
