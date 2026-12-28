/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: custom_field_defs.previous_name and renamed_at
 *
 * CampMinder's admins can reword a question at any time, and the definitions sync overwrote the old
 * name. It now keeps that name and when it saw the change, so Manage > Sync can show the rename for
 * 30 days (kindred#3710, pocketbase/sync/question_renames.go). Both are empty until a rename.
 */

migrate((app) => {
  const collection = app.findCollectionByNameOrId("custom_field_defs");

  // Guarded because PocketBase tracks migrations by filename, so a renumbered file runs again.
  if (!collection.fields.getByName("previous_name")) {
    // `name` declares no limit, so it holds up to 5000 characters: the same here.
    collection.fields.add(new Field({
      type: "text", name: "previous_name", required: false, presentable: false, min: 0, max: 5000, pattern: ""
    }));
  }
  if (!collection.fields.getByName("renamed_at")) {
    collection.fields.add(new Field({
      type: "date", name: "renamed_at", required: false, presentable: false, min: "", max: ""
    }));
  }

  app.save(collection);
}, (app) => {
  const collection = app.findCollectionByNameOrId("custom_field_defs");
  collection.fields.removeByName("previous_name");
  collection.fields.removeByName("renamed_at");
  app.save(collection);
});
