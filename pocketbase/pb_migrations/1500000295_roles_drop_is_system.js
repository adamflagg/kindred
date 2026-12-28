/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: roles.is_system is removed (its last reader went in kindred#3922)
 * Dependencies: roles (1500000070)
 *
 * The mark only kept four roles from being deleted on the Users page. Every role is alike there now,
 * and no rule, hook or screen reads it. No role, permission or person's role changes.
 */

// The roles the migrations made (1500000070, 1500000185), found by slug because names can change.
const MARKED = ["bunking-staff", "registrar", "finance", "development"];

migrate((app) => {
  const roles = app.findCollectionByNameOrId("roles");
  // Does nothing when the field is already gone: an older release forgets that this file ran, and
  // the next one runs it again.
  roles.fields.removeByName("is_system");
  app.save(roles);
}, (app) => {
  const roles = app.findCollectionByNameOrId("roles");
  roles.fields.add(new Field({ type: "bool", name: "is_system", required: false, presentable: false }));
  app.save(roles);
  // The way back of 1500000185 deletes its Development role only while it has the mark. In SQL, so
  // that `updated` stays and no hook runs.
  for (const slug of MARKED) {
    app.db().newQuery("UPDATE roles SET is_system = TRUE WHERE slug = {:slug}").bind({ slug: slug }).execute();
  }
});
