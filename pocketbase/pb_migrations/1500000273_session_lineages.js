/// <reference path="../pb_data/types.d.ts" />
/**
 * session_lineages -- which sessions are "the same session" across seasons (docs/reference/session-lineages.md).
 *
 * CampMinder gives some programs a new session id each year and renames or splits others, so nothing in the synced
 * data says "this is last year's Session A". A private file (config/session_lineages.json, never committed) names
 * those links by hand, and the lineage package's boot loader reconciles this table to it. The table is a MIRROR of
 * the file, not a place to edit: nothing writes it through the API, and the migration creates it EMPTY.
 *
 * One row per (year, session_cm_id) -- CampMinder reuses ids across seasons -- the unique index below.
 *   lineage_key     the stable name of the session across seasons (`PREFIX:slug`; `ID:<digits>` is the implicit
 *                   id lineage and may be named in a row to confirm a reviewed session stays on its id chain).
 *   role            member       the session is the lineage that season.
 *                   part         one of several sessions that together are the lineage that season (consumers sum).
 *                   placeholder  an empty shell that never pairs and is never a pairing target.
 *                   duplicate    a second record for the same session; same treatment as a placeholder.
 *   lineage_season  the season the session occupies in its lineage's chain, when not `year` (only year-1 or
 *                   year+1, which the lineage package's Validate enforces). Used only to find the same session in
 *                   another season; counts, money and aid stay on `year`.
 *   theme           the special-weekend type, a label from the file's closed vocabulary.
 *   note            why the row exists.
 *   reviewed_name   the session's CampMinder name when the row was written; the audit warns when the live name drifts.
 *
 * Rules: list and view for any signed-in user (like camp_sessions); create, update and delete are null (the app
 * writes it at boot). Never "" -- in PocketBase that is PUBLIC. 0 is "unset" to a PocketBase number field and skips
 * min/max, so lineage_season carries no bounds.
 */
migrate((app) => {
  const collection = new Collection({
    type: "base",
    name: "session_lineages",
    listRule: '@request.auth.id != ""',
    viewRule: '@request.auth.id != ""',
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "number", name: "year", required: true, presentable: false, min: 2000, max: 2100, onlyInt: true },
      { type: "number", name: "session_cm_id", required: true, presentable: false, min: 1, max: null, onlyInt: true },
      { type: "text", name: "lineage_key", required: true, presentable: true, min: 1, max: 64, pattern: "^[A-Z][A-Z0-9]*:[A-Za-z0-9-]+$" },
      { type: "select", name: "role", required: true, presentable: false, values: ["member", "part", "placeholder", "duplicate"], maxSelect: 1 },
      { type: "number", name: "lineage_season", required: false, presentable: false, min: null, max: null, onlyInt: true },
      { type: "text", name: "theme", required: false, presentable: false, min: 0, max: 60, pattern: "" },
      { type: "text", name: "note", required: false, presentable: false, min: 0, max: 500, pattern: "" },
      { type: "text", name: "reviewed_name", required: false, presentable: false, min: 0, max: 200, pattern: "" },
      { type: "autodate", name: "created", required: false, presentable: false, onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", required: false, presentable: false, onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE UNIQUE INDEX `idx_session_lineages_year_cm` ON `session_lineages` (`year`, `session_cm_id`)",
    ],
  });
  app.save(collection);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("session_lineages"));
});
