/// <reference path="../pb_data/types.d.ts" />
/**
 * A posted award lowered for the cost (owner answer, 2026-12-16: "Automatic drop recognition").
 *
 * aid_decisions.event gains one value:
 *   "lower"  a posted round's lock lowered to `amount`, what CampMinder holds for it after the registrar lowered the
 *            award there by the amount the over-cost to-do named. Written by the ledger sync (actor system:ledger,
 *            effective_on = the day CampMinder lowered it, note = the reason). Everything else the post recorded
 *            stands.
 *
 * All five rules stay null (spec 14.3): only the superuser (FastAPI) reads or writes the collection.
 */
migrate((app) => {
  const decisions = app.findCollectionByNameOrId("aid_decisions");
  decisions.fields.getByName("event").values = ["ask", "award", "approve", "refuse", "post", "unpost", "accept", "unaccept", "match", "match_post", "match_unpost", "lower"];
  app.save(decisions);
}, (app) => {
  // Rolling back strands any "lower" decision (its value no longer validates): remove those rows first.
  const decisions = app.findCollectionByNameOrId("aid_decisions");
  decisions.fields.getByName("event").values = ["ask", "award", "approve", "refuse", "post", "unpost", "accept", "unaccept", "match", "match_post", "match_unpost"];
  app.save(decisions);
});
