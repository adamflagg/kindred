/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: raise the text caps on four CampMinder mirror tables.
 *
 * One answer over its column's cap makes PocketBase refuse the WHOLE record, so a re-read of that
 * season fails and its sync job shows failed in Admin > Sync. A few records in 2018-2025 did exactly
 * that. Owner ruling 2026-12-08 (NOD-DB-1, answer A): raise the caps and their sibling columns
 * after a read-only check of the real maximum lengths.
 *
 * Measured against the 2026-10-16 production snapshot (person_custom_values, 2018-2027), the
 * answers that overflowed were:
 *   staff_applications:    cant_work_explain 1625 (cap 1000), ref_1_phone 151 (50), ref_1_years
 *                          155 (50), advice_would_give 5772 (2000), how_look_at_camp 2336 (2000)
 *   camper_transportation: pickup_name 536 (500), alt_pickup_1_phone 280 (200)
 *   quest_registrations:   biggest_concern 2641 (2000)
 *   staff_skills:          raw_value 5166 (5000)
 *
 * The sibling columns are raised on the same rule, because the next season's longest answer is as
 * likely to land on a sibling as on one of these. The rule goes by a column's CURRENT cap, not by
 * what it holds:
 *   capped at 1000 or more (free text, plus a few 1000-cap short ones) -> 10000
 *   capped below 1000 (most phones, names, years, relationships)       -> 900
 * Identity-shaped fields keep their own caps: staff_skills.skill_name, first_name, last_name, and
 * every record id.
 *
 * Columns are reached by TYPE, not by name: every text field of the four tables except KEEP_OWN_CAP.
 * Two staff_applications columns embed the camp's name, which the Private Names Guard keeps out of
 * tracked files (and whose baseline refuses a new file), so a name list could not spell them; a
 * type walk also cannot miss a column an earlier migration added, as a name list missed the two
 * free-text columns 1500000156 added. The nine columns that actually overflowed are still named,
 * and a missing or non-text one throws.
 *
 * Additive and safe to re-run: every cap goes through Math.max, so it can only rise, and a second
 * run changes nothing. No row is touched. The down path is deliberately a no-op: lowering a cap
 * again could make existing rows unsaveable.
 */

const FREE_TEXT_CAP = 10000;
// Just under FREE_TEXT_THRESHOLD, so a re-run keeps classifying a raised short field as short.
const SHORT_CAP = 900;
const FREE_TEXT_THRESHOLD = 1000;
// What a text field with max 0 actually enforces.
const PB_DEFAULT_TEXT_CAP = 5000;

// Text fields that keep their own caps: the record id and identity-shaped staff_skills columns.
const KEEP_OWN_CAP = ['id', 'skill_name', 'first_name', 'last_name'];

// The four tables, each with the columns whose answers overflowed (see the header). Every other
// text field of the table is raised too, as a sibling.
const OVERFLOWED = {
  staff_applications: [
    'cant_work_explain',
    'ref_1_phone',
    'ref_1_years',
    'advice_would_give',
    'how_look_at_camp',
  ],
  camper_transportation: ['pickup_name', 'alt_pickup_1_phone'],
  quest_registrations: ['biggest_concern'],
  staff_skills: ['raw_value'],
};

migrate((app) => {
  const names = Object.keys(OVERFLOWED);
  for (let c = 0; c < names.length; c++) {
    const collection = app.findCollectionByNameOrId(names[c]);
    const overflowed = OVERFLOWED[names[c]];
    for (let i = 0; i < overflowed.length; i++) {
      const field = collection.fields.getByName(overflowed[i]);
      if (!field || field.type() !== 'text') {
        throw new Error(`${names[c]}: expected an existing text field "${overflowed[i]}"`);
      }
    }
    // Index loop: PocketBase's field collection is not a JS iterable.
    const fields = collection.fields;
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      if (field.type() !== 'text' || KEEP_OWN_CAP.indexOf(field.name) !== -1) {
        continue;
      }
      // max 0 is not "no cap": PocketBase applies its default of 5000.
      const current = field.max > 0 ? field.max : PB_DEFAULT_TEXT_CAP;
      const floor = current >= FREE_TEXT_THRESHOLD ? FREE_TEXT_CAP : SHORT_CAP;
      field.max = Math.max(current, floor);
    }
    app.save(collection);
  }
}, (_app) => {
  // Intentionally empty: see the header.
});
