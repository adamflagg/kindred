/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: staff writes go through the doors the app uses, and no others.
 * Dependencies: lodging RBAC (1500000130), friend groups (1500000146), subject notes (1500000189).
 *
 * FASTAPI-ONLY COLLECTIONS. `subject_notes`, `lodging_friend_groups` and `lodging_friend_group_members` are written
 * only by FastAPI, as the service superuser, which stamps the author fields (`updated_by`, `created_by`,
 * `added_by`) from the signed-in user. The app never writes them through the record API. Leaving the record API
 * open let a caller set those fields by hand and file a note under a colleague's name. Writes are now superuser
 * only (null rules), as `lodging_write_in_pushes` (1500000173) already is. Reads are unchanged.
 *
 * LODGING INGEST QUEUE. `lodging_ingest_issues` rows are written by the CampMinder sync (in-process, outside the
 * rules); a resolved row is replayed into placements from the columns the sync recorded. Staff review screens only
 * tick, map, confirm, dismiss and reopen rows (frontend/src/services/lodgingCrud.ts), so for a non-admin:
 *   create: refused (admin only);
 *   update: refused when the body names any column the sync observed. Only is_resolved, resolved_alias,
 *           confirmed_session_cm_id and resolution_note stay writable;
 *   delete: unchanged.
 * An admin keeps the full write the collection gave them before.
 */

const BUNKING_MANAGE = '@request.auth.is_admin = true || @request.auth.cached_permissions ~ "bunking.manage"'
const ADMIN_ONLY = "@request.auth.is_admin = true"
const API_ONLY_COLLECTIONS = ["subject_notes", "lodging_friend_groups", "lodging_friend_group_members"]
// Every lodging_ingest_issues column the sync writes and staff never send.
const SYNC_OBSERVED_COLUMNS = [
  "kind",
  "raw_value",
  "source_field",
  "year",
  "household_cm_id",
  "person_cm_id",
  "suggested_session",
  "candidate_session_cm_ids",
  "occurrences",
  "first_seen",
  "last_seen",
]

function ingestUpdateRule() {
  const untouched = SYNC_OBSERVED_COLUMNS.map((c) => `@request.body.${c}:isset = false`).join(" && ")
  return `${ADMIN_ONLY} || (@request.auth.cached_permissions ~ "bunking.manage" && ${untouched})`
}

migrate(
  (app) => {
    for (let i = 0; i < API_ONLY_COLLECTIONS.length; i++) {
      const collection = app.findCollectionByNameOrId(API_ONLY_COLLECTIONS[i])
      collection.createRule = null
      collection.updateRule = null
      collection.deleteRule = null
      app.save(collection)
    }
    const issues = app.findCollectionByNameOrId("lodging_ingest_issues")
    issues.createRule = ADMIN_ONLY
    issues.updateRule = ingestUpdateRule()
    app.save(issues)
  },
  (app) => {
    for (let i = 0; i < API_ONLY_COLLECTIONS.length; i++) {
      const collection = app.findCollectionByNameOrId(API_ONLY_COLLECTIONS[i])
      collection.createRule = BUNKING_MANAGE
      collection.updateRule = BUNKING_MANAGE
      collection.deleteRule = BUNKING_MANAGE
      app.save(collection)
    }
    const issues = app.findCollectionByNameOrId("lodging_ingest_issues")
    issues.createRule = BUNKING_MANAGE
    issues.updateRule = BUNKING_MANAGE
    app.save(issues)
  },
)
