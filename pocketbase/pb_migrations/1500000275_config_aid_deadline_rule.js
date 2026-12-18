/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: the aid application deadline row can only be written through the API (season record, kindred#3236).
 * Dependencies: config (1500000011).
 *
 * The deadline is a `config` row (category registration, config_key aid_application_deadline) that FastAPI writes
 * as the superuser, and refuses once the season's Round 1 has posted. Superusers bypass API rules, so the rules
 * below close every other door, is_admin users included:
 *   create: refused when the body's config_key is the deadline's;
 *   update: refused when the stored key is the deadline's, or the body would rename a row INTO it;
 *   delete: refused for the deadline's key (otherwise delete-then-recreate would walk round the lock).
 * Every other config row keeps exactly the rule it had.
 */

const LOCKED_KEY = "aid_application_deadline"
const WRITER = '@request.auth.is_admin = true || @request.auth.cached_permissions ~ "registration.manage"'
const OLD_CREATE = WRITER
const OLD_UPDATE = WRITER
const OLD_DELETE = "@request.auth.is_admin = true"

migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("config")
    collection.createRule = `(${OLD_CREATE}) && @request.body.config_key != "${LOCKED_KEY}"`
    collection.updateRule = `(${OLD_UPDATE}) && config_key != "${LOCKED_KEY}" && @request.body.config_key != "${LOCKED_KEY}"`
    collection.deleteRule = `(${OLD_DELETE}) && config_key != "${LOCKED_KEY}"`
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("config")
    collection.createRule = OLD_CREATE
    collection.updateRule = OLD_UPDATE
    collection.deleteRule = OLD_DELETE
    app.save(collection)
  },
)
