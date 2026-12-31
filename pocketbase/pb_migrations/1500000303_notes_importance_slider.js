/// <reference path="../pb_data/types.d.ts" />
/**
 * Bunking Notes Importance and Internal Notes Importance are drawn as sliders, like the other
 * request-source weights beside them on Summer Setup.
 *
 * Both run from 0.5 to 3 and start at 1. The seed (1500000011) drew every setting that starts at 0
 * or 1 as an on/off switch, so a click wrote 0 (the solver then ignores those requests) or 1, and no
 * other weight could be picked. The seed is fixed too; this repairs databases it already filled.
 *
 * Only `metadata.component_type` and `metadata.component_config` change, never a stored value. A row
 * that is already a slider is left alone: older databases seeded internal notes at 0.8.
 *
 * Down puts the switch back where the seed drew one, which is where the default is 0 or 1.
 */
migrate(
  (app) => {
    for (const key of ["bunking_notes", "internal_notes"]) {
      let row = null
      try {
        row = app.findFirstRecordByFilter(
          "config",
          `category = "objective" && subcategory = "source_multipliers" && config_key = "${key}"`,
        )
      } catch {
        // No such row: findFirstRecordByFilter throws on no match.
      }
      if (!row) continue

      // getString, because get() hands a JSON field over as bytes.
      const metadata = JSON.parse(row.getString("metadata") || "{}") || {}
      if (metadata.component_type !== "toggle") continue
      metadata.component_type = "slider"
      metadata.component_config = { min: 0.5, max: 3, step: 0.1, showValue: true }
      row.set("metadata", metadata)
      app.save(row)
    }
  },
  (app) => {
    for (const key of ["bunking_notes", "internal_notes"]) {
      let row = null
      try {
        row = app.findFirstRecordByFilter(
          "config",
          `category = "objective" && subcategory = "source_multipliers" && config_key = "${key}"`,
        )
      } catch {
        // No such row: findFirstRecordByFilter throws on no match.
      }
      if (!row) continue

      const metadata = JSON.parse(row.getString("metadata") || "{}") || {}
      if (metadata.default_value !== 0 && metadata.default_value !== 1) continue
      metadata.component_type = "toggle"
      metadata.component_config = {}
      row.set("metadata", metadata)
      app.save(row)
    }
  },
)
