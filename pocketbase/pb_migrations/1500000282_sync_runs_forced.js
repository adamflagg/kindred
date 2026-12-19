/// <reference path="../pb_data/types.d.ts" />
/**
 * sync_runs.forced: marks a process_requests run an admin forced.
 *
 * A forced rebuild deletes and re-reads every answer in scope, undoing staff corrections on
 * them. Until now nothing recorded that a run was forced, so the history could not say which
 * run undid a correction. The writer sets this column; no reader filters on it.
 *
 * No backfill: existing rows predate the label, and the column defaults to false.
 *
 * Field properties are direct (v0.23+ ignores an options wrapper silently); addField() is a
 * no-op when the column exists.
 */

function addField(collection, field) {
  if (!collection.fields.getByName(field.name)) {
    collection.fields.add(field)
  }
}

migrate((app) => {
  const collection = app.findCollectionByNameOrId("sync_runs")
  addField(collection, new Field({
    type: "bool",
    name: "forced",
    required: false,
    presentable: false
  }))
  app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("sync_runs")
  collection.fields.removeByName("forced")
  app.save(collection)
})
