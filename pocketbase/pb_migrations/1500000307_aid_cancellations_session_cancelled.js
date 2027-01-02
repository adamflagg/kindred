/// <reference path="../pb_data/types.d.ts" />
/**
 * aid_cancellations.reason gains a tenth value: "session_cancelled", "the camp cancelled the session" (owner, 423).
 * Dependencies: aid_cancellations (1500000219)
 *
 * The API fills it in by itself on a request whose session is marked cancelled (camp_sessions.cancelled_at) once the
 * sign-up is cancelled. That is worked out on every read and never stored, so no row changes here. The value is for a
 * person who saves that reason, say with a note. The nine reasons so far stay as they are.
 */
migrate((app) => {
  const cancellations = app.findCollectionByNameOrId("aid_cancellations");
  cancellations.fields.getByName("reason").values = ["aid_not_enough", "medical", "schedule", "not_ready", "did_not_want_to_appeal", "not_financially_related", "early_cancel", "session_cancelled", "another_reason", "not_known"];
  app.save(cancellations);
}, (app) => {
  // The code before this reason fails on a row that carries it: those become "another reason", which needs a note.
  app
    .db()
    .newQuery(
      `UPDATE aid_cancellations
       SET reason = 'another_reason',
           note = CASE WHEN note = '' THEN 'The camp cancelled the session' ELSE note END
       WHERE reason = 'session_cancelled'`
    )
    .execute();
  const cancellations = app.findCollectionByNameOrId("aid_cancellations");
  cancellations.fields.getByName("reason").values = ["aid_not_enough", "medical", "schedule", "not_ready", "did_not_want_to_appeal", "not_financially_related", "early_cancel", "another_reason", "not_known"];
  app.save(cancellations);
});
