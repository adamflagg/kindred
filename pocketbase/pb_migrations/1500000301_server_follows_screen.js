/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: the server refuses the tables and fields that no page shows to the person asking.
 * Dependencies: the collections named below (the newest is lodging_friend_groups, 1500000146)
 *
 * Owner rulings 305, 306, 307 and 309, 2026-12-28. Kindred's own server reads as a superuser, so every board,
 * Camperships, form matching, request reading and the Analytics download go on as before.
 *
 * lodging_session_status stays open to everyone signed in: Camperships mutes a cancelled weekend with it.
 * debug_pipeline_runs and debug_pipeline_summary stay with bunking.manage: Requests reads the last upload's state
 * and its Changed list from them.
 *
 * Read rules and hidden flags only: no stored row changes, and who may write each table stays as it was.
 */

const ADMIN = "@request.auth.is_admin = true";
const BUNKING_MANAGE = '@request.auth.is_admin = true || @request.auth.cached_permissions ~ "bunking.manage"';
const SIGNED_IN = '@request.auth.id != ""';

/** [table, who reads it now, who read it before] */
const READ_RULES = [
  // A weekend plan that is not final, as summer's bunk_assignments_draft.
  ["lodging_assignments_draft", BUNKING_MANAGE, SIGNED_IN],
  // Weekend Setup: a room's note is in lodging_units, a cabin name that matched nothing in lodging_ingest_issues.
  ["lodging_units", BUNKING_MANAGE, SIGNED_IN],
  ["lodging_areas", BUNKING_MANAGE, SIGNED_IN],
  ["lodging_unit_aliases", BUNKING_MANAGE, SIGNED_IN],
  ["lodging_ingest_issues", BUNKING_MANAGE, SIGNED_IN],
  // No page reads these.
  ["lodging_assignments", ADMIN, SIGNED_IN],
  ["lodging_assignment_history", ADMIN, SIGNED_IN],
  ["lodging_field_mappings", ADMIN, SIGNED_IN],
  ["lodging_friend_groups", ADMIN, SIGNED_IN],
  ["lodging_friend_group_members", ADMIN, SIGNED_IN],
  ["lodging_slot_merges", ADMIN, SIGNED_IN],
  ["attendee_status_history", ADMIN, SIGNED_IN],
  ["divisions", ADMIN, SIGNED_IN],
  // The step-by-step record of how a request was read: Summer > Debug is for admins.
  ["debug_pipeline_traces", ADMIN, BUNKING_MANAGE],
];

/** hidden: PocketBase leaves the field out of every reply and refuses to filter or sort by it, except for a superuser. */
const PARENT_FIELDS = ["primary_email", "secondary_email", "parent_names"];

function setReadRules(app, column) {
  for (let i = 0; i < READ_RULES.length; i++) {
    const collection = app.findCollectionByNameOrId(READ_RULES[i][0]);
    collection.listRule = READ_RULES[i][column];
    collection.viewRule = READ_RULES[i][column];
    app.save(collection);
  }
}

function setParentFieldsHidden(app, hidden) {
  const persons = app.findCollectionByNameOrId("persons");
  for (let i = 0; i < PARENT_FIELDS.length; i++) {
    persons.fields.getByName(PARENT_FIELDS[i]).hidden = hidden;
  }
  app.save(persons);
}

migrate((app) => {
  setReadRules(app, 1);
  setParentFieldsHidden(app, true);
}, (app) => {
  setReadRules(app, 2);
  setParentFieldsHidden(app, false);
});
