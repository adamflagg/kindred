/// <reference path="../pb_data/types.d.ts" />
/**
 * Seventeen settings leave Summer > Setup, and the seven that stay say what they do.
 *
 * Twelve did nothing: the eight of Request Processing (the values are constants in
 * phase2_resolution_service.py), Socialize Preference Importance (the solver gives an age preference no
 * points), and three rows only an older database has (soft grade and age spread, Solver Time Limit).
 * Five became constants at their shipped values: Level Progression's switch and its 800 points
 * (LEVEL_REGRESSION_PENALTY in bunking/solver/constants.py), Auto-Apply Results and its delay (Optimize
 * saves its result at once), and the First-Pick Boost.
 *
 * Up makes a new install and an old database the same. The seeds (1500000011, 1500000012) were edited in
 * place over time, so rows on an old database differ from a new one's, and its config_sections has no
 * cabin-occupancy: everything about the seven but their value is set, whatever it held. The value in use is
 * never touched. A heading that none of the seven stands under goes.
 *
 * Down puts the seventeen rows back at their shipped values, with their headings: an older API refuses to
 * start without the ones in its CONFIG_SCHEMA. Rows that are there are left alone. The new words and the
 * finer step of the seven stay, since no older code reads them.
 */

const SETTINGS_THAT_STAY = [
  {
    key: "objective.source_multipliers.share_bunk_with",
    description: "How much weight to give parents' bunk-with requests",
    metadata: {
      data_type: "float",
      default_value: 1.75,
      min_value: 0.5,
      max_value: 3,
      friendly_name: "Parent Request Importance",
      tooltip: "One wish per family is kept whatever the weight, if it is possible.",
      section: "request-weighting",
      display_order: 1,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0.5, max: 3, step: 0.05, showValue: true },
    },
  },
  {
    key: "objective.source_multipliers.do_not_share_with",
    description: "How much weight to give keep-apart requests from parents",
    metadata: {
      data_type: "float",
      default_value: 1.5,
      min_value: 0.5,
      max_value: 3,
      friendly_name: "Safety Concern Importance",
      tooltip: "Staff keep-aparts do not go by this weight.",
      section: "request-weighting",
      display_order: 2,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0.5, max: 3, step: 0.05, showValue: true },
    },
  },
  {
    key: "objective.source_multipliers.bunking_notes",
    description: "How much weight to give bunking notes",
    metadata: {
      data_type: "float",
      default_value: 1,
      min_value: 0.5,
      max_value: 3,
      friendly_name: "Bunking Notes Importance",
      tooltip: "Weight multiplier for bunking notes from registration (higher = more important)",
      section: "request-weighting",
      display_order: 3,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0.5, max: 3, step: 0.05, showValue: true },
    },
  },
  {
    key: "objective.source_multipliers.internal_notes",
    description: "How much weight to give internal staff notes",
    metadata: {
      data_type: "float",
      default_value: 1,
      min_value: 0.5,
      max_value: 3,
      friendly_name: "Internal Notes Importance",
      tooltip: "Weight multiplier for internal staff notes (higher = more important)",
      section: "request-weighting",
      display_order: 4,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0.5, max: 3, step: 0.05, showValue: true },
    },
  },
  {
    key: "objective.mutual_request_boost",
    description: "Multiplier applied to bunk_with requests when both directions exist (A→B AND B→A both filed as bunk_with). Always on; set to 1.0 to disable the boost without removing the code path. Stacks multiplicatively with source_multipliers and diminishing-returns weights.",
    metadata: {
      data_type: "float",
      default_value: 2,
      min_value: 1,
      max_value: 10,
      friendly_name: "Mutual Request Boost",
      tooltip: "Extra weight when both families name each other as bunk-with picks. 2.0 doubles the request's objective score; 1.0 disables the boost.",
      section: "request-weighting",
      display_order: 5,
      business_category: "solver",
      component_type: "number",
      component_config: {},
    },
  },
  {
    key: "constraint.age_spread.preferred_bonus",
    description: "Bonus for cabins whose campers are within 18 months of each other",
    metadata: {
      data_type: "integer",
      default_value: 500,
      min_value: 0,
      max_value: 10000,
      friendly_name: "Preferred Age Spread Bonus",
      tooltip: "Points for each cabin whose campers are within 18 months of each other. Higher makes the solver try harder for close ages. 0 turns it off.",
      section: "age-grade",
      display_order: 1,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0, max: 10000, step: 100, showValue: true },
    },
  },
  {
    key: "constraint.cabin_minimum_occupancy.penalty",
    description: "Points lost for each camper a cabin in use is short of 10",
    metadata: {
      data_type: "integer",
      default_value: 2000,
      min_value: 0,
      max_value: 10000,
      friendly_name: "Under-Occupancy Penalty",
      tooltip: "Points lost for each camper a cabin in use is short of 10",
      section: "cabin-occupancy",
      display_order: 1,
      business_category: "solver",
      component_type: "number",
      component_config: { min: 0, max: 10000, step: 100 },
    },
  },
]

const HEADINGS_THAT_STAY = [
  {
    section_key: "age-grade",
    title: "Age & Grade Policies",
    description: "Set limits for age and grade mixing in cabins",
    display_order: 4,
  },
  {
    section_key: "request-weighting",
    title: "Request Source Importance",
    description: "Adjust the relative importance of different request sources",
    display_order: 8,
  },
  {
    section_key: "cabin-occupancy",
    title: "Cabin Minimum Occupancy",
    description: "What a cabin with fewer than 10 campers costs",
    display_order: 13,
  },
]

// Each stood at its default_value, which is what Down gives it.
const SETTINGS_THAT_LEAVE = [
  {
    key: "constraint.level_progression.no_regression",
    description: "Prevent campers from moving to lower level bunks",
    metadata: {
      data_type: "integer",
      default_value: 1,
      friendly_name: "Prevent Level Regression",
      tooltip: "Prevent returning campers from being placed in lower level bunks than previous year",
      section: "level-progression",
      display_order: 1,
      business_category: "solver",
      component_type: "toggle",
      component_config: {},
    },
  },
  {
    key: "constraint.level_progression.no_regression_penalty",
    description: "Penalty for campers regressing to lower levels",
    metadata: {
      data_type: "integer",
      default_value: 800,
      min_value: 0,
      max_value: 10000,
      friendly_name: "Regression Penalty",
      tooltip: "Penalty weight for placing camper in lower level than previous year",
      section: "level-progression",
      display_order: 2,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0, max: 10000, step: 100, showValue: true },
    },
  },
  {
    key: "objective.enable_first_boost",
    description: "When true, the request flagged 'first pick' by the sync producer (csv-position 1 OR has priority keyword) is sorted to slot 0 of the diminishing-returns stack. When false, slot 0 falls to insertion order — useful for A/B-testing whether the first-pick boost actually improves outcomes.",
    metadata: {
      data_type: "integer",
      default_value: 1,
      min_value: 0,
      max_value: 1,
      friendly_name: "Enable First-Pick Boost",
      tooltip: "Give the family's first picked friend the slot-0 multiplier in the objective. Toggle off to A/B-test whether the boost helps.",
      section: "request-weighting",
      display_order: 1,
      business_category: "solver",
      component_type: "toggle",
      component_config: {},
    },
  },
  {
    key: "objective.source_multipliers.socialize_preference",
    description: "How much weight to give socialization preferences",
    metadata: {
      data_type: "float",
      default_value: 0.6,
      min_value: 0.5,
      max_value: 3,
      friendly_name: "Socialize Preference Importance",
      tooltip: "Weight multiplier for socialization preferences (higher = more important)",
      section: "request-weighting",
      display_order: 5,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0.5, max: 3, step: 0.1, showValue: true },
    },
  },
  {
    key: "solver.auto_apply_enabled",
    description: "Automatically apply solver results without confirmation prompt",
    metadata: {
      data_type: "integer",
      default_value: 1,
      min_value: 0,
      max_value: 1,
      friendly_name: "Auto-Apply Results",
      tooltip: "Automatically apply solver results without confirmation prompt",
      section: "solver-execution",
      display_order: 1,
      business_category: "solver",
      component_type: "toggle",
      component_config: { onLabel: "Enabled", offLabel: "Disabled" },
    },
  },
  {
    key: "solver.auto_apply_timeout",
    description: "Delay in seconds before auto-applying results (0 = immediate)",
    metadata: {
      data_type: "integer",
      default_value: 0,
      min_value: 0,
      max_value: 30,
      friendly_name: "Auto-Apply Delay (seconds)",
      tooltip: "Seconds to wait before auto-applying results (0 = immediate)",
      section: "solver-execution",
      display_order: 2,
      business_category: "solver",
      component_type: "number",
      component_config: { min: 1, max: 300, step: 1, suffix: " seconds" },
    },
  },
  {
    key: "solver.time_limit.seconds",
    description: "Maximum time in seconds for solver to find a solution",
    metadata: {
      data_type: "integer",
      default_value: 60,
      min_value: 1,
      max_value: 600,
      friendly_name: "Solver Time Limit",
      tooltip: "Maximum time in seconds for solver to find a solution",
      section: "solver-execution",
      display_order: 3,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 1, max: 600, step: 1, showValue: true },
    },
  },
  {
    key: "soft.grade_spread.penalty",
    description: "Penalty for soft grade spread constraint",
    metadata: {
      data_type: "integer",
      default_value: 3000,
      min_value: 0,
      max_value: 10000,
      friendly_name: "Soft Grade Spread Penalty",
      tooltip: "Penalty for soft grade spread violations",
      section: "age-grade",
      display_order: 10,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0, max: 10000, step: 100, showValue: true },
    },
  },
  {
    key: "soft.age_spread.penalty",
    description: "Penalty for soft age spread constraint",
    metadata: {
      data_type: "integer",
      default_value: 2500,
      min_value: 0,
      max_value: 10000,
      friendly_name: "Soft Age Spread Penalty",
      tooltip: "Penalty for soft age spread violations",
      section: "age-grade",
      display_order: 11,
      business_category: "solver",
      component_type: "slider",
      component_config: { min: 0, max: 10000, step: 100, showValue: true },
    },
  },
  {
    key: "smart_local_resolution.enabled",
    description: "Enable smart name resolution using social graph analysis",
    metadata: {
      data_type: "integer",
      default_value: 1,
      min_value: 0,
      max_value: 1,
      friendly_name: "Enable Smart Name Resolution",
      tooltip: "Use social graph analysis for ambiguous name resolution",
      section: "smart-resolution",
      display_order: 1,
      business_category: "processing",
      component_type: "toggle",
      component_config: { onLabel: "Enabled", offLabel: "Disabled" },
    },
  },
  {
    key: "smart_local_resolution.significant_connection_threshold",
    description: "Minimum connections to consider a relationship significant",
    metadata: {
      data_type: "integer",
      default_value: 5,
      min_value: 1,
      max_value: 20,
      friendly_name: "Significant Connection Threshold",
      tooltip: "Minimum connections to consider a relationship significant",
      section: "smart-resolution",
      display_order: 2,
      business_category: "processing",
      component_type: "slider",
      component_config: { min: 0, max: 100, step: 1, showValue: true, suffix: "%" },
    },
  },
  {
    key: "smart_local_resolution.min_connections_for_auto_resolve",
    description: "Minimum social connections required for automatic name resolution",
    metadata: {
      data_type: "integer",
      default_value: 3,
      min_value: 1,
      max_value: 10,
      friendly_name: "Min Connections for Auto-Resolution",
      tooltip: "Minimum social connections required for automatic name resolution",
      section: "smart-resolution",
      display_order: 3,
      business_category: "processing",
      component_type: "slider",
      component_config: { min: 1, max: 10, step: 1, showValue: true },
    },
  },
  {
    key: "smart_local_resolution.connection_score_weight",
    description: "Weight given to social connection scores (0.0-1.0)",
    metadata: {
      data_type: "float",
      default_value: 0.7,
      min_value: 0,
      max_value: 1,
      friendly_name: "Connection Score Weight",
      tooltip: "Weight given to social connection scores (0.0-1.0)",
      section: "smart-resolution",
      display_order: 4,
      business_category: "processing",
      component_type: "slider",
      component_config: { min: 0, max: 10, step: 0.1, showValue: true, precision: 1 },
    },
  },
  {
    key: "smart_local_resolution.min_confidence_for_auto_resolve",
    description: "Minimum confidence score to automatically resolve ambiguous names",
    metadata: {
      data_type: "float",
      default_value: 0.85,
      min_value: 0.5,
      max_value: 1,
      friendly_name: "Min Confidence for Auto-Resolution",
      tooltip: "Minimum confidence score to automatically resolve ambiguous names",
      section: "smart-resolution",
      display_order: 5,
      business_category: "processing",
      component_type: "slider",
      component_config: { min: 0.5, max: 1, step: 0.1, showValue: true },
    },
  },
  {
    key: "smart_local_resolution.mutual_request_bonus",
    description: "Bonus points when both campers request each other",
    metadata: {
      data_type: "integer",
      default_value: 10,
      min_value: 0,
      max_value: 50,
      friendly_name: "Mutual Request Bonus",
      tooltip: "Bonus points when both campers request each other",
      section: "smart-resolution",
      display_order: 6,
      business_category: "processing",
      component_type: "slider",
      component_config: { min: 0, max: 50, step: 1, showValue: true },
    },
  },
  {
    key: "smart_local_resolution.common_friends_weight",
    description: "Weight multiplier for common friends in social scoring",
    metadata: {
      data_type: "integer",
      default_value: 1,
      min_value: 0,
      max_value: 2,
      friendly_name: "Common Friends Weight",
      tooltip: "Weight multiplier for common friends in social scoring",
      section: "smart-resolution",
      display_order: 7,
      business_category: "processing",
      component_type: "slider",
      component_config: { min: 0, max: 10, step: 0.1, showValue: true, precision: 1 },
    },
  },
  {
    key: "smart_local_resolution.historical_bunking_weight",
    description: "Weight for historical bunking patterns in scoring",
    metadata: {
      data_type: "float",
      default_value: 0.8,
      min_value: 0,
      max_value: 2,
      friendly_name: "Historical Bunking Weight",
      tooltip: "Weight for historical bunking patterns in scoring",
      section: "smart-resolution",
      display_order: 8,
      business_category: "processing",
      component_type: "slider",
      component_config: { min: 0, max: 10, step: 0.1, showValue: true, precision: 1 },
    },
  },
]

const HEADINGS_OF_THOSE = [
  {
    section_key: "level-progression",
    title: "Level Progression",
    description: "Rules for returning campers and bunk level assignments",
    display_order: 6,
  },
  {
    section_key: "solver-execution",
    title: "Solver Execution",
    description: "Configure how the solver runs and applies results",
    display_order: 9,
  },
  {
    section_key: "smart-resolution",
    title: "Smart Name Resolution (NetworkX)",
    description: "AI-powered social graph analysis for resolving ambiguous requests",
    display_order: 10,
  },
]

// "objective.enable_first_boost" has no subcategory, "constraint.age_spread.preferred_bonus" has one.
const columnsOf = (key) => {
  const parts = key.split(".")
  return { category: parts[0], subcategory: parts.length === 3 ? parts[1] : "", config_key: parts[parts.length - 1] }
}

const findSetting = (app, key) => {
  const { category, subcategory, config_key } = columnsOf(key)
  return app.findRecordsByFilter(
    "config",
    "category = {:category} && subcategory = {:subcategory} && config_key = {:config_key}",
    "",
    1,
    0,
    { category, subcategory, config_key },
  )[0]
}

const findHeading = (app, key) =>
  app.findRecordsByFilter("config_sections", "section_key = {:key}", "", 1, 0, { key })[0]

const saveHeading = (app, record, heading) => {
  for (const [field, value] of Object.entries(heading)) record.set(field, value)
  record.set("expanded_by_default", false)
  app.save(record)
}

migrate(
  (app) => {
    for (const { key } of SETTINGS_THAT_LEAVE) {
      const row = findSetting(app, key)
      if (row) app.delete(row)
    }

    for (const { key, description, metadata } of SETTINGS_THAT_STAY) {
      const row = findSetting(app, key)
      if (!row) continue
      row.set("description", description)
      row.set("metadata", { source: "default_config", ...metadata })
      app.save(row)
    }

    const staying = HEADINGS_THAT_STAY.map((heading) => heading.section_key)
    for (const record of app.findRecordsByFilter("config_sections", "", "", 0, 0)) {
      if (!staying.includes(record.getString("section_key"))) app.delete(record)
    }
    const headings = app.findCollectionByNameOrId("config_sections")
    for (const heading of HEADINGS_THAT_STAY) {
      saveHeading(app, findHeading(app, heading.section_key) || new Record(headings), heading)
    }
  },
  (app) => {
    const settings = app.findCollectionByNameOrId("config")
    for (const { key, description, metadata } of SETTINGS_THAT_LEAVE) {
      if (findSetting(app, key)) continue
      const row = new Record(settings)
      for (const [column, value] of Object.entries(columnsOf(key))) row.set(column, value)
      row.set("description", description)
      row.set("metadata", { source: "default_config", ...metadata })
      row.set("value", metadata.default_value)
      app.save(row)
    }

    const headings = app.findCollectionByNameOrId("config_sections")
    for (const heading of HEADINGS_OF_THOSE) {
      if (!findHeading(app, heading.section_key)) saveHeading(app, new Record(headings), heading)
    }
  },
)
