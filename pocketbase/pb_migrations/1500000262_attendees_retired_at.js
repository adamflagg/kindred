/// <reference path="../pb_data/types.d.ts" />
/**
 * attendees.retired_at: the night the weekly all-seasons re-sync first found that CampMinder no
 * longer returns a CLOSED season's enrollment. Empty means live.
 *
 * Owner ruling NG-02 = D, 2026-12-08: "keep the Saturday all-seasons pass, but RETIRE stale
 * closed-season attendee rows (OD-08's retired_at mark) instead of deleting them; every
 * enrollment count skips retired rows". A live season's (N, N-1) stale enrollment is still
 * deleted, as before. A later sync that sees the enrollment again clears the stamp.
 *
 * Additive and nullable. No backfill: rows the pass deleted before this migration are gone, and
 * every row still here is correctly not retired. Numbered 1500000262, above 1500000261 (OD-08's
 * households and sessions column, the PR this one stacks on).
 */
migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("attendees")
    collection.fields.add(
      new Field({ type: "date", name: "retired_at", required: false, presentable: false, min: "", max: "" })
    )
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("attendees")
    collection.fields.removeByName("retired_at")
    app.save(collection)
  }
)
