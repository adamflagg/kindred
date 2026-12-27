/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: the words behind a bunk request need bunking.manage.
 * Dependencies: bunk_requests (1500000018)
 *
 * Owner ruling, 2026-12-26: every signed-in user reads bunk_requests, and each row carries the
 * sentence it was read from, some of it out of Internal Notes and Bunking Notes. The request itself
 * (who, with whom, kind, status) stays open; the words ask for the permission the notes ask for.
 *
 * hidden: PocketBase leaves the field out of every reply and refuses to filter or sort by it, except
 * for a superuser, which the FastAPI service is. pocketbase/bunk_requests/private_words.go sends the
 * fields again to admins and holders of bunking.manage, and saves what those staff write to them.
 *
 * `metadata` repeats the sentence, the notes and the merged requests' sentences, so it is hidden whole.
 * Schema flags only: no stored row changes.
 */

const WORD_FIELDS = [
  "original_text",
  "source_fragment",
  "source_detail",
  "parse_notes",
  "keywords_found",
  "ai_p1_reasoning",
  "ai_p3_reasoning",
  "confidence_explanation",
  "manual_review_reason",
  "resolution_notes",
  "metadata",
];

function setHidden(app, hidden) {
  const requests = app.findCollectionByNameOrId("bunk_requests");
  for (let i = 0; i < WORD_FIELDS.length; i++) {
    requests.fields.getByName(WORD_FIELDS[i]).hidden = hidden;
  }
  app.save(requests);
}

migrate((app) => {
  setHidden(app, true);
}, (app) => {
  setHidden(app, false);
});
