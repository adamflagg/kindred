/// <reference path="../pb_data/types.d.ts" />
/**
 * original_bunk_requests.content_changed: the answer's text changed since the requests made from it
 * were written, so the processor replaces those requests on its next read, whichever run that is.
 *
 * The CSV import (bunk_requests.go) sets it and the processor clears it when it marks the answer
 * read. It is not "needs reading", which is an empty `processed`: reconcile_request_lifecycle has
 * unchanged answers read again, and what staff did with their requests stays.
 *
 * Existing rows read false: their text is what their requests were made from.
 */
migrate((app) => {
  const answers = app.findCollectionByNameOrId("original_bunk_requests");
  // Guarded because PocketBase tracks migrations by filename, so a renumbered file runs again.
  if (!answers.fields.getByName("content_changed")) {
    answers.fields.add(new Field({
      type: "bool", name: "content_changed", required: false, presentable: false
    }));
  }
  app.save(answers);
}, (app) => {
  const answers = app.findCollectionByNameOrId("original_bunk_requests");
  answers.fields.removeByName("content_changed");
  app.save(answers);
});
