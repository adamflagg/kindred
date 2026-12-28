/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: metrics.financial ("Financial projections") leaves every stored role (owner ruling 262, 2026-12-27).
 * Dependencies: roles (1500000070, which seeds Finance with it), user_roles (1500000071), user fields (1500000072).
 *
 * No screen and no route ever checked it, so nobody loses anything. The entry goes by value from every role that lists
 * it, and from the cached list of every user. The rest of each list keeps its order, and every other column its value.
 *
 * By SQL, one cell at a time, not by saving the record: a role that held only this ends with an empty list, which a
 * save refuses ("cannot be blank"), so the server would not start; and a save would move `updated`.
 *
 * View-as stand-ins (users at view-as.invalid) keep theirs: rbac/view_as.go makes the row's id from its list and refuses
 * a row where the two differ. An admin's own words for it (permission_descriptions) stay too. Safe to run twice.
 */

const METRICS_FINANCIAL = "metrics.financial"

/** A json column's list, or null when the text can't be read: that row is left as it is. */
function readList(record, field) {
  try {
    // getString: get() on a json field hands goja the bytes, not the text.
    const parsed = JSON.parse(record.getString(field))
    return Array.isArray(parsed) ? parsed : null
  } catch (_parseErr) {
    return null
  }
}

function takeOut(app, table, field, filter) {
  for (const record of app.findRecordsByFilter(table, filter, "", 0, 0)) {
    const list = readList(record, field)
    if (list === null || list.indexOf(METRICS_FINANCIAL) === -1) {
      continue
    }
    app
      .db()
      .newQuery(`UPDATE ${table} SET ${field} = {:list} WHERE id = {:id}`)
      .bind({ list: JSON.stringify(list.filter((p) => p !== METRICS_FINANCIAL)), id: record.id })
      .execute()
  }
}

migrate(
  (app) => {
    takeOut(app, "roles", "permissions", "id != ''")
    takeOut(app, "users", "cached_permissions", "email !~ '@view-as.invalid'")
  },
  (_app) => {
    // Deliberately nothing: which roles held it is not known any more, and giving it back would be a guess. An older
    // release runs without it, since nothing there checks it either.
  }
)
