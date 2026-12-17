/// <reference path="../pb_data/types.d.ts" />
/**
 * aid_raised_holds -- the first day a calculator hold was raised on a request (#3155).
 *
 * A check hold (a placeholder income, a conflicting income, an unmatched session...) is computed
 * fresh whenever a request is priced, so nothing remembered when it first appeared. Today's
 * Holds line needs that day, to say how long a household has waited and to order the line oldest
 * first. One row per (request, check code, after_round), written the first time the nightly intake run prices
 * the request and sees the hold.
 *
 * APPEND-ONLY. A row is never edited and never deleted: re-pricing leaves the day alone, and a
 * hold that clears and fires again within the same round keeps its first day. `created` IS the day. The key
 * carries `after_round`, the request's latest posted round when the row was written (0 before
 * any posts): a posted round closes a hold's story, so the same check firing on a later round
 * is a new hold with a new row and a new first day. Holds that
 * existed before this table are not backfilled; each gets its row at the first intake run after
 * deploy, and its clock starts then. A manual hold has its own day (aid_hold_events) and is
 * never recorded here. All five rules are null (spec 14.3): only the superuser (FastAPI) reads
 * or writes it.
 */
migrate((app) => {
  const requests = app.findCollectionByNameOrId("aid_requests");
  const collection = new Collection({
    type: "base",
    name: "aid_raised_holds",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "number", name: "year", required: true, presentable: false, min: 2017, max: 2100, onlyInt: true },
      { type: "relation", name: "request", required: true, presentable: false, collectionId: requests.id, cascadeDelete: false, minSelect: null, maxSelect: 1 },
      { type: "text", name: "code", required: true, presentable: false, min: 1, max: 64, pattern: "^[a-z][a-z0-9_]*$" },
      { type: "number", name: "after_round", required: false, presentable: false, min: 0, max: 99, onlyInt: true },
      { type: "text", name: "actor", required: true, presentable: false, min: 1, max: 200, pattern: "" },
      { type: "autodate", name: "created", required: false, presentable: false, onCreate: true, onUpdate: false },
    ],
    indexes: [
      "CREATE UNIQUE INDEX `idx_aid_raised_holds_request_code` ON `aid_raised_holds` (`request`, `code`, `after_round`)",
      "CREATE INDEX `idx_aid_raised_holds_year` ON `aid_raised_holds` (`year`)",
    ],
  });
  app.save(collection);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("aid_raised_holds"));
});
