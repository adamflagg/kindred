/// <reference path="../pb_data/types.d.ts" />

// Owner ruling 2026-12-23 (kindred#2561): the family_camp_* tables keep one row per family per year,
// and enrollment_status goes. Nothing ever read it, and one status a year cannot say which weekend a
// family booked or cancelled. attendees holds that per weekend, and lodging_assignments holds each
// weekend's cabin, told apart for a family at several weekends by lodging_value_history (kindred#2784).
//
// Dropping the column loses only derived data: the sync worked it out from attendees and
// camp_sessions, and no longer writes it.
//
// The down migration restores the column as 1500000166 declared it, empty.
const TABLES = [
  "family_camp_adults",
  "family_camp_registrations",
  "family_camp_medical",
];

migrate((app) => {
  for (const name of TABLES) {
    const collection = app.findCollectionByNameOrId(name);
    collection.fields.removeByName("enrollment_status");
    app.save(collection);
  }
}, (app) => {
  for (const name of TABLES) {
    const collection = app.findCollectionByNameOrId(name);
    collection.fields.add(new Field({
      type: "text", name: "enrollment_status", required: false, presentable: false,
      min: 0, max: 64, pattern: ""
    }));
    app.save(collection);
  }
});
