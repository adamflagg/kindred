/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: one more lodging_ingest_issues.kind value, cabin_conflict.
 *
 * OD-52 (owner ruling 2026-12-08): an Adult Reg adult at the same Family Camp
 * weekend as their household's family is on the family's card, so the ingest
 * writes no person placement for them there. When CampMinder also holds a
 * person-grain cabin ("Reportable Family Camp Cabin") for that adult that is
 * not the family's cabin at that weekend -- or the family has none -- staff
 * need to see it. That is this kind.
 *
 * None of the existing kinds fits. ambiguous_session in particular must not be
 * reused: its staff action confirms a weekend, and the replay then PLACES the
 * value, which writes exactly the row the ruling forbids. A cabin_conflict row
 * has no placing action at all; staff only dismiss it.
 *
 * kind is a SELECT, so PocketBase rejects any value not listed here -- the Go
 * constant in sync/lodging_issues.go is not the constraint, this list is.
 *
 * PocketBase v0.23 syntax: mutate the existing field in place and save, as
 * 1500000125 did. Re-adding the field would drop the stored values.
 */

const kindsBefore = [
  "unresolved_alias",
  "ambiguous_alias",
  "ambiguous_session",
  "no_session",
  "field_zero_values",
  "unknown_party",
  "write_failed"
];

const kindsAfter = kindsBefore.concat(["cabin_conflict"]);

migrate((app) => {
  const col = app.findCollectionByNameOrId("lodging_ingest_issues");
  const kind = col.fields.getByName("kind");
  if (!kind) {
    throw new Error('lodging_ingest_issues: expected an existing "kind" select field');
  }
  kind.values = kindsAfter;
  app.save(col);
}, (app) => {
  // Rows of the kind this migration introduced would fail validation against
  // the narrowed list, so they go first. Down-migrating means reverting to an
  // ingest that never produced them.
  const doomed = app.findRecordsByFilter(
    "lodging_ingest_issues",
    'kind = "cabin_conflict"',
    "", 0, 0
  );
  for (const rec of doomed) {
    app.delete(rec);
  }

  const col = app.findCollectionByNameOrId("lodging_ingest_issues");
  const kind = col.fields.getByName("kind");
  if (!kind) {
    throw new Error('lodging_ingest_issues: expected an existing "kind" select field');
  }
  kind.values = kindsBefore;
  app.save(col);
});
