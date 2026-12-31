/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: a tag removed in CampMinder comes off its people instead of deleting them.
 *
 * persons.tags was made with cascadeDelete: true (1500000015_persons.js). For a list relation
 * PocketBase then deletes the ROW when its last value goes away. So when CampMinder dropped one tag,
 * the weekly tags job deleted the tag and, with it, every person in every season who carried only
 * that tag, and everything that cascades from a person.
 *
 * With the cascade off, PocketBase takes the tag out of the person's list and keeps the person. The
 * field is optional and a person without a tag is ordinary, so every reader handles an empty list.
 *
 * It changes one setting: no row is read, changed or deleted, and the field keeps its id, its limit
 * of 999 and its stored values. Running it twice changes nothing.
 */

function setTagsCascade(app, cascade) {
  const persons = app.findCollectionByNameOrId('persons');
  const tags = persons.fields.getByName('tags');
  if (!tags) {
    throw new Error('persons: expected an existing "tags" relation field');
  }
  tags.cascadeDelete = cascade;
  app.save(persons);
}

migrate(
  (app) => setTagsCascade(app, false),
  (app) => setTagsCascade(app, true)
);
