package rbac

import (
	"fmt"
	"strings"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

const (
	fieldIsAdmin           = "is_admin"
	fieldCachedPermissions = "cached_permissions"
	fieldLastLogin         = "last_login"
	fieldLastSeen          = "last_seen"
)

// registerUsersWriteGuard keeps is_admin and cached_permissions (and, on update,
// last_login and last_seen) server-owned
// on every non-superuser write to users that arrives as an API request.
//
// The collection rules already refuse those writes (create only in the OAuth2
// sign-up context, update/delete superusers only -- migration 1500000181).
// This is the layer that holds if a rule is ever loosened, and it closes the
// one hole a rule cannot: OAuth2 sign-up lets the client send createData, and
// before this nothing overwrote a cached_permissions planted there.
//
// REQUEST hooks only. The model hooks (OnRecordCreate/Update/Validate) also fire
// on app.Save, which recomputeUserPermissions, the OIDC admin-sync save and
// migrations 1500000130/1500000154 all use to write these very fields.
//
// adminGroup is ADMIN_GROUP_NAME. When it is set, the OIDC admin-sync hook has
// already replaced any client-sent is_admin in createData with the IdP's
// answer, so an OAuth2 sign-up keeps is_admin; in every other case it is false.
func registerUsersWriteGuard(app core.App, adminGroup string) {
	app.OnRecordCreateRequest("users").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.HasSuperuserAuth() {
			return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
		}

		// Reserve the view-as persona namespace. OAuth2 sign-up forwards client
		// createData -- including a chosen id and email -- into this very create
		// request (apis/record_auth_with_oauth2.go), so without this a client
		// could squat a persona's deterministic id/email before any admin ever
		// previews it; every future preview of that persona would then run as
		// the squatter's real account. ensureViewAsPersona (view_as.go) verifies
		// a found row before reusing it, but reserving the namespace here means
		// there is never a squatted row to find in the first place.
		if viewAsPersonaIDPattern.MatchString(e.Record.Id) ||
			strings.HasSuffix(strings.ToLower(e.Record.Email()), "@"+viewAsPersonaEmailDomain) {
			return apis.NewBadRequestError("This id/email is reserved", nil)
		}

		// Access comes only from roles (user_roles -> recomputeUserPermissions).
		e.Record.Set(fieldCachedPermissions, []string{})

		info, err := e.RequestInfo()
		if err != nil {
			return fmt.Errorf("users create guard: read request info: %w", err)
		}
		if info.Context != core.RequestInfoContextOAuth2 || adminGroup == "" {
			e.Record.Set(fieldIsAdmin, false)
		}

		// An OAuth2 sign-up saves the email the IdP asserted, nothing else.
		// registerSignUpIdentityGuard already empties createData and refuses a
		// different email; this holds if a later hook or a PocketBase change
		// puts a client email back into the payload. No stashed email means
		// that guard never ran for this sign-up, so refuse rather than trust it.
		if info.Context == core.RequestInfoContextOAuth2 {
			idpEmail, _ := e.Get(signUpIDPEmailKey).(string)
			if idpEmail == "" || !strings.EqualFold(e.Record.Email(), idpEmail) {
				return apis.NewForbiddenError("Sign-up email must match the identity provider's.", nil)
			}
		}
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})

	app.OnRecordUpdateRequest("users").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.HasSuperuserAuth() {
			return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
		}

		// e.Record already carries the request body; Original() is what is stored.
		stored := e.Record.Original()
		e.Record.Set(fieldIsAdmin, stored.Get(fieldIsAdmin))
		e.Record.Set(fieldCachedPermissions, stored.Get(fieldCachedPermissions))
		// Sign-in timestamps are server-owned too: users.updateRule is null
		// (superusers only) since migration 1500000181, and this keeps "last
		// active" server-owned if that rule is ever loosened. The auth hooks
		// (registerLastLoginHook and registerLastSeenHook, oidc_hooks.go) write them
		// with app.Save, not a request.
		e.Record.Set(fieldLastLogin, stored.Get(fieldLastLogin))
		e.Record.Set(fieldLastSeen, stored.Get(fieldLastSeen))
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})
}
