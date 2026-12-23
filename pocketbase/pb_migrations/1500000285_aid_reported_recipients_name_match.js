/// <reference path="../pb_data/types.d.ts" />
/**
 * aid_reported_recipients.match also takes name_birthdate and name_only (owner ruling 2026-12-22).
 *
 * A camper whose only help was an outside grant often comes from a grant list with no CampMinder id:
 *   name_birthdate   matched by name and birthdate
 *   name_only        matched by a name that is one person enrolled in the session the list names
 *
 * The field stays required and single. No row is touched in either direction: down only narrows what a later save
 * accepts, so a row already stored with a name value keeps it and is never rewritten or deleted here.
 */
migrate((app) => {
  const recipients = app.findCollectionByNameOrId("aid_reported_recipients");
  recipients.fields.getByName("match").values = ["personal_id", "household_birthdate", "name_birthdate", "name_only"];
  app.save(recipients);
}, (app) => {
  const recipients = app.findCollectionByNameOrId("aid_reported_recipients");
  recipients.fields.getByName("match").values = ["personal_id", "household_birthdate"];
  app.save(recipients);
});
