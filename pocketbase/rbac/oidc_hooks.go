package rbac

import (
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/auth"
	"github.com/pocketbase/pocketbase/tools/hook"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/audit"
)

// hasGroup checks if a specific group name is present in the OIDC RawUser claims.
// Returns false if groups claim is missing, nil, non-slice, or group name is empty.
func hasGroup(rawUser map[string]any, group string) bool {
	if group == "" || rawUser == nil {
		return false
	}

	groupsRaw, ok := rawUser["groups"]
	if !ok || groupsRaw == nil {
		return false
	}

	groups, ok := groupsRaw.([]any)
	if !ok {
		return false
	}

	for _, g := range groups {
		if s, ok := g.(string); ok && s == group {
			return true
		}
	}
	return false
}

// buildLastLoginTimestamp returns the current UTC time formatted for PocketBase date fields.
func buildLastLoginTimestamp() string {
	return time.Now().UTC().Format("2006-01-02 15:04:05.000Z")
}

// signUpIDPEmailKey carries the IdP-asserted email from the OAuth2 request to
// the users create request PocketBase issues for a sign-up. That internal
// request copies the parent request's store (apis/batch.go
// processInternalRequest), so registerUsersWriteGuard can read it there.
const signUpIDPEmailKey = "kindredSignUpIdPEmail"

// signUpIdentityGuardPriority runs registerSignUpIdentityGuard ahead of the
// admin-sync and last-login hooks (default priority 0), which then add their
// own server-owned fields to the CreateData this guard has emptied. The audit
// log's sign-in hook (-1000) still wraps it.
const signUpIdentityGuardPriority = -100

// registerSignUpIdentityGuard makes an account's identity the IdP's, not the
// client's. Roles are granted to a users row by its email and name, FastAPI
// looks permissions up by that email, and the audit log records actions under
// it, so a client must not choose either.
//
// PocketBase builds a sign-up from the client's createData and falls back to
// the IdP's email and name only when the client sent none
// (apis/record_auth_with_oauth2.go oauth2Submit). So on a new account:
//
//   - No IdP-asserted email: refused. There is nothing to bind the row to.
//   - A createData email that is not the IdP's: refused. An email is an
//     identity claim; quietly swapping in the IdP's would hide a forged request.
//   - Everything else in createData (name, id, avatar, ...) is dropped, so
//     PocketBase fills email and the mapped name from the IdP. A display name
//     is not a lookup key, so overwriting it keeps sign-up working. The
//     frontend never sends createData, so nothing legitimate depends on it.
//
// A sign-in that resolves to a view-as stand-in row is refused whatever email
// the IdP asserts: a stand-in is only ever reached through the preview
// middleware, never by signing in, and no identity may be linked to it.
//
// A sign-in to an existing UNverified row whose email is not the IdP's is
// refused too. Only a client-chosen sign-up email leaves such a row behind
// (PocketBase verifies a row whose email matched the IdP's), and without this
// its IdP subject would keep signing in to it until the address owner did.
// The address owner's own sign-in is unaffected: PocketBase finds the row by
// that email, verifies it and drops the other link.
func registerSignUpIdentityGuard(app core.App) {
	app.OnRecordAuthWithOAuth2Request("users").Bind(&hook.Handler[*core.RecordAuthWithOAuth2RequestEvent]{
		Priority: signUpIdentityGuardPriority,
		Func: func(e *core.RecordAuthWithOAuth2RequestEvent) error {
			idpEmail, idpSubject := "", ""
			if e.OAuth2User != nil {
				idpEmail, idpSubject = e.OAuth2User.Email, e.OAuth2User.Id
			}

			if e.IsNewRecord {
				if idpEmail == "" {
					return apis.NewForbiddenError("Sign-up needs an email from the identity provider.", nil)
				}
				if sent, _ := e.CreateData[core.FieldNameEmail].(string); sent != "" && !strings.EqualFold(sent, idpEmail) {
					slog.Warn("Refused an OAuth2 sign-up whose email is not the identity provider's",
						"provider", e.ProviderName, "idp_subject", idpSubject)
					return apis.NewForbiddenError("Sign-up email must match the identity provider's.", nil)
				}
				e.CreateData = map[string]any{}
				e.Set(signUpIDPEmailKey, idpEmail)
			} else if e.Record != nil && isViewAsStandIn(e.Record) {
				slog.Warn("Refused an OAuth2 sign-in that resolved to a preview stand-in account",
					"user_id", e.Record.Id, "provider", e.ProviderName, "idp_subject", idpSubject)
				return apis.NewForbiddenError("This account cannot be signed in to.", nil)
			} else if e.Record != nil && !e.Record.Verified() && !strings.EqualFold(e.Record.Email(), idpEmail) {
				slog.Warn("Refused an OAuth2 sign-in to an unverified account whose email is not the identity provider's",
					"user_id", e.Record.Id, "provider", e.ProviderName, "idp_subject", idpSubject)
				return apis.NewForbiddenError("This account's email does not match the identity provider's.", nil)
			}

			return e.Next()
		},
	})
}

// onAcceptedOAuth2SignIn runs fn when an OAuth2 sign-in to an existing account
// has been accepted. PocketBase can still refuse one after its
// OnRecordAuthWithOAuth2Request hooks ran (the account is already linked to
// another identity, or the auth rule says no), and a write made there would
// outlive the refusal. OnRecordAuthRequest fires after both checks and before
// the response is built, so a value fn sets on e.Record reaches the client. The
// users collection must therefore not have an auth rule that reads what fn
// writes (is_admin), and turning on its MFA would run fn before the second step.
//
// A new account is not passed on: its fields go in through CreateData.
func onAcceptedOAuth2SignIn(app core.App, key string, fn func(e *core.RecordAuthRequestEvent, idp *auth.AuthUser)) {
	app.OnRecordAuthWithOAuth2Request("users").BindFunc(func(e *core.RecordAuthWithOAuth2RequestEvent) error {
		if e.OAuth2User != nil && e.Record != nil && !e.IsNewRecord {
			e.Set(key, e.OAuth2User)
		}
		return e.Next()
	})
	app.OnRecordAuthRequest("users").BindFunc(func(e *core.RecordAuthRequestEvent) error {
		if idp, ok := e.Get(key).(*auth.AuthUser); ok && e.AuthMethod == core.MFAMethodOAuth2 {
			fn(e, idp)
		}
		return e.Next()
	})
}

// registerLastLoginHook registers a hook that sets last_login, last_seen and
// emailVisibility on every accepted OAuth2 sign-in. A new account gets them
// through CreateData; an existing one gets them as a column-only UPDATE
// (stampSignIn), because PocketBase only updates the external-auth link on a
// sign-in, not the user record.
func registerLastLoginHook(app core.App) {
	app.OnRecordAuthWithOAuth2Request("users").BindFunc(func(e *core.RecordAuthWithOAuth2RequestEvent) error {
		if e.OAuth2User == nil {
			return e.Next()
		}

		// For new users: set last_login and emailVisibility in CreateData
		if e.IsNewRecord {
			if e.CreateData == nil {
				e.CreateData = map[string]any{}
			}
			e.CreateData["last_login"] = buildLastLoginTimestamp()
			e.CreateData["last_seen"] = buildLastLoginTimestamp()
			e.CreateData["emailVisibility"] = true
		}

		return e.Next()
	})
	onAcceptedOAuth2SignIn(app, "kindredLastLogin", func(e *core.RecordAuthRequestEvent, _ *auth.AuthUser) {
		stampSignIn(e.App, e.Record, buildLastLoginTimestamp())
	})

	slog.Info("Last login tracking hook registered")
}

// stampSignIn writes rec's sign-in stamps. rec was loaded when the request
// started, so a full Save would write every other column back from that
// snapshot -- including cached_permissions, undoing a role recompute or an admin
// edit that landed in between, which would leave a removed permission in effect
// until the next recompute. These are plain stamps that no record hook needs
// (a save inside an auth hook was never audited, and spec §3.5 wants it that
// way), so they are a column-only UPDATE, like stampLastSeen. is_admin is not here: the admin-sync hook saves it.
func stampSignIn(app core.App, rec *core.Record, stamp string) {
	if _, err := app.DB().Update(rec.TableName(), dbx.Params{
		"last_login":      stamp,
		"last_seen":       stamp,
		"emailVisibility": true,
	}, dbx.HashExp{"id": rec.Id}).Execute(); err != nil {
		slog.Error("Failed to update user on login", "user_id", rec.Id, "error", err)
		return
	}
	rec.Set("last_login", stamp)
	rec.Set("last_seen", stamp)
	rec.Set("emailVisibility", true)
}

// registerAdminSyncHook registers a hook that syncs is_admin from OIDC group claims.
// A new account gets it through CreateData. An existing one whose admin status
// changed is saved once the sign-in is accepted (onAcceptedOAuth2SignIn),
// through app.Save so validation and any record hooks still run -- but from a
// copy re-read just before the save, not the e.Record PocketBase loaded at
// request start, whose other columns (cached_permissions above all) may be stale
// by then (saveAdminChange).
//
// When the group grants or removes admin, it records an Access entry in the
// admin audit log (spec 2026-09-26 §4.5): a new account that arrives as an admin
// is a grant too. The entry is written only if the stored is_admin really
// changed, since saveAdminChange only logs its own failure. Fail open, like
// every sign-in path.
func registerAdminSyncHook(app core.App, adminGroup string) {
	app.OnRecordAuthWithOAuth2Request("users").BindFunc(func(e *core.RecordAuthWithOAuth2RequestEvent) error {
		if e.OAuth2User == nil || !e.IsNewRecord {
			return e.Next()
		}

		isAdmin := hasGroup(e.OAuth2User.RawUser, adminGroup)
		if e.CreateData == nil {
			e.CreateData = map[string]any{}
		}
		e.CreateData["is_admin"] = isAdmin
		slog.Info("OIDC new user admin sync",
			"is_admin", isAdmin,
		)

		// PocketBase stores the account before it checks the auth rule, so a
		// refused first sign-in can still leave an admin behind: audit that too.
		err := e.Next()
		if isAdmin && e.Record != nil {
			auditAdminChange(e.App, e.RequestEvent, e.Record.Id, isAdmin)
		}
		return err
	})

	onAcceptedOAuth2SignIn(app, "kindredAdminSync", func(e *core.RecordAuthRequestEvent, idp *auth.AuthUser) {
		isAdmin := hasGroup(idp.RawUser, adminGroup)
		// Only a persisted change is mirrored, audited and logged: on a failed
		// save the response keeps the stored value.
		if e.Record.GetBool("is_admin") == isAdmin || !saveAdminChange(e.App, e.Record.Id, isAdmin) {
			return
		}
		e.Record.Set("is_admin", isAdmin)
		slog.Info("OIDC admin sync updated",
			"user_id", e.Record.Id,
			"is_admin", isAdmin,
		)
		auditAdminChange(e.App, e.RequestEvent, e.Record.Id, isAdmin)
	})
}

// auditAdminChange records an admin group change, once the stored value confirms it.
func auditAdminChange(app core.App, e *core.RequestEvent, userID string, isAdmin bool) {
	switch stored, err := app.FindRecordById("users", userID); {
	case err != nil:
		slog.Error("admin audit log: could not reload the user after the admin group sync",
			"user_id", userID, "error", err)
	case stored.GetBool("is_admin") == isAdmin:
		audit.WriteAdminGroupChange(app, e, stored, isAdmin)
	}
}

// saveAdminChange persists an is_admin change from the admin group. The record
// is re-read immediately before the save, so the save carries the current
// cached_permissions and every other column rather than the request-start
// snapshot. The audit entry is written separately (auditAdminChange), once the
// stored value is confirmed. Fail open, like every sign-in path: a failure is
// logged and reported as false, never returned.
func saveAdminChange(app core.App, userID string, isAdmin bool) bool {
	fresh, err := app.FindRecordById("users", userID)
	if err != nil {
		slog.Error("Failed to reload user for the admin group sync", "user_id", userID, "error", err)
		return false
	}
	fresh.Set("is_admin", isAdmin)
	if err := app.Save(fresh); err != nil {
		slog.Error("Failed to save the admin group sync", "user_id", userID, "error", err)
		return false
	}
	return true
}

// RegisterOIDCHooks registers OAuth2 login hooks:
//   - Sign-up identity (always) — email and name come from the IdP, not createData
//   - Admin sync (optional, gated on ADMIN_GROUP_NAME) — saves an is_admin change
//   - Last login tracking (always) — stamps last_login, last_seen, emailVisibility
//
// The sign-up identity guard replaces CreateData wholesale, so it binds at
// signUpIdentityGuardPriority (-100), ahead of the other two. A hook that adds a
// server-owned field to CreateData must bind above that priority, or the guard
// drops the field. Past that, each hook writes only its own fields, so admin
// sync and last-login tracking do not depend on each other's order.
func RegisterOIDCHooks(app core.App) {
	registerSignUpIdentityGuard(app)

	adminGroup := os.Getenv("ADMIN_GROUP_NAME")
	if adminGroup != "" {
		registerAdminSyncHook(app, adminGroup)
		slog.Info("OIDC admin sync hook registered", "admin_group", adminGroup)
	} else {
		slog.Info("ADMIN_GROUP_NAME not set, skipping OIDC admin sync hook")
	}

	// Always register sign-in stamps (column-only, see stampSignIn)
	registerLastLoginHook(app)

	// Session refreshes stamp last_seen (hourly at most)
	registerLastSeenHook(app)
}

// lastSeenEvery is how stale last_seen may get before a session refresh
// re-stamps it (spec 2026-10-01-users-page-uplift-design §3.5): fine enough for
// "today", at most one small write per person per hour.
const lastSeenEvery = time.Hour

// shouldStampLastSeen reports whether a refresh at now should re-stamp prev.
func shouldStampLastSeen(prev types.DateTime, now time.Time) bool {
	return prev.IsZero() || now.Sub(prev.Time()) > lastSeenEvery
}

// registerLastSeenHook stamps users.last_seen when a session is refreshed —
// which AuthContext does on every app load — because last_login only moves on
// a full Pocket ID sign-in. A save inside an auth hook is not a record-update
// request, so the audit log never sees it (and diff.go drops the field anyway).
// View-as stand-ins are skipped: their refresh is an admin previewing.
func registerLastSeenHook(app core.App) {
	app.OnRecordAuthRefreshRequest("users").BindFunc(func(e *core.RecordAuthRefreshRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		if e.Record == nil || strings.HasSuffix(strings.ToLower(e.Record.Email()), "@"+viewAsPersonaEmailDomain) {
			return nil
		}
		stampLastSeen(e.App, e.Record, time.Now().UTC())
		return nil
	})
}

// stampLastSeen re-stamps rec's last_seen when the loaded value is stale. The
// record was loaded when the request started, so a full Save would write every
// other column back from that snapshot — including cached_permissions, undoing
// a role recompute that landed in between. The stamp is therefore one column.
func stampLastSeen(app core.App, rec *core.Record, now time.Time) {
	if !shouldStampLastSeen(rec.GetDateTime("last_seen"), now) {
		return
	}
	stamp, err := types.ParseDateTime(now)
	if err != nil {
		slog.Error("Failed to stamp last_seen", "user_id", rec.Id, "error", err)
		return
	}
	// Raw UPDATE: fires no record hooks, so it stays out of the audit log.
	if _, err := app.DB().NewQuery("UPDATE users SET last_seen = {:ts} WHERE id = {:id}").
		Bind(dbx.Params{"ts": stamp.String(), "id": rec.Id}).Execute(); err != nil {
		slog.Error("Failed to stamp last_seen", "user_id", rec.Id, "error", err)
		return
	}
	rec.Set("last_seen", stamp)
}
