/// <reference path="../pb_data/types.d.ts" />
/**
 * The stored defaults of two request-source weights catch up with their shipped values: Parent
 * Request Importance 1.5 to 1.75, Internal Notes Importance 0.8 to 1.
 *
 * 1500000104 moved the two values and left `metadata.default_value` behind, so on a database older
 * than it, Reset to Defaults on Summer Setup put the old weights back. New installs seed both right
 * (1500000011) and are not changed.
 *
 * Only `metadata.default_value` changes, and only where it still holds the old default. The value in
 * use is never touched.
 *
 * Down puts the old defaults back wherever the shipped ones stand, on a new install too: nothing in
 * the row says which kind of database it is.
 */
migrate(
  (app) => {
    const defaults = [
      { key: "share_bunk_with", was: 1.5, now: 1.75 },
      { key: "internal_notes", was: 0.8, now: 1 },
    ]
    for (const { key, was, now } of defaults) {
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
      if (metadata.default_value !== was) continue
      metadata.default_value = now
      row.set("metadata", metadata)
      app.save(row)
    }
  },
  (app) => {
    const defaults = [
      { key: "share_bunk_with", was: 1.5, now: 1.75 },
      { key: "internal_notes", was: 0.8, now: 1 },
    ]
    for (const { key, was, now } of defaults) {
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
      if (metadata.default_value !== now) continue
      metadata.default_value = was
      row.set("metadata", metadata)
      app.save(row)
    }
  },
)
