/// <reference path="../pb_data/types.d.ts" />
/**
 * Round 1 camp match (One Happy Camper match rework).
 *
 * aid_decisions.event gains three values:
 *   "match"        Round 1's match recorded. amount > 0 is the match (snapshot {"fund": <fund key>, "source":
 *                  "staff"|"campminder"}); amount 0 removes it.
 *   "match_post"   a late match ticked Posted (amount = the match, effective_on, lock_source tick|ledger).
 *   "match_unpost" that tick undone (note = the reason).
 *
 * aid_request_additions.source gains "campminder_match": an addition made from a CampMinder match line.
 *
 * All five rules stay null (spec 14.3): only the superuser (FastAPI) reads or writes either collection.
 */
migrate((app) => {
  const decisions = app.findCollectionByNameOrId("aid_decisions");
  decisions.fields.getByName("event").values = ["ask", "award", "approve", "refuse", "post", "unpost", "accept", "unaccept", "match", "match_post", "match_unpost"];
  app.save(decisions);

  const additions = app.findCollectionByNameOrId("aid_request_additions");
  additions.fields.getByName("source").values = ["staff", "registration_ask", "campminder_match"];
  app.save(additions);
}, (app) => {
  // Rolling back strands any match / match_post / match_unpost decision and any campminder_match addition
  // (their values no longer validate): remove those rows first.
  const decisions = app.findCollectionByNameOrId("aid_decisions");
  decisions.fields.getByName("event").values = ["ask", "award", "approve", "refuse", "post", "unpost", "accept", "unaccept"];
  app.save(decisions);

  const additions = app.findCollectionByNameOrId("aid_request_additions");
  additions.fields.getByName("source").values = ["staff", "registration_ask"];
  app.save(additions);
});
