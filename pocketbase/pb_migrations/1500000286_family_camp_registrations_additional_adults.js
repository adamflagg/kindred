/// <reference path="../pb_data/types.d.ts" />
/**
 * family_camp_registrations.additional_adults (kindred#2624, owner ruling 2026-12-22).
 *
 * The household's own words from "Family Camp-Additional Adults", which the form asks so staff can
 * plan housing before those adults register themselves. Kept as typed: nothing parses it, matches
 * it to a person, or counts from it. Collapsed across siblings exactly as `notes` is, and given the
 * same cap, which family_camp_registration_text.go's maxAdditionalAdultsLen must match.
 *
 * The collection's admin-only rules already cover it. Existing rows stay empty until the next
 * family_camp_derived run fills them; a closed season's rows stay as stored.
 */
migrate((app) => {
  const regs = app.findCollectionByNameOrId("family_camp_registrations");
  // Guarded because PocketBase tracks migrations by filename, so a renumbered file runs again.
  if (!regs.fields.getByName("additional_adults")) {
    regs.fields.add(new Field({
      type: "text", name: "additional_adults", required: false, presentable: false,
      min: 0, max: 5000, pattern: ""
    }));
  }
  app.save(regs);
}, (app) => {
  const regs = app.findCollectionByNameOrId("family_camp_registrations");
  regs.fields.removeByName("additional_adults");
  app.save(regs);
});
