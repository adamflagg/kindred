/// <reference path="../pb_data/types.d.ts" />
/**
 * Who pays, PR 4: drop the old per-line classification (docs/superpowers/specs/2026-12-07-funders-who-pays-design.md
 * §5, §6). Every reader moved to aid_sources.payer + decided_at and aid_fund_terms in PRs 1-3, so these columns are
 * read and written by nothing:
 *   aid_sources:  source_family, funder_type, counts_as_aid, counts_toward_budget, implied_program_families,
 *                 incentive, grantor_key, classified_by
 *   aid_postings: source_family, funder_type, counts_toward_budget (the copies the sync stamped on each line)
 *   aid_grantors: aliases, full_coverage, covers_canteen, eligibility, contacts, pays_after_camp_aid (pays-last
 *                 lives on aid_fund_terms since PR 1)
 *
 * Nothing else changes: no record is deleted and no other field moves. Before the deploy,
 * scripts/financial_aid/export_legacy_classification.py writes these columns' values to JSON from the PocketBase
 * backup (keyed by description_key, grantor key and posting transaction_cm_id); the change log's snapshots also hold
 * them. down re-adds each field with the definition the migration that created it used (1500000196, 1500000198,
 * 1500000210, 1500000217, 1500000229); it cannot restore the values, which the export keeps.
 *
 * down restores the field DEFINITIONS only: every restored column is blank, and the required ones (source_family,
 * funder_type and classified_by on aid_sources, source_family and funder_type on aid_postings, covers_canteen on
 * aid_grantors) would refuse any
 * write that does not set them, which is every write PR 3's code makes. So a rollback means restoring the
 * pre-deploy backup, not running down. The export JSON is the record of the dropped values.
 */
migrate((app) => {
  const sources = app.findCollectionByNameOrId("aid_sources");
  sources.fields.removeByName("source_family");
  sources.fields.removeByName("funder_type");
  sources.fields.removeByName("counts_as_aid");
  sources.fields.removeByName("counts_toward_budget");
  sources.fields.removeByName("implied_program_families");
  sources.fields.removeByName("incentive");
  sources.fields.removeByName("grantor_key");
  sources.fields.removeByName("classified_by");
  app.save(sources);

  const postings = app.findCollectionByNameOrId("aid_postings");
  postings.fields.removeByName("source_family");
  postings.fields.removeByName("funder_type");
  postings.fields.removeByName("counts_toward_budget");
  app.save(postings);

  const grantors = app.findCollectionByNameOrId("aid_grantors");
  grantors.fields.removeByName("aliases");
  grantors.fields.removeByName("full_coverage");
  grantors.fields.removeByName("covers_canteen");
  grantors.fields.removeByName("eligibility");
  grantors.fields.removeByName("contacts");
  grantors.fields.removeByName("pays_after_camp_aid");
  app.save(grantors);
}, (app) => {
  const sources = app.findCollectionByNameOrId("aid_sources");
  sources.fields.add(new Field({ type: "select", name: "source_family", required: true, presentable: false, values: ["camp_fa", "one_happy_camper", "synagogue_federation", "new_israeli", "pj", "jfcs", "jfam_incentive", "named_fund", "other_outside", "application_marker", "placeholder", "unclassified"], maxSelect: 1 }));
  sources.fields.add(new Field({ type: "select", name: "funder_type", required: true, presentable: false, values: ["camp", "outside", "incentive", "unknown"], maxSelect: 1 }));
  sources.fields.add(new Field({ type: "bool", name: "counts_as_aid", required: false, presentable: false }));
  sources.fields.add(new Field({ type: "bool", name: "counts_toward_budget", required: false, presentable: false }));
  sources.fields.add(new Field({ type: "json", name: "implied_program_families", required: false, presentable: false, maxSize: 2000 }));
  sources.fields.add(new Field({ type: "bool", name: "incentive", required: false, presentable: false }));
  sources.fields.add(new Field({ type: "text", name: "grantor_key", required: false, presentable: false, min: 0, max: 60, pattern: "" }));
  sources.fields.add(new Field({ type: "select", name: "classified_by", required: true, presentable: false, values: ["unclassified", "config_file", "staff"], maxSelect: 1 }));
  app.save(sources);

  const postings = app.findCollectionByNameOrId("aid_postings");
  postings.fields.add(new Field({ type: "select", name: "source_family", required: true, presentable: false, values: ["camp_fa", "one_happy_camper", "synagogue_federation", "new_israeli", "pj", "jfcs", "jfam_incentive", "named_fund", "other_outside", "application_marker", "placeholder", "unclassified"], maxSelect: 1 }));
  postings.fields.add(new Field({ type: "select", name: "funder_type", required: true, presentable: false, values: ["camp", "outside", "incentive", "unknown"], maxSelect: 1 }));
  postings.fields.add(new Field({ type: "bool", name: "counts_toward_budget", required: false, presentable: false }));
  app.save(postings);

  const grantors = app.findCollectionByNameOrId("aid_grantors");
  grantors.fields.add(new Field({ type: "json", name: "aliases", required: false, presentable: false, maxSize: 20000 }));
  grantors.fields.add(new Field({ type: "bool", name: "full_coverage", required: false, presentable: false }));
  grantors.fields.add(new Field({ type: "select", name: "covers_canteen", required: true, presentable: false, values: ["unknown", "yes", "no"], maxSelect: 1 }));
  grantors.fields.add(new Field({ type: "text", name: "eligibility", required: false, presentable: false, min: 0, max: 2000, pattern: "" }));
  grantors.fields.add(new Field({ type: "text", name: "contacts", required: false, presentable: false, min: 0, max: 2000, pattern: "" }));
  grantors.fields.add(new Field({ type: "bool", name: "pays_after_camp_aid", required: false, presentable: false }));
  app.save(grantors);
});
