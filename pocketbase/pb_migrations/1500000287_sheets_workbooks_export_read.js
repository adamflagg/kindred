/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: a holder of sheets.export can read the export's workbook rows.
 * Dependencies: sheets_workbooks (1500000039), its fc_roster type (1500000165).
 *
 * Manage > Sheets and the export route are both open to sheets.export, but the rows were admin
 * only. PocketBase answers a failed list rule with 200 and no rows, so the tab told those staff
 * "No workbooks yet" and hid the links, the last sync and any error.
 *
 * Family Camp roster workbooks stay admin only: the row links to a file whose folder has a
 * narrower audience than the export's (1500000165). Writes stay admin only; rules only, no fields.
 */

const ADMIN_ONLY = "@request.auth.is_admin = true"
const EXPORT_READ =
  ADMIN_ONLY +
  ' || (@request.auth.cached_permissions ~ "sheets.export" && workbook_type != "fc_roster")'

migrate((app) => {
  const collection = app.findCollectionByNameOrId("sheets_workbooks")
  collection.listRule = EXPORT_READ
  collection.viewRule = EXPORT_READ
  app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("sheets_workbooks")
  collection.listRule = ADMIN_ONLY
  collection.viewRule = ADMIN_ONLY
  app.save(collection)
})
