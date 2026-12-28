package rbac

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/security"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	deadTokenUsersList = "/api/collections/users/records"
	deadTokenPublic    = "/api/collections/open_rows/records"
)

// newDeadTokenApp is newAuthTestApp plus a collection anyone may read and write, with a file on
// its one row: the case where a guest's answer looks most like a real one.
func newDeadTokenApp(t testing.TB) (app *tests.TestApp, row *core.Record) {
	t.Helper()
	app = newAuthTestApp(t, testAdminGroup)
	t.Cleanup(app.Cleanup)
	open := core.NewBaseCollection("open_rows")
	open.Fields.Add(&core.TextField{Name: "label"}, &core.FileField{Name: "doc", MaxSelect: 1})
	open.ListRule = types.Pointer("")
	open.CreateRule = types.Pointer("")
	open.UpdateRule = types.Pointer("")
	open.DeleteRule = types.Pointer("")
	mustSave(t, app, open)
	file, err := filesystem.NewFileFromBytes([]byte("hello"), "note.txt")
	if err != nil {
		t.Fatalf("file: %v", err)
	}
	row = core.NewRecord(open)
	row.Set("label", "before")
	row.Set("doc", file)
	mustSave(t, app, row)
	return app, row
}

func authTokenFor(t testing.TB, rec *core.Record) string {
	t.Helper()
	token, err := rec.NewAuthToken()
	if err != nil {
		t.Fatalf("auth token: %v", err)
	}
	return token
}

// revokedTokenFor is a token whose owner was signed out centrally: well formed and in date, but
// signed with the key oidclogout has since replaced.
func revokedTokenFor(t testing.TB, app core.App, rec *core.Record) string {
	t.Helper()
	token := authTokenFor(t, rec)
	rec.RefreshTokenKey()
	mustSave(t, app, rec)
	return token
}

// TestDeadTokenIsRefused: PocketBase serves a token it cannot load as a guest's request, so a
// list the guest may not see comes back 200 and empty. Every such token is a 401 instead.
func TestDeadTokenIsRefused(t *testing.T) {
	app, row := newDeadTokenApp(t)
	mux := bootedMux(t, app)

	expiredOwner := createUser(t, app, "expired@example.com", false, nil)
	expired, err := security.NewJWT(map[string]any{
		core.TokenClaimType:         core.TokenTypeAuth,
		core.TokenClaimId:           expiredOwner.Id,
		core.TokenClaimCollectionId: expiredOwner.Collection().Id,
	}, expiredOwner.TokenKey()+expiredOwner.Collection().AuthToken.Secret, -time.Minute)
	if err != nil {
		t.Fatalf("expired token: %v", err)
	}
	deleted := createUser(t, app, "deleted@example.com", false, nil)
	deletedToken := authTokenFor(t, deleted)
	if deleteErr := app.Delete(deleted); deleteErr != nil {
		t.Fatalf("delete user: %v", deleteErr)
	}
	fileToken, err := createUser(t, app, "file@example.com", false, nil).NewFileToken()
	if err != nil {
		t.Fatalf("file token: %v", err)
	}
	revoked := revokedTokenFor(t, app, createUser(t, app, "revoked@example.com", true, nil))
	signInFor := func(id, collectionID, key string) string {
		signed, jwtErr := security.NewJWT(map[string]any{
			core.TokenClaimType:         core.TokenTypeAuth,
			core.TokenClaimId:           id,
			core.TokenClaimCollectionId: collectionID,
		}, key, time.Hour)
		if jwtErr != nil {
			t.Fatalf("made-up token: %v", jwtErr)
		}
		return signed
	}

	for name, token := range map[string]string{
		"ran out":                       expired,
		"revoked":                       revoked,
		"revoked, with Bearer":          "Bearer " + revoked,
		"of a deleted user":             deletedToken,
		"revoked superuser":             revokedTokenFor(t, app, createSuperuser(t, app)),
		"a file token, not a sign-in":   fileToken,
		"not a PocketBase token at all": "nonsense",
		"naming no collection we have":  signInFor(row.Id, "pbc_nowhere", "x"),
		"naming a row that is no user":  signInFor(row.Id, row.Collection().Id, ""),
		"naming nobody":                 signInFor("", "", "x"),
	} {
		if got := bootedRequest(mux, http.MethodGet, deadTokenUsersList, token, "", ""); got.Code != http.StatusUnauthorized {
			t.Errorf("list with a token %s = %d, want 401 (body %s)", name, got.Code, got.Body)
		}
	}

	const jsonType = "application/json"
	one := deadTokenPublic + "/" + row.Id
	for _, req := range []struct{ method, path, body string }{
		{http.MethodGet, deadTokenPublic, ""},
		{http.MethodPost, deadTokenPublic, `{"label":"planted"}`},
		{http.MethodPatch, one, `{"label":"after"}`},
		{http.MethodDelete, one, ""},
	} {
		got := bootedRequest(mux, req.method, req.path, revoked, jsonType, req.body)
		if got.Code != http.StatusUnauthorized {
			t.Errorf("%s %s with a revoked token = %d, want 401 (body %s)", req.method, req.path, got.Code, got.Body)
		}
	}
	rows, err := app.FindAllRecords("open_rows")
	if err != nil {
		t.Fatalf("find rows: %v", err)
	}
	if len(rows) != 1 || rows[0].GetString("label") != "before" {
		t.Errorf("a refused write landed: %d rows", len(rows))
	}
}

// TestDeadTokenCheckLeavesTheRestAlone: nobody signed in properly is turned away, no token at all
// is still a guest, and the routes a dead token must not block still answer as before.
func TestDeadTokenCheckLeavesTheRestAlone(t *testing.T) {
	app, row := newDeadTokenApp(t)
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.GET("/page", func(e *core.RequestEvent) error { return e.String(http.StatusOK, "page") })
		return se.Next()
	})
	mux := bootedMux(t, app)
	user := authTokenFor(t, createUser(t, app, "live@example.com", false, nil))
	superuser := createSuperuser(t, app)
	dead := revokedTokenFor(t, app, createUser(t, app, "revoked@example.com", false, nil))

	for _, tc := range []struct {
		name, method, path, token, want string
		status                          int
	}{
		{"a live user", http.MethodGet, deadTokenUsersList, user, "live@example.com", http.StatusOK},
		{"a live user with Bearer", http.MethodGet, deadTokenUsersList, "Bearer " + user,
			"live@example.com", http.StatusOK},
		{"a live superuser", http.MethodGet, deadTokenUsersList, authTokenFor(t, superuser),
			"live@example.com", http.StatusOK},
		{"no token", http.MethodGet, deadTokenUsersList, "", `"totalItems":0`, http.StatusOK},
		{"an empty Bearer", http.MethodGet, deadTokenPublic, "Bearer ", `"totalItems":1`, http.StatusOK},
		{"dead: sign-in methods", http.MethodGet, "/api/collections/users/auth-methods", dead, "oauth2", http.StatusOK},
		{"dead: password sign-in", http.MethodPost, "/api/collections/_superusers/auth-with-password", dead,
			"identity", http.StatusBadRequest},
		{"dead: password reset", http.MethodPost, "/api/collections/_superusers/request-password-reset", dead,
			"email", http.StatusBadRequest},
		{"dead: health", http.MethodGet, "/api/health", dead, "healthy", http.StatusOK},
		{"dead: a file link", http.MethodGet, "/api/files/open_rows/" + row.Id + "/" + row.GetString("doc"), dead,
			"hello", http.StatusOK},
		{"dead: outside the API", http.MethodGet, "/page", dead, "page", http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := bootedRequest(mux, tc.method, tc.path, tc.token, "application/json", "{}")
			if got.Code != tc.status || !strings.Contains(got.Body.String(), tc.want) {
				t.Errorf("%s %s = %d %s, want %d with %q", tc.method, tc.path, got.Code, got.Body, tc.status, tc.want)
			}
		})
	}
}

// TestDeadTokenCanStillOpenTheSignInPopup: signing in subscribes to @oauth2 over the live-update
// connection, and the browser sends whatever token it still holds. A 401 there would lock out the
// very person who has to sign in again.
func TestDeadTokenCanStillOpenTheSignInPopup(t *testing.T) {
	app, _ := newDeadTokenApp(t)
	srv := httptest.NewServer(bootedMux(t, app))
	t.Cleanup(srv.Close)
	dead := revokedTokenFor(t, app, createUser(t, app, "revoked@example.com", false, nil))

	headers := map[string]string{"Authorization": dead}
	conn := openRealtime(t, srv.URL, headers)
	resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"@oauth2"}, headers)
	if resp.StatusCode != http.StatusNoContent {
		t.Errorf("subscribe to @oauth2 with a dead token = %d, want 204", resp.StatusCode)
	}
}

// TestFailedLookupIsNotADeadToken: a database that could not answer says nothing about the token,
// so it must not sign a properly signed-in person out.
func TestFailedLookupIsNotADeadToken(t *testing.T) {
	app, _ := newDeadTokenApp(t)
	mux := bootedMux(t, app)
	token := authTokenFor(t, createUser(t, app, "live@example.com", false, nil))
	if _, err := app.DB().NewQuery("ALTER TABLE users RENAME TO users_away").Execute(); err != nil {
		t.Fatalf("rename users: %v", err)
	}
	got := bootedRequest(mux, http.MethodGet, deadTokenPublic, token, "", "")
	if got.Code != http.StatusServiceUnavailable {
		t.Errorf("list while the lookup fails = %d, want 503 (body %s)", got.Code, got.Body)
	}
}

// blinkingApp cannot look a token up, though the token's owner can be read: a database that
// failed PocketBase and the second try, and is back.
type blinkingApp struct{ core.App }

func (blinkingApp) FindAuthRecordByToken(string, ...string) (*core.Record, error) {
	return nil, errors.New("database is locked")
}

// TestALiveTokenIsNeverADeadOne: what decides is the token itself, not how a lookup went.
func TestALiveTokenIsNeverADeadOne(t *testing.T) {
	app, _ := newDeadTokenApp(t)
	user := createUser(t, app, "live@example.com", false, nil)
	req := httptest.NewRequest(http.MethodGet, deadTokenUsersList, http.NoBody)
	req.Header.Set("Authorization", authTokenFor(t, user))
	e := &core.RequestEvent{App: blinkingApp{app}}
	e.Request = req
	e.Response = httptest.NewRecorder()

	if err := deadTokenMiddleware().Func(e); err != nil {
		t.Fatalf("a live token was refused: %v", err)
	}
	if e.Auth == nil || e.Auth.Id != user.Id {
		t.Errorf("signed in as %v, want the token's owner", e.Auth)
	}
}
