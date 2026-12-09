/// <reference path="../pb_data/types.d.ts" />
/**
 * aid_intake_gap_reviews -- Mark Reviewed on a Form intake gap (OD-19, owner ruling 2026-12-08): a camper (or a
 * Family Camp household, person 0) enrolled in a session no request holds, which staff checked and need no request
 * for. While the row stands and its `fingerprint` is the gap's current one, the gap leaves Needs a look and Today's
 * count; Add a Request… still works on it.
 *
 * `fingerprint` is the facts the mark was made on (financial_aid_form_intake's gap fingerprint: the enrollment in
 * that session and the amount entered at registration). When the camper drops and re-enrolls, or a new amount is
 * entered, the fingerprint no longer matches and the gap needs a look again; Mark Reviewed then stamps the same row
 * with the new fingerprint.
 *
 * Modelled on aid_flag_dispositions (1500000199): one row per (year, household, camper, session), the unique index
 * below. Undo deletes the row. Written only by FastAPI, which commits each write together with its aid_change_log row
 * in one batch (sub-project 4a's commit_aid_writes). No CampMinder sync writes it. actor is the staff email. All five
 * rules are null (spec 14.3): the API reads and writes through its superuser client.
 */
migrate((app) => {
  const collection = new Collection({
    type: "base",
    name: "aid_intake_gap_reviews",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "number", name: "year", required: true, presentable: false, min: 2017, max: 2100, onlyInt: true },
      { type: "number", name: "household_cm_id", required: true, presentable: false, min: 1, max: null, onlyInt: true },
      { type: "number", name: "person_cm_id", required: false, presentable: true, min: 0, max: null, onlyInt: true },
      { type: "number", name: "session_cm_id", required: true, presentable: false, min: 1, max: null, onlyInt: true },
      { type: "text", name: "fingerprint", required: true, presentable: false, min: 1, max: 5000, pattern: "" },
      { type: "text", name: "actor", required: true, presentable: false, min: 1, max: 200, pattern: "" },
      { type: "autodate", name: "created", required: false, presentable: false, onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", required: false, presentable: false, onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE UNIQUE INDEX `idx_aid_intake_gap_reviews_gap` ON `aid_intake_gap_reviews` (`year`, `household_cm_id`, `person_cm_id`, `session_cm_id`)",
    ],
  });
  app.save(collection);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("aid_intake_gap_reviews"));
});
