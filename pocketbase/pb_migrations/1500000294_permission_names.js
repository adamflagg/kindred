/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: permission_descriptions.name and base_name (kindred#2955)
 *
 * An admin can give a permission another name on the Users page, as they can already give it other
 * words. `name` is that name; `base_name` is the code's own name for it (bunking/rbac/permissions.py),
 * so the page can flag "Default changed" and the audit log can name the permission. A name can change
 * alone, so the two description fields are no longer required. No row is touched.
 *
 * The index holds two admins apart; the page also refuses a name the code gives another permission.
 */

migrate((app) => {
  const INDEX = "CREATE UNIQUE INDEX `idx_permission_descriptions_name` ON `permission_descriptions` "
    + "(`name` COLLATE NOCASE) WHERE `name` != ''";
  const collection = app.findCollectionByNameOrId("permission_descriptions");

  // Guarded because PocketBase tracks migrations by filename, so a renumbered file runs again.
  for (const name of ["name", "base_name"]) {
    if (!collection.fields.getByName(name)) {
      collection.fields.add(new Field({
        type: "text", name: name, required: false, presentable: false, min: 0, max: 40, pattern: ""
      }));
    }
  }
  collection.fields.getByName("description").required = false;
  collection.fields.getByName("base_description").required = false;
  if (!collection.indexes.some((index) => index.includes("idx_permission_descriptions_name"))) {
    collection.indexes = [...collection.indexes, INDEX];
  }

  app.save(collection);
}, (app) => {
  // The old table has nowhere to keep a name, and refuses a row without a description.
  for (const row of app.findRecordsByFilter("permission_descriptions", "description = ''", "", 0, 0)) {
    app.delete(row);
  }
  const collection = app.findCollectionByNameOrId("permission_descriptions");
  collection.indexes = collection.indexes.filter((index) => !index.includes("idx_permission_descriptions_name"));
  collection.fields.removeByName("name");
  collection.fields.removeByName("base_name");
  collection.fields.getByName("description").required = true;
  collection.fields.getByName("base_description").required = true;
  app.save(collection);
});
