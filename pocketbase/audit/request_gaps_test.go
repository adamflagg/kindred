package audit_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/audit"
	"github.com/camp/kindred/pocketbase/audit/audittest"
)

// The proxy in front of PocketBase sets X-Real-IP; these addresses are documentation ranges (RFC 5737).
const (
	proxyIP  = "198.51.100.20"
	callerIP = "203.0.113.77"
)

// newProxiedApp is newApp seeded, with batch on and X-Real-IP trusted, as the checked-in migrations configure
// production (1500000195 batch, 1500000207 trusted proxy).
func newProxiedApp(t testing.TB) (app *tests.TestApp, people map[string]*core.Record) {
	t.Helper()
	app = newApp(t)
	people = seed(t, app)
	settings := app.Settings()
	settings.Batch.Enabled = true
	settings.Batch.MaxRequests = 50
	settings.Batch.Timeout = 10
	settings.TrustedProxy.Headers = []string{"X-Real-IP"}
	mustSave(t, app, settings)
	return app, people
}

// TestBatchSubRequestsCannotChooseTheLoggedAddress: a batch sub-request's own headers must not decide the address
// the audit log records. It is always the outer request's, which the proxy set.
func TestBatchSubRequestsCannotChooseTheLoggedAddress(t *testing.T) {
	headers := map[string]string{}
	var people map[string]*core.Record
	factory := func(t testing.TB) *tests.TestApp {
		clear(headers)
		app, p := newProxiedApp(t)
		people = p
		return app
	}
	asAdminBehindProxy := func(t testing.TB, _ *tests.TestApp, _ *core.ServeEvent) {
		authAs(t, headers, people["admin"])
		headers["X-Real-IP"] = proxyIP
	}
	loggedFromProxy := func(t testing.TB, app *tests.TestApp, _ *http.Response) {
		expect(t, onlyRow(t, app, audit.TypeRoles), map[string]string{"ip": proxyIP, "actor_email": adminEmail})
	}
	batchWithHeader := func(name string) string {
		sub := ""
		if name != "" {
			sub = `"headers":{"` + name + `":"` + callerIP + `"},`
		}
		return `{"requests":[{"method":"POST","url":"/api/collections/roles/records",` + sub +
			`"body":{"name":"Finance","permissions":["financial_aid.view"]}}]}`
	}

	spellings := []string{"X-Real-IP", "x-real-ip", "X-REAL-IP"}
	scenarios := make([]tests.ApiScenario, 0, 2+len(spellings))
	scenarios = append(scenarios,
		tests.ApiScenario{
			Name: "a direct write records the proxy-set address", Method: http.MethodPost,
			URL: "/api/collections/roles/records", Body: strings.NewReader(`{"name":"Finance"}`),
			TestAppFactory: factory, BeforeTestFunc: asAdminBehindProxy, Headers: headers,
			ExpectedStatus: 200, ExpectedContent: []string{`"name":"Finance"`}, AfterTestFunc: loggedFromProxy,
		},
		tests.ApiScenario{
			Name: "a batch with no sub-request header records the proxy-set address", Method: http.MethodPost,
			URL: "/api/batch", Body: strings.NewReader(batchWithHeader("")),
			TestAppFactory: factory, BeforeTestFunc: asAdminBehindProxy, Headers: headers,
			ExpectedStatus: 200, ExpectedContent: []string{`"status":200`}, AfterTestFunc: loggedFromProxy,
		},
	)
	for _, spelling := range spellings {
		scenarios = append(scenarios, tests.ApiScenario{
			Name: "a batch sub-request " + spelling + " header is ignored", Method: http.MethodPost,
			URL: "/api/batch", Body: strings.NewReader(batchWithHeader(spelling)),
			TestAppFactory: factory, BeforeTestFunc: asAdminBehindProxy, Headers: headers,
			ExpectedStatus: 200, ExpectedContent: []string{`"status":200`}, AfterTestFunc: loggedFromProxy,
		})
	}
	for _, s := range scenarios {
		s.Test(t)
	}
}

// TestTruncatingACollectionIsAudited: emptying a collection through PocketBase's truncate route writes one PB Admin
// row that names the collection and how many records went, in the same transaction as the truncate.
func TestTruncatingACollectionIsAudited(t *testing.T) {
	headers := map[string]string{}
	var people map[string]*core.Record
	factory := func(t testing.TB) *tests.TestApp {
		clear(headers)
		app, p := newProxiedApp(t)
		people = p
		return app
	}
	as := func(who string) func(testing.TB, *tests.TestApp, *core.ServeEvent) {
		return func(t testing.TB, _ *tests.TestApp, _ *core.ServeEvent) {
			authAs(t, headers, people[who])
			headers["X-Real-IP"] = proxyIP
		}
	}
	configRows := func(t testing.TB, app core.App, want int) {
		t.Helper()
		if n, err := app.CountRecords("config"); err != nil || int(n) != want {
			t.Errorf("config rows = %d (err %v), want %d", n, err, want)
		}
	}

	scenarios := []tests.ApiScenario{
		{
			Name: "the owner's superuser truncating config writes one row", Method: http.MethodDelete,
			URL:            "/api/collections/config/truncate",
			TestAppFactory: factory, BeforeTestFunc: as("owner"), Headers: headers, ExpectedStatus: 204,
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				configRows(t, app, 0)
				row := onlyRow(t, app, audit.TypePBAdmin)
				expect(t, row, map[string]string{
					"action": audit.ActionDelete, "actor_kind": audit.ActorSuperuser, "actor_email": ownerEmail,
					"collection": "config", "ip": proxyIP,
				})
				detail := audittest.JSON(t, row, "detail")
				if detail["operation"] != "truncate" || detail["records"] != float64(1) {
					t.Errorf("detail = %v, want operation truncate and records 1", detail)
				}
			},
		},
		{
			Name: "the service account's truncate is not logged", Method: http.MethodDelete,
			URL:            "/api/collections/config/truncate",
			TestAppFactory: factory, BeforeTestFunc: as("service"), Headers: headers, ExpectedStatus: 204,
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				configRows(t, app, 0)
				expectNoRows(t, app)
			},
		},
		{
			Name: "truncating the audit log itself is refused and leaves no row", Method: http.MethodDelete,
			URL:            "/api/collections/" + audit.CollectionName + "/truncate",
			TestAppFactory: factory, BeforeTestFunc: as("owner"), Headers: headers,
			ExpectedStatus: 400, ExpectedContent: []string{`"message"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) { expectNoRows(t, app) },
		},
		{
			Name: "a trailing slash reaches no truncate", Method: http.MethodDelete,
			URL:            "/api/collections/config/truncate/",
			TestAppFactory: factory, BeforeTestFunc: as("owner"), Headers: headers,
			ExpectedStatus: 404, ExpectedContent: []string{`"message"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				configRows(t, app, 1)
				expectNoRows(t, app)
			},
		},
		{
			Name: "an app admin is refused and nothing is logged", Method: http.MethodDelete,
			URL:            "/api/collections/config/truncate",
			TestAppFactory: factory, BeforeTestFunc: as("admin"), Headers: headers,
			ExpectedStatus: 403, ExpectedContent: []string{`"message"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				configRows(t, app, 1)
				expectNoRows(t, app)
			},
		},
	}
	for _, s := range scenarios {
		s.Test(t)
	}
}
