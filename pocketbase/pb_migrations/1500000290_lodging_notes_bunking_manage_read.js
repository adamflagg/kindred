/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: reading a weekend's staff notes needs bunking.manage.
 * Dependencies: lodging_availability (1500000118), lodging_write_ins and its draft (1500000161).
 *
 * Owner ruling, 2026-12-24: a weekend's notes ask for the permission summer's private camper notes
 * ask for (original_bunk_requests, subject_notes). These three tables hold what staff type about a
 * room and who is in it, and any signed-in user could list them.
 *
 * No screen reads them from PocketBase. The board and the roster get them through the API, which
 * keeps the occupant's name for everyone and the note for bunking.manage. Write rules are untouched.
 */

const NOTE_COLLECTIONS = ["lodging_availability", "lodging_write_ins", "lodging_write_ins_draft"]
const ANY_SIGNED_IN = '@request.auth.id != ""'
const BUNKING_MANAGE =
  '@request.auth.is_admin = true || @request.auth.cached_permissions ~ "bunking.manage"'

function setReadRule(app, rule) {
  for (let i = 0; i < NOTE_COLLECTIONS.length; i++) {
    const collection = app.findCollectionByNameOrId(NOTE_COLLECTIONS[i])
    collection.listRule = rule
    collection.viewRule = rule
    app.save(collection)
  }
}

migrate((app) => {
  setReadRule(app, BUNKING_MANAGE)
}, (app) => {
  setReadRule(app, ANY_SIGNED_IN)
})
