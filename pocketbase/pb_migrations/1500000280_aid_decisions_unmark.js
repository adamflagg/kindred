/// <reference path="../pb_data/types.d.ts" />
/**
 * A request's award type taken off (CS-5; owner D1 = A: staff mark a 2027+ summer request with a full-cost award
 * type from the season's rules, and can take the mark off again before Round 1 is Posted).
 *
 * aid_decisions.event gains one value:
 *   "unmark"  the round's named award type taken off (note = why). The fold clears the type, the amount and the
 *             receipt that came with it. A posted round keeps what its lock recorded.
 *
 * Marking a type needs no new value: it is a Round 1 "award" row carrying decision_type, as the 2026 sheet load wrote.
 * All five rules stay null (spec 14.3): only the superuser (FastAPI) reads or writes the collection.
 */
migrate((app) => {
  const decisions = app.findCollectionByNameOrId("aid_decisions");
  decisions.fields.getByName("event").values = ["ask", "award", "approve", "refuse", "post", "unpost", "accept", "unaccept", "match", "match_post", "match_unpost", "lower", "unmark"];
  app.save(decisions);
}, (app) => {
  // Rolling back strands any "unmark" decision (its value no longer validates): remove those rows first.
  const decisions = app.findCollectionByNameOrId("aid_decisions");
  decisions.fields.getByName("event").values = ["ask", "award", "approve", "refuse", "post", "unpost", "accept", "unaccept", "match", "match_post", "match_unpost", "lower"];
  app.save(decisions);
});
