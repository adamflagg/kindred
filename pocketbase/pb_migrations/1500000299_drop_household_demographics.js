/// <reference path="../pb_data/types.d.ts" />
/**
 * household_demographics goes: what families answered about their home and background, copied every night
 * out of the raw CampMinder answers (owner ruling, 2026-12-28).
 *
 * WHY IT IS SAFE. Nothing reads it since its Google Sheets tab was dropped (2026-12-26): no page, export, metric
 * or job. Every filled answer in it is a copy of a row of person_custom_values or household_custom_values, which
 * stay as they are and are still collected. The job that filled it, pocketbase/sync/household_demographics.go,
 * goes in the same change. No other table points at it.
 *
 * THE WAY BACK makes the table again as it was, EMPTY: the fields of 1500000041, the camper of 1500000150 and the
 * limits of 1500000163. It cannot bring the rows back, and no current job writes them. They come from a sync of a
 * version before this one, which works each season's rows out again from the raw answers.
 *
 * ORDER MATTERS. Undo this file first, with THIS version (`migrate down 1` when it is the newest one applied),
 * then start the older one. An older version started on the database as it is has no table to write to, so its
 * household_demographics job fails every night.
 */
migrate((app) => {
  // Already gone when an older version was started on this database: it forgets this file, and then it runs again.
  const collection = app.findAllCollections().find((c) => c.name === "household_demographics");
  if (collection) {
    app.delete(collection);
  }
}, (app) => {
  const adminOnly = '@request.auth.is_admin = true';

  const relation = (name, target, required) => ({
    type: "relation", name, required, presentable: false,
    collectionId: app.findCollectionByNameOrId(target).id, cascadeDelete: true, minSelect: null, maxSelect: 1
  });
  const text = (name, max) => ({ type: "text", name, required: false, presentable: false, min: 0, max, pattern: "" });
  const bool = (name) => ({ type: "bool", name, required: false, presentable: false });

  const collection = new Collection({
    type: "base",
    name: "household_demographics",
    listRule: adminOnly,
    viewRule: adminOnly,
    createRule: adminOnly,
    updateRule: adminOnly,
    deleteRule: adminOnly,
    fields: [
      relation("household", "households", true),
      { type: "number", name: "year", required: true, presentable: false, min: 2010, max: 2100, onlyInt: true },
      text("family_description", 2000),
      text("family_description_other", 1000),
      text("jewish_affiliation", 1000),
      text("jewish_affiliation_other", 1000),
      text("jewish_identities", 2000),
      text("congregation_summer", 1000),
      text("congregation_family", 1000),
      text("jcc_summer", 1000),
      text("jcc_family", 1000),
      bool("military_family"),
      bool("parent_immigrant"),
      text("parent_immigrant_origin", 1000),
      text("custody_summer", 5000),
      text("custody_family", 5000),
      bool("has_custody_considerations"),
      bool("away_during_camp"),
      text("away_location", 1000),
      text("away_phone", 1000),
      text("away_from_date", 1000),
      text("away_return_date", 1000),
      text("form_filler", 1000),
      bool("board_member"),
      { type: "autodate", name: "created", required: false, presentable: false, onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", required: false, presentable: false, onCreate: true, onUpdate: true },
      relation("person", "persons", false),
      // 0 = the household's own row.
      { type: "number", name: "person_id", required: false, presentable: false, min: 0, max: null, onlyInt: true }
    ],
    indexes: [
      "CREATE INDEX `idx_household_demographics_year` ON `household_demographics` (`year`)",
      "CREATE UNIQUE INDEX `idx_household_demographics_hh_person_year` ON `household_demographics` (`household`, `person_id`, `year`)"
    ]
  });

  app.save(collection);
});
