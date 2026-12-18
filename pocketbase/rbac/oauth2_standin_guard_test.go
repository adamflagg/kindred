package rbac

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/auth"
)

// TestOAuth2SignInRefusesStandInRows: a preview stand-in row is never a
// sign-in target, whatever address the identity provider asserts, and the
// refusal leaves the row usable for the next preview.
func TestOAuth2SignInRefusesStandInRows(t *testing.T) {
	factory := func(t testing.TB) *tests.TestApp { return newAuthTestApp(t, testAdminGroup) }
	perms := []string{"bunking.manage"}
	standInEmail := viewAsPersonaID(perms) + "@" + viewAsPersonaEmailDomain

	scenarios := []tests.ApiScenario{
		{
			Name:           "sign-in whose email matches a stand-in row is refused and links nothing",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				if _, err := ensureViewAsPersona(app, perms); err != nil {
					t.Fatalf("ensureViewAsPersona: %v", err)
				}
				useMockIDP(t, &auth.AuthUser{Id: "idp-standin", Email: standInEmail, Name: "Noah Kim"})
			},
			ExpectedStatus:     http.StatusForbidden,
			NotExpectedContent: []string{`"token"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				assertNoExternalAuth(t, app, "idp-standin")
				row, err := app.FindRecordById("users", viewAsPersonaID(perms))
				if err != nil {
					t.Fatalf("stand-in row: %v", err)
				}
				if err := verifyViewAsPersona(app, row, perms); err != nil {
					t.Errorf("stand-in no longer usable for a preview: %v", err)
				}
				if _, err := ensureViewAsPersona(app, perms); err != nil {
					t.Errorf("next preview failed: %v", err)
				}
			},
		},
		{
			Name:           "sign-in by an identity already linked to a stand-in row is refused",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				row, err := ensureViewAsPersona(app, perms)
				if err != nil {
					t.Fatalf("ensureViewAsPersona: %v", err)
				}
				link := core.NewExternalAuth(app)
				link.SetCollectionRef(row.Collection().Id)
				link.SetRecordRef(row.Id)
				link.SetProvider(testOAuth2Provider)
				link.SetProviderId("idp-linked")
				mustSave(t, app, link)
				useMockIDP(t, &auth.AuthUser{Id: "idp-linked", Email: "someone@example.com", Name: "Noah Kim"})
			},
			ExpectedStatus:     http.StatusForbidden,
			NotExpectedContent: []string{`"token"`},
		},
		{
			Name:           "sign-in to a row with a stand-in id and an ordinary email is refused",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				u := createUserWithID(t, app, "va0123456789abc", "plain@example.com", false, perms)
				u.SetVerified(true)
				mustSave(t, app, u)
				useMockIDP(t, &auth.AuthUser{Id: "idp-idshape", Email: "plain@example.com", Name: "Noah Kim"})
			},
			ExpectedStatus:     http.StatusForbidden,
			NotExpectedContent: []string{`"token"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				assertNoExternalAuth(t, app, "idp-idshape")
			},
		},
		{
			Name:           "a normal staff sign-in still works while a stand-in exists",
			Method:         http.MethodPost,
			URL:            "/api/collections/users/auth-with-oauth2",
			Body:           oauth2Body(""),
			TestAppFactory: factory,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				if _, err := ensureViewAsPersona(app, perms); err != nil {
					t.Fatalf("ensureViewAsPersona: %v", err)
				}
				useMockIDP(t, &auth.AuthUser{Id: "idp-staff", Email: "staff@example.com", Name: "Olivia Chen"})
			},
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: []string{`"token"`, `"email":"staff@example.com"`},
		},
	}

	for _, scenario := range scenarios {
		scenario.Test(t)
	}
}
