/// <reference path="../pb_data/types.d.ts" />
/**
 * debug_pipeline_summary.answer_changed: the answer this row came from had other words when it was
 * last read. The session board's "What's new" window shows it as "changed answer".
 *
 * The import's own mark, original_bunk_requests.content_changed, is cleared as soon as the answer is
 * read, so the run that read it keeps a copy.
 *
 * Existing rows read false: which answers those runs found changed was never recorded.
 */
migrate((app) => {
  const summary = app.findCollectionByNameOrId("debug_pipeline_summary");
  // Guarded because PocketBase tracks migrations by filename, so a renumbered file runs again.
  if (!summary.fields.getByName("answer_changed")) {
    summary.fields.add(new Field({
      type: "bool", name: "answer_changed", required: false, presentable: false
    }));
  }
  app.save(summary);
}, (app) => {
  const summary = app.findCollectionByNameOrId("debug_pipeline_summary");
  summary.fields.removeByName("answer_changed");
  app.save(summary);
});
