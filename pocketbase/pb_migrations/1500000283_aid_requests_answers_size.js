/// <reference path="../pb_data/types.d.ts" />
/**
 * aid_requests.answers: 20,000 -> 100,000 bytes, the size aid_applications.answers already has.
 *
 * A request made from an adult aid form response carries the response's answer set, including its
 * free-text notes. PocketBase measures the encoded JSON in bytes, so a long note of two- or
 * three-byte characters (or one with many escaped characters) could exceed 20,000 bytes and make
 * the write the collection refuses, which stopped the whole season's intake batch. Intake now
 * clips each text answer to 40,000 encoded bytes, so two of them plus the figures always fit.
 *
 * Field properties are direct (v0.23+ ignores an options wrapper silently). No data changes.
 */
migrate((app) => {
  const requests = app.findCollectionByNameOrId("aid_requests");
  requests.fields.getByName("answers").maxSize = 100000;
  app.save(requests);
}, (app) => {
  const requests = app.findCollectionByNameOrId("aid_requests");
  requests.fields.getByName("answers").maxSize = 20000;
  app.save(requests);
});
