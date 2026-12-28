/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: financial_aid.casework is joined into financial_aid.view (owner ruling 310, 2026-12-28).
 * Dependencies: roles (1500000070), user fields (1500000072), 1500000185 (which grants both), permission_descriptions
 * (its name since 1500000294).
 *
 * Every stored role and every user's cached list: Casework goes, and the view permission stands in its place where only
 * Casework was, once. The rest of each list keeps its order, and every other column its value: by SQL, one cell at a
 * time, not by saving the record, which would move `updated`. A role with only the view permission gains the editing.
 *
 * An admin's own name or words for either half would describe the joined permission by half of what it does, so those
 * rows go and the code's own words show.
 *
 * View-as stand-ins (users at view-as.invalid) keep theirs: rbac/view_as.go makes the row's id from its list and refuses
 * a row where the two differ. Safe to run twice.
 */

const VIEW = "financial_aid.view"
const CASEWORK = "financial_aid.casework"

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

/** Every role's list and every user's becomes what `change` makes of it; null leaves it. */
function changeLists(app, change) {
  const lists = [
    { table: "roles", field: "permissions", filter: "id != ''" },
    { table: "users", field: "cached_permissions", filter: "email !~ '@view-as.invalid'" },
  ]
  for (const { table, field, filter } of lists) {
    for (const record of app.findRecordsByFilter(table, filter, "", 0, 0)) {
      const list = readList(record, field)
      const next = list && change(list)
      if (!next) {
        continue
      }
      app
        .db()
        .newQuery(`UPDATE ${table} SET ${field} = {:list} WHERE id = {:id}`)
        .bind({ list: JSON.stringify(next), id: record.id })
        .execute()
    }
  }
}

function join(list) {
  if (list.indexOf(CASEWORK) === -1) {
    return null
  }
  const has = list.indexOf(VIEW) !== -1
  const joined = has ? list : list.map((p) => (p === CASEWORK ? VIEW : p))
  return joined.filter((p, i) => p !== CASEWORK && (p !== VIEW || joined.indexOf(VIEW) === i))
}

/** Who had only one half is not known any more: the older release gets both, which is what the joined one gives. */
function split(list) {
  if (list.indexOf(VIEW) === -1 || list.indexOf(CASEWORK) !== -1) {
    return null
  }
  const at = list.indexOf(VIEW) + 1
  return [...list.slice(0, at), CASEWORK, ...list.slice(at)]
}

migrate(
  (app) => {
    changeLists(app, join)
    app
      .db()
      .newQuery("DELETE FROM permission_descriptions WHERE codename IN ({:view}, {:casework})")
      .bind({ view: VIEW, casework: CASEWORK })
      .execute()
  },
  (app) => {
    changeLists(app, split)
  }
)
