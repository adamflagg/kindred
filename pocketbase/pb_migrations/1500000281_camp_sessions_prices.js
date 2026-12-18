/// <reference path="../pb_data/types.d.ts" />
/**
 * camp_sessions price fields (#3048): a session carries its own price.
 *
 *   price                 the session fee
 *   family_rate_standard  Family Camp rate for a standard attendee
 *   family_rate_infant    Family Camp rate for an infant
 *
 * Kindred-owned: the CampMinder sync never writes them. PocketBase stores a blank number as 0, so a
 * stored 0 = no price; a price is > 0 (the endpoint refuses 0 and below). The fields are optional.
 * Money may carry cents, so onlyInt is false. min 0, no max (null: on a number field max 0 would
 * reject every positive value).
 */
const PRICE_FIELDS = ["price", "family_rate_standard", "family_rate_infant"]

migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("camp_sessions")
    for (const name of PRICE_FIELDS) {
      collection.fields.add(
        new Field({
          type: "number",
          name: name,
          required: false,
          presentable: false,
          onlyInt: false,
          min: 0,
          max: null,
        })
      )
    }
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("camp_sessions")
    for (const name of PRICE_FIELDS) {
      collection.fields.removeByName(name)
    }
    app.save(collection)
  }
)
