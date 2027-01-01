/// <reference path="../pb_data/types.d.ts" />
/**
 * lodging_name_meanings -- which cabin a typed name means, one line per season and name (kindred#2762).
 *
 * Owner ruling, 2026-12-27: the sync writes the list, the pages only read it. The rule lives in Go
 * (AliasResolver.answer, pocketbase/sync/lodging_alias_resolver.go). The nightly lodging_assignments run and every
 * saved cabin or alias refresh the lists; POST /api/custom/lodging/name-meanings starts one for an older season.
 * Created EMPTY, and filled since. The pages have no other source: never clear it, or cabins show as they were typed.
 *
 *   year           the season the name was typed in. One without cabins of its own uses another season's.
 *   lookup_key     the name as Go's AliasLookupKey gives it: outer spaces and case gone, inner spaces kept.
 *   kind           units      one cabin, or every unit an alias names. The only kind a party may be placed by.
 *                  building   a whole building typed by its own name, with no alias: to show, never to place.
 *                  ambiguous  two answers, and nobody picks one.
 *   unit_codes     the units' codes, in the alias's own order; empty when ambiguous. Never record ids or names, so a
 *                  rename needs no change here and an old season shows today's name.
 *   building_code  the house whose own name or code this is, when an alias maps it to rooms of that house.
 *
 * All five rules are null: only the server reads or writes it. Never "" -- in PocketBase that is PUBLIC.
 */
migrate((app) => {
  const collection = new Collection({
    type: "base",
    name: "lodging_name_meanings",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "number", name: "year", required: true, presentable: false, min: 2010, max: 2100, onlyInt: true },
      { type: "text", name: "lookup_key", required: true, presentable: true, min: 1, max: 300, pattern: "" },
      { type: "select", name: "kind", required: true, presentable: false, values: ["units", "building", "ambiguous"], maxSelect: 1 },
      { type: "json", name: "unit_codes", required: false, presentable: false, maxSize: 10000 },
      { type: "text", name: "building_code", required: false, presentable: false, min: 0, max: 100, pattern: "" },
      { type: "autodate", name: "created", required: false, presentable: false, onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", required: false, presentable: false, onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE UNIQUE INDEX `idx_lodging_name_meanings_year_key` ON `lodging_name_meanings` (`year`, `lookup_key`)",
    ],
  });
  app.save(collection);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("lodging_name_meanings"));
});
