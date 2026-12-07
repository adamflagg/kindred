package rbac

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/auth"
	"github.com/pocketbase/pocketbase/tools/hook"
)

// oauth2Body is an auth-with-oauth2 request carrying createData (raw JSON
// object, or "" for none).
func oauth2Body(createData string) *strings.Reader {
	body := `{"provider":"` + testOAuth2Provider + `","code":"123","redirectURL":"https://example.com"`
	if createData != "" {
		body += `,"createData":` + createData
	}
	return strings.NewReader(body + "}")
}

// externalAuthIDs lists the IdP subjects linked to the users row with email.
func externalAuthIDs(t testing.TB, app core.App, email string) []string {
	t.Helper()
	u := findUser(t, app, email)
	links, err := app.FindAllExternalAuthsByRecord(u)
	if err != nil {
		t.Fatalf("external auths for %s: %v", email, err)
	}
	ids := make([]string, 0, len(links))
	for _, l := range links {
		ids = append(ids, l.ProviderId())
	}
	slices.Sort(ids)
	return ids
}

func assertNoExternalAuth(t testing.TB, app core.App, providerID string) {
	t.Helper()
	if l, err := app.FindFirstExternalAuthByExpr(dbx.HashExp{"providerId": providerID}); err == nil && l != nil {
		t.Fatalf("IdP subject %s is linked to users row %s, want no link", providerID, l.RecordRef())
	}
}

// linkUnverified creates a users row that a pre-fix sign-up could leave behind:
// unverified, with an email the linked IdP subject never asserted.
func linkUnverified(t testing.TB, app core.App, email, providerID string) *core.Record {
	t.Helper()
	u := createUser(t, app, email, false, []string{"bunking.manage"})
	link := core.NewExternalAuth(app)
	link.SetCollectionRef(u.Collection().Id)
	link.SetRecordRef(u.Id)
	link.SetProvider(testOAuth2Provider)
	link.SetProviderId(providerID)
	mustSave(t, app, link)
	return u
}

// TestOAuth2SignUpIdentityIsTheIdPs: the users row a first OAuth2 sign-in
// creates carries the email the IdP asserted for that subject and the IdP's
// name. A client-supplied email that differs is refused; a client-supplied
// name is overwritten. Roles are granted to that row by email and name, so a
// client must not be able to choose them.
func TestOAuth2SignUpIdentityIsTheIdPs(t *testing.T) {
	factory := func(t testing.TB) *tests.TestApp { return newAuthTestApp(t, testAdminGroup) }
	attacker := &auth.AuthUser{
		Id: "idp-attacker", Email: "attacker@example.com", Name: "Liam Garcia",
		RawUser: map[string]any{"groups": []any{"staff"}},
	}

	scenarios := []tests.ApiScenario{
		{
			Name:           "control: sign-up without createData takes the IdP email and name, verified",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, _ *tests.TestApp, _ *core.ServeEvent) {
				useMockIDP(t, &auth.AuthUser{Id: "idp-control", Email: "control@example.com", Name: "Olivia Chen"})
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{`"isNew":true`, `"email":"control@example.com"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				u := findUser(t, app, "control@example.com")
				if !u.Verified() {
					t.Error("verified = false, want true")
				}
				if got := u.GetString("name"); got != "Olivia Chen" {
					t.Errorf("name = %q, want the IdP's", got)
				}
				if got := externalAuthIDs(t, app, "control@example.com"); !slices.Equal(got, []string{"idp-control"}) {
					t.Errorf("links = %v, want [idp-control]", got)
				}
			},
		},
		{
			Name:           "sign-up whose createData email differs from the IdP's is refused",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(`{"email":"newhire@example.com","name":"Emma Johnson"}`),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, _ *tests.TestApp, _ *core.ServeEvent) {
				useMockIDP(t, attacker)
			},
			ExpectedStatus:     http.StatusForbidden,
			NotExpectedContent: []string{`"token"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				assertNoUser(t, app, "newhire@example.com")
				assertNoUser(t, app, "attacker@example.com")
				assertNoExternalAuth(t, app, "idp-attacker")
			},
		},
		{
			Name:           "sign-up createData name is overwritten by the IdP's; same email in another case is accepted",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(`{"email":"Attacker@Example.com","name":"Emma Johnson"}`),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, _ *tests.TestApp, _ *core.ServeEvent) {
				useMockIDP(t, attacker)
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{`"isNew":true`, `"email":"attacker@example.com"`, `"name":"Liam Garcia"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				u := findUser(t, app, "attacker@example.com")
				if got := u.Email(); got != "attacker@example.com" {
					t.Errorf("email = %q, want the IdP's exact address", got)
				}
				if got := u.GetString("name"); got != "Liam Garcia" {
					t.Errorf("name = %q, want the IdP's", got)
				}
				if !u.Verified() {
					t.Error("verified = false, want true")
				}
			},
		},
		{
			Name:           "sign-up createData cannot choose the record id",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(`{"id":"chosenid0000001"}`),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, _ *tests.TestApp, _ *core.ServeEvent) {
				useMockIDP(t, attacker)
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{`"isNew":true`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				if u := findUser(t, app, "attacker@example.com"); u.Id == "chosenid0000001" {
					t.Error("the client chose the new row's id")
				}
			},
		},
		{
			Name:           "sign-up without an IdP-asserted email is refused",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(`{"email":"newhire@example.com"}`),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, _ *tests.TestApp, _ *core.ServeEvent) {
				useMockIDP(t, &auth.AuthUser{Id: "idp-noemail", Name: "Noah Kim"})
			},
			ExpectedStatus:     http.StatusForbidden,
			NotExpectedContent: []string{`"token"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				assertNoUser(t, app, "newhire@example.com")
				assertNoExternalAuth(t, app, "idp-noemail")
			},
		},
		{
			// Defense in depth: a later hook (or a PocketBase change) that puts a
			// client email back into the create payload still cannot save a row
			// under an address the IdP did not assert.
			Name:           "users create guard refuses an OAuth2 create whose email is not the IdP's",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				useMockIDP(t, attacker)
				app.OnRecordAuthWithOAuth2Request("users").Bind(&hook.Handler[*core.RecordAuthWithOAuth2RequestEvent]{
					Priority: 100, // after every Kindred sign-in hook
					Func: func(e *core.RecordAuthWithOAuth2RequestEvent) error {
						if e.IsNewRecord {
							if e.CreateData == nil {
								e.CreateData = map[string]any{}
							}
							e.CreateData["email"] = "newhire@example.com"
						}
						return e.Next()
					},
				})
			},
			ExpectedStatus:     http.StatusForbidden,
			NotExpectedContent: []string{`"token"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				assertNoUser(t, app, "newhire@example.com")
				assertNoExternalAuth(t, app, "idp-attacker")
			},
		},
		{
			// A row left behind by a pre-fix sign-up: unverified, under an address
			// its linked subject never asserted. Its subject signing in again must
			// not get a token for it.
			Name:           "sign-in to an unverified row whose email is not the IdP's is refused",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				linkUnverified(t, app, "newhire@example.com", "idp-attacker")
				useMockIDP(t, attacker)
			},
			ExpectedStatus:     http.StatusForbidden,
			NotExpectedContent: []string{`"token"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				// Refused before PocketBase's link cleanup or verify path runs:
				// the row is left exactly as it was.
				if findUser(t, app, "newhire@example.com").Verified() {
					t.Error("verified = true, want the refused row left unverified")
				}
				if got := externalAuthIDs(t, app, "newhire@example.com"); !slices.Equal(got, []string{"idp-attacker"}) {
					t.Errorf("links = %v, want [idp-attacker] left untouched", got)
				}
				assertNoUser(t, app, "attacker@example.com")
			},
		},
		{
			// The address owner's own sign-in still claims the row: PocketBase
			// matches it by email, verifies it and drops the other link.
			Name:           "the address owner still claims an unverified row by email",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				linkUnverified(t, app, "newhire@example.com", "idp-attacker")
				useMockIDP(t, &auth.AuthUser{Id: "idp-newhire", Email: "newhire@example.com", Name: "Emma Johnson"})
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{`"isNew":false`, `"email":"newhire@example.com"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				if !findUser(t, app, "newhire@example.com").Verified() {
					t.Error("verified = false, want true")
				}
				if got := externalAuthIDs(t, app, "newhire@example.com"); !slices.Equal(got, []string{"idp-newhire"}) {
					t.Errorf("links = %v, want [idp-newhire]", got)
				}
			},
		},
		{
			// A verified account whose address later changed at the IdP keeps
			// signing in: only unverified rows are held to the IdP's email.
			Name:           "a verified row still signs in after the IdP email changed",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				u := linkUnverified(t, app, "director@example.com", "idp-director")
				u.SetVerified(true)
				mustSave(t, app, u)
				useMockIDP(t, &auth.AuthUser{Id: "idp-director", Email: "director.new@example.com"})
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{`"isNew":false`, `"email":"director@example.com"`},
		},
	}

	for _, scenario := range scenarios {
		scenario.Test(t)
	}
}
