// Package rbac provides role-based access control hooks for PocketBase.
package rbac

import (
	"fmt"
	"log/slog"
	"os"
	"slices"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

// flattenPermissions takes permission arrays from multiple roles,
// deduplicates and sorts them.
func flattenPermissions(rolePermissions [][]string) []string {
	seen := make(map[string]bool)
	for _, perms := range rolePermissions {
		for _, p := range perms {
			seen[p] = true
		}
	}

	result := make([]string, 0, len(seen))
	for p := range seen {
		result = append(result, p)
	}
	slices.Sort(result)
	return result
}

// recomputeUserPermissions fetches all roles for a user and updates
// their cached_permissions field.
func recomputeUserPermissions(app core.App, userID string) error {
	// Find all user_roles for this user
	userRoles, err := app.FindRecordsByFilter("user_roles", "user = {:userId}", "", 100, 0,
		map[string]any{"userId": userID})
	if err != nil {
		return fmt.Errorf("finding user_roles: %w", err)
	}

	// Collect permission arrays from each role
	var allPerms [][]string
	for _, ur := range userRoles {
		roleID := ur.GetString("role")
		role, roleErr := app.FindRecordById("roles", roleID)
		if roleErr != nil {
			slog.Warn("Failed to find role for user_role", "role_id", roleID, "error", roleErr)
			continue
		}

		perms, permsErr := rolePermissions(role.Get("permissions"))
		if permsErr != nil {
			slog.Warn("Failed to unmarshal role permissions", "role_id", roleID, "error", permsErr)
		}
		allPerms = append(allPerms, perms)
	}

	// Flatten, deduplicate, sort
	flattened := flattenPermissions(allPerms)

	// Update user record
	user, err := app.FindRecordById("_pb_users_auth_", userID)
	if err != nil {
		return fmt.Errorf("finding user: %w", err)
	}
	user.Set("cached_permissions", flattened)
	if saveErr := app.Save(user); saveErr != nil {
		return fmt.Errorf("saving user: %w", saveErr)
	}
	return nil
}

const permRegistrationManage = "registration.manage"

// registrationManageCategories are the config categories Manage > Registration
// writes, so the ones a non-admin holding registration.manage may write:
// registration dates; participant goals (budget); and grade ranges, caps and the
// Limited number (session_availability). Matched against the row's `category`
// column. metadata.business_category only groups rows on the Summer › Setup page:
// goals and grade rows carry none, and any caller can put one in a body.
var registrationManageCategories = map[string]bool{
	"registration":         true,
	"budget":               true,
	"session_availability": true,
}

// configWriteDecision is the authorization outcome for a config write, extracted
// as a pure value so the policy can be unit-tested without a request harness.
type configWriteDecision int

const (
	configWriteAllow configWriteDecision = iota
	configWriteDenyMissingPermission
	configWriteDenyWrongCategory
	configWriteDenyCategoryMutation
)

// decideConfigWrite is the pure authorization policy for a config write.
//
// Superusers (PocketBase _/ admin dashboard) and admins bypass every check.
// A non-admin needs registration.manage AND may only write configs in
// registrationManageCategories, enforced on two values of the category column:
//   - originalCategory — the STORED value. For updates it must be in the set, so
//     a non-admin can't edit a solver config (or relabel one to "registration"
//     in the same write to gain access). Empty/ignored for creates.
//   - resultCategory — the value that will be SAVED (post-body). It must be in
//     the set in all cases, so the config can't be moved out of it by setting
//     another category or blanking it. A blank or unknown category is refused.
func decideConfigWrite(
	isSuperuser, isAdmin, hasRegistrationManage bool,
	originalCategory, resultCategory string,
	isCreate bool,
) configWriteDecision {
	if isSuperuser || isAdmin {
		return configWriteAllow
	}
	if !hasRegistrationManage {
		return configWriteDenyMissingPermission
	}
	// Eligibility (updates only): the stored row must already be in the set.
	// Creates have no stored row, so this is governed by the result check.
	if !isCreate && !registrationManageCategories[originalCategory] {
		return configWriteDenyWrongCategory
	}
	// The resulting row must remain (or, for creates, be) in the set.
	if !registrationManageCategories[resultCategory] {
		if isCreate {
			return configWriteDenyWrongCategory
		}
		return configWriteDenyCategoryMutation
	}
	return configWriteAllow
}

// guardConfigWrite ensures non-admin users can only write the configs behind
// Manage > Registration. Superusers and admin users bypass this check (they can
// write any config). Non-admin users with registration.manage can only write
// configs whose `category` is in registrationManageCategories — evaluated on the
// stored record (eligibility) and on the resulting post-body record (to prevent
// category mutation). isCreate is true for OnRecordCreateRequest, where there is
// no stored record yet.
//
// e.Record already has the request body applied (PocketBase's form.Load runs
// before this request hook), so e.Record.Get reads the resulting state that will
// be saved, and e.Record.Original() reads the untouched stored state.
func guardConfigWrite(e *core.RecordRequestEvent, isCreate bool) error {
	if e.Auth == nil {
		return apis.NewUnauthorizedError("Authentication required", nil)
	}

	originalCategory := ""
	if !isCreate {
		originalCategory = e.Record.Original().GetString("category")
	}
	resultCategory := e.Record.GetString("category")

	switch decideConfigWrite(
		e.Auth.IsSuperuser(),
		e.Auth.GetBool("is_admin"),
		slices.Contains(e.Auth.GetStringSlice("cached_permissions"), permRegistrationManage),
		originalCategory,
		resultCategory,
		isCreate,
	) {
	case configWriteDenyMissingPermission:
		return apis.NewForbiddenError("Missing registration.manage permission", nil)
	case configWriteDenyWrongCategory:
		return apis.NewForbiddenError("Admin access required for this config category", nil)
	case configWriteDenyCategoryMutation:
		return apis.NewForbiddenError("Cannot change config category", nil)
	case configWriteAllow:
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}

	// Unreachable: decideConfigWrite returns one of the cases above. Required by
	// the compiler because the switch deliberately has no default.
	return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
}

// RegisterHooks registers RBAC-related hooks on the PocketBase app.
func RegisterHooks(app core.App) {
	registerRealtimeSubscribeGuard(app)

	// On user_roles create: recompute affected user's permissions
	app.OnRecordAfterCreateSuccess("user_roles").BindFunc(func(e *core.RecordEvent) error {
		userID := e.Record.GetString("user")
		if err := recomputeUserPermissions(app, userID); err != nil {
			slog.Error("Failed to recompute permissions after role assignment", "user_id", userID, "error", err)
		}
		return e.Next()
	})

	// On user_roles delete: recompute affected user's permissions
	app.OnRecordAfterDeleteSuccess("user_roles").BindFunc(func(e *core.RecordEvent) error {
		userID := e.Record.GetString("user")
		if err := recomputeUserPermissions(app, userID); err != nil {
			slog.Error("Failed to recompute permissions after role removal", "user_id", userID, "error", err)
		}
		return e.Next()
	})

	// On roles update: recompute all users with this role
	app.OnRecordAfterUpdateSuccess("roles").BindFunc(func(e *core.RecordEvent) error {
		roleID := e.Record.Id
		userRoles, err := app.FindRecordsByFilter("user_roles", "role = {:roleId}", "", 1000, 0,
			map[string]any{"roleId": roleID})
		if err != nil {
			slog.Error("Failed to find user_roles for updated role", "role_id", roleID, "error", err)
			return e.Next()
		}
		for _, ur := range userRoles {
			userID := ur.GetString("user")
			if err := recomputeUserPermissions(app, userID); err != nil {
				slog.Error("Failed to recompute permissions for user", "user_id", userID, "error", err)
			}
		}
		return e.Next()
	})

	// Guard config writes: non-admin users with registration.manage can only
	// write the config categories Manage > Registration edits
	app.OnRecordCreateRequest("config").BindFunc(func(e *core.RecordRequestEvent) error {
		return guardConfigWrite(e, true)
	})
	app.OnRecordUpdateRequest("config").BindFunc(func(e *core.RecordRequestEvent) error {
		return guardConfigWrite(e, false)
	})
	// A session's Max is never below its budget goal (session_max_guard.go)
	registerSessionMaxGuard(app)
	// A session's grades are a range (season_grade_guard.go)
	registerSeasonGradeGuard(app)
	// A setting stays inside its range (setting_range_guard.go)
	registerSettingRangeGuard(app)
	// A cancelled session's scenarios and friend groups stay as they are (cancelled_session_guard.go)
	registerCancelledSessionGuard(app)

	// A token that signs nobody in is a 401, never a guest's empty list (dead_token.go).
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.Bind(deadTokenMiddleware())
		return se.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})

	// Admin "view as" persona: point e.Auth at the persona stand-in (view_as.go).
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.Bind(viewAsMiddleware())
		return se.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})

	// Invalidate FastAPI metrics cache when metrics-read config changes
	registerConfigHooks(app)

	// Keep is_admin and cached_permissions server-owned on every API write to
	// users. Reads ADMIN_GROUP_NAME for the same reason RegisterOIDCHooks does.
	registerUsersWriteGuard(app, os.Getenv("ADMIN_GROUP_NAME"))

	// Refuse assigning a role to a view-as persona stand-in (view_as.go).
	registerViewAsRoleGuard(app)

	// Bound a non-admin users.manage holder's user_roles writes: no self-edits,
	// no admins, no roles carrying users.manage (user_roles_guard.go).
	registerUserRolesBoundsGuard(app)

	// Keep _superusers out of /api/batch, which Caddy routes past its
	// ADMIN_ALLOWLIST gate (batch_guard.go).
	registerBatchSuperusersGuard(app)

	// Register OIDC admin group sync hook
	RegisterOIDCHooks(app)

	slog.Info("RBAC hooks registered (including OIDC admin sync)")
}
