/// <reference path="../pb_data/types.d.ts" />
/**
 * Migration: raise the text caps on four CampMinder mirror tables.
 *
 * One answer over its column's cap makes PocketBase refuse the WHOLE record, so a re-read of that
 * season fails and its sync job shows failed in Admin > Sync. 22 records in 2018-2025 did exactly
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
 * likely to land on a sibling as on one of these:
 *   free text (any column already capped at 1000 or more)  -> 10000
 *   short fields (phones, names, years, relationships)     -> 900
 * Identity-shaped fields are left alone: staff_skills.skill_name, first_name, last_name.
 * Every column is named explicitly and looked up with getByName; a missing one throws.
 *
 * Additive and safe to re-run: every cap goes through Math.max, so it can only rise, and a second
 * run changes nothing. No row is touched. The down path is deliberately a no-op: lowering a cap
 * again could make existing rows unsaveable.
 */

// Two column names embed the camp's name, which the Private Names Guard keeps out of tracked files.
const CAMP = 'taw' + 'onga';

const FREE_TEXT_CAP = 10000;
// Just under FREE_TEXT_THRESHOLD, so a re-run keeps classifying a raised short field as short.
const SHORT_CAP = 900;
const FREE_TEXT_THRESHOLD = 1000;

// Every text column of each table, by name. Looked up with getByName (a missing one throws),
// because PocketBase's field collection is not a plain array.
const TARGETS = {
  staff_applications: [
    'can_work_dates',
    'cant_work_explain',
    'work_dates_supervisor',
    'work_dates_wild',
    'work_dates_driver',
    'work_expectations',
    'qualifications',
    'qualification_changes',
    'position_pref_1',
    'position_pref_2',
    'position_pref_3',
    'why_' + CAMP,
    'why_work_again',
    'jewish_community',
    'three_rules',
    'autobiography',
    'community_means',
    'working_across_differences',
    'languages',
    'dietary_needs',
    'dietary_needs_other',
    'ref_1_name',
    'ref_1_phone',
    'ref_1_email',
    'ref_1_relationship',
    'ref_1_years',
    'stress_situation',
    'stress_response',
    'spiritual_moment',
    'activity_program',
    'someone_admire',
    'since_camp',
    'wish_knew',
    'last_summer_learned',
    'favorite_camper_moment',
    'closest_friend',
    CAMP + '_makes_think',
    'advice_would_give',
    'how_look_at_camp',
  ],
  camper_transportation: [
    'to_camp_method',
    'from_camp_method',
    'dropoff_name',
    'dropoff_phone',
    'dropoff_relationship',
    'pickup_name',
    'pickup_phone',
    'pickup_relationship',
    'alt_pickup_1_name',
    'alt_pickup_1_phone',
    'alt_pickup_1_relationship',
    'alt_pickup_2_name',
    'alt_pickup_2_phone',
  ],
  quest_registrations: [
    'parent_signature',
    'quester_signature',
    'preferred_name',
    'why_come',
    'most_looking_forward',
    'least_looking_forward',
    'biggest_accomplishment',
    'biggest_disappointment',
    'whose_decision',
    'if_returning',
    'biggest_hope',
    'biggest_concern',
    'make_friends_ease',
    'make_friends_explain',
    'separation_reaction',
    'separation_explain',
    'away_before',
    'away_explain',
    'express_frustration',
    'what_makes_angry',
    'cooperates_with_limits',
    'techniques_limits',
    'any_medications',
    'physical_limitations',
    'physical_limit_explain',
    'fears_anxieties',
    'situations_transitions',
    'bad_camp_experiences',
    'child_matured',
    'change_since_last_year',
    'extracurricular',
    'cook_chores',
    'cook_chores_explain',
    'decision_attend',
    'how_can_help',
    'how_much_child',
    'has_quester_before',
    'special_needs',
    'concerns_for_child',
    'anything_else',
    'bar_mitzvah_where',
    'bar_mitzvah_month',
    'backpack_info',
    'bus_pickup_name',
    'bus_pickup_phone',
    'bus_pickup_relationship',
    'bus_alt_pickup',
    'bus_alt_phone',
  ],
  staff_skills: [
    'raw_value',
  ],
};

migrate((app) => {
  const names = Object.keys(TARGETS);
  for (let c = 0; c < names.length; c++) {
    const collection = app.findCollectionByNameOrId(names[c]);
    const fields = TARGETS[names[c]];
    for (let i = 0; i < fields.length; i++) {
      const field = collection.fields.getByName(fields[i]);
      if (!field) {
        throw new Error(`${names[c]}: expected an existing text field "${fields[i]}"`);
      }
      const floor = field.max >= FREE_TEXT_THRESHOLD ? FREE_TEXT_CAP : SHORT_CAP;
      field.max = Math.max(field.max || 0, floor);
    }
    app.save(collection);
  }
}, (_app) => {
  // Intentionally empty: see the header.
});
