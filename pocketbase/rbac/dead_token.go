package rbac

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/hook"
	"github.com/pocketbase/pocketbase/tools/security"
)

// deadTokenMiddlewareID names the handler so it is identifiable in the router.
const deadTokenMiddlewareID = "kindredDeadToken"

// deadTokenMiddleware answers 401 to a request whose token signs nobody in.
//
// PocketBase's loadAuthToken only logs a token it cannot load and serves the
// request as a guest's, so a list comes back 200 with no rows and a page says
// there is nothing there. Someone signed out centrally (oidclogout rotates
// their tokenKey) then reads missing data until the token would have run out
// by itself. A 401 sends the browser to sign in (pb.afterSend in
// frontend/src/lib/pocketbase.ts) and the API's superuser client to sign in
// again (api/services/pb_superuser_client.py).
//
// It runs right after loadAuthToken, as viewAsMiddleware does. A request with
// no token is still a guest's.
func deadTokenMiddleware() *hook.Handler[*core.RequestEvent] {
	return &hook.Handler[*core.RequestEvent]{
		Id:       deadTokenMiddlewareID,
		Priority: apis.DefaultLoadAuthTokenMiddlewarePriority + 1,
		Func: func(e *core.RequestEvent) error {
			token := bearerToken(e.Request.Header.Get("Authorization"))
			if e.Auth != nil || token == "" || answersDeadTokens(e.Request.URL.Path) {
				return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
			}
			// loadAuthToken drops its error, and a database that could not answer
			// says nothing about the token: ask again before signing anyone out.
			record, err := e.App.FindAuthRecordByToken(token, core.TokenTypeAuth)
			if err == nil {
				e.Auth = record
				return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
			}
			if lookupErr := tokenOwnerLookupError(e.App, token); lookupErr != nil {
				return apis.NewApiError(http.StatusServiceUnavailable, "Could not check your sign-in. Please try again.", lookupErr)
			}
			return e.UnauthorizedError("Your sign-in has ended. Please sign in again.", err)
		},
	}
}

// bearerToken is PocketBase's own reading of the header (the Bearer prefix is
// optional), except that a bare "Bearer" is no token.
func bearerToken(header string) string {
	header = strings.TrimSpace(header)
	if strings.EqualFold(header, "Bearer") {
		return ""
	}
	if len(header) > 7 && strings.EqualFold(header[:7], "Bearer ") {
		return strings.TrimSpace(header[7:])
	}
	return header
}

// answersDeadTokens reports whether path keeps PocketBase's own answer to a
// token that signs nobody in: everything outside the API, and in it
//   - signing in, where a dead token is replaced;
//   - the live-update connection, which the sign-in popup subscribes through
//     with whatever token the browser still holds;
//   - health checks and file links.
func answersDeadTokens(path string) bool {
	if !strings.HasPrefix(path, "/api/") || path == "/api/health" || path == "/api/realtime" ||
		strings.HasPrefix(path, "/api/files/") {
		return true
	}
	rest, ok := strings.CutPrefix(path, "/api/collections/")
	if !ok {
		return false
	}
	// {collection}/{auth-*, request-*, confirm-*}; a record route's is "records".
	_, action, _ := strings.Cut(rest, "/")
	return strings.HasPrefix(action, "auth-") || strings.HasPrefix(action, "request-") ||
		strings.HasPrefix(action, "confirm-")
}

// tokenOwnerLookupError is the database's error when it could not look the
// token's owner up, and nil when it could: the token itself is then at fault
// (malformed, out of date, signed with a replaced key, or its owner is gone).
func tokenOwnerLookupError(app core.App, token string) error {
	claims, err := security.ParseUnverifiedJWT(token)
	if err != nil {
		return nil //nolint:nilerr // a token that does not parse, or is out of date, is dead
	}
	id, _ := claims[core.TokenClaimId].(string)
	collectionID, _ := claims[core.TokenClaimCollectionId].(string)
	if _, err := app.FindRecordById(collectionID, id); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err //nolint:wrapcheck // only logged, behind the 503
	}
	return nil
}
