/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: the Finance role gains registration.manage (season record, kindred#3236).
 * Dependencies: roles (1500000070), user_roles (1500000071).
 *
 * The aid deadline moves to Manage > Registration, saved under registration.manage. Owner ruling: the save
 * permission is registration.manage only, and Finance, who set the deadline before, gets it too.
 *
 * Keyed by slug, never by id. A missing finance role is skipped, never recreated (production roles have drifted
 * from the seed). cached_permissions is recomputed here for every holder, over ALL of their roles; a migration
 * must not depend on the roles hook. Idempotent: a grant already present changes nothing.
 */

const REGISTRATION_MANAGE = "registration.manage"

/**
 * A role's `permissions` as a plain string array. `record.get()` on a json field is a Go byte
 * slice that goja presents as an Array of BYTES; getString() returns the stored JSON text.
 * Non-strings are dropped so a corrupted entry cannot mint a garbage permission on every holder.
 */
function readRolePermissions(role) {
  const text = role.getString("permissions")
  if (!text) {
    return []
  }
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p === "string") : []
  } catch (_parseErr) {
    // Only JSON.parse can throw here: unreadable text reads as no permissions, as 1500000185 does.
    return []
  }
}

/** PocketBase's not-found error, told apart from every real failure. */
function isNotFoundError(err) {
  return String(err).indexOf("no rows in result set") !== -1
}

function findRoleBySlug(app, slug) {
  try {
    return app.findFirstRecordByFilter("roles", "slug = {:slug}", { slug: slug })
  } catch (err) {
    if (!isNotFoundError(err)) {
      throw err
    }
    return null
  }
}

/** Rebuild one user's cached_permissions as the union over ALL their roles. */
function recomputeUser(app, userId) {
  const memberships = app.findRecordsByFilter("user_roles", "user = {:userId}", "", 0, 0, {
    userId: userId,
  })
  const seen = {}
  for (const m of memberships) {
    let held
    try {
      held = app.findRecordById("roles", m.getString("role"))
    } catch (err) {
      if (!isNotFoundError(err)) {
        throw err
      }
      continue
    }
    for (const p of readRolePermissions(held)) {
      seen[p] = true
    }
  }
  let user
  try {
    user = app.findRecordById("_pb_users_auth_", userId)
  } catch (err) {
    if (!isNotFoundError(err)) {
      throw err
    }
    // An orphaned user_roles row outliving its user (seen on prod, 1500000154).
    return
  }
  user.set("cached_permissions", Object.keys(seen).sort())
  app.save(user)
}

function holdersOf(app, roleId) {
  const memberships = app.findRecordsByFilter("user_roles", "role = {:roleId}", "", 0, 0, {
    roleId: roleId,
  })
  const ids = {}
  for (const m of memberships) {
    const userId = m.getString("user")
    if (userId) {
      ids[userId] = true
    }
  }
  return Object.keys(ids)
}

function grantFinanceRegistrationManage(app) {
  const role = findRoleBySlug(app, "finance")
  if (!role) {
    return
  }
  const perms = readRolePermissions(role)
  if (perms.indexOf(REGISTRATION_MANAGE) !== -1) {
    return
  }
  // Appended, so the role's other permissions keep their stored order.
  perms.push(REGISTRATION_MANAGE)
  role.set("permissions", perms)
  app.save(role)
  for (const userId of holdersOf(app, role.id)) {
    recomputeUser(app, userId)
  }
}

migrate((app) => {
  grantFinanceRegistrationManage(app)
}, (_app) => {
  // Deliberately a no-op: down cannot know whether Finance held registration.manage before up ran, and revoking a
  // permission a role legitimately held would lock people out.
});
