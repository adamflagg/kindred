/// <reference path="../pb_data/types.d.ts" />
/**
 * households.retired_at and camp_sessions.retired_at: the night the N/N-1 sync first found that
 * CampMinder no longer returns the row. Empty means live.
 *
 * Owner ruling OD-08 = (a), 2026-12-08: the nightly sync stops deleting what CampMinder stops
 * returning. Every person (persons.retired_at, 1500000252) and every household is retired instead;
 * a session is retired only when something still references it, and a session nothing references
 * (a season-setup draft) is still deleted. A later sync that sees the row again clears the stamp.
 *
 * Additive and nullable. No backfill: rows deleted before this migration are gone, and every live
 * row is correctly not retired. Numbered 1500000261: 1500000258 is the Funders migration and
 * 1500000260 the mirror text caps.
 */
migrate(
  (app) => {
    for (const name of ["households", "camp_sessions"]) {
      const collection = app.findCollectionByNameOrId(name)
      collection.fields.add(
        new Field({ type: "date", name: "retired_at", required: false, presentable: false, min: "", max: "" })
      )
      app.save(collection)
    }
  },
  (app) => {
    for (const name of ["households", "camp_sessions"]) {
      const collection = app.findCollectionByNameOrId(name)
      collection.fields.removeByName("retired_at")
      app.save(collection)
    }
  }
)
