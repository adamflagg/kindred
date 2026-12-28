/// <reference path="../pb_data/types.d.ts" />
/**
 * camp_sessions name fields: what Kindred calls a session, in its own season.
 *
 *   short_name       most pages, 28 characters at most ("AG 2 (7-8)")
 *   tiny_name        a cell with no room, 12 at most ("AG 2"); blank means the short name
 *   names_given_for  the CampMinder name the two were given for. When `name` no longer reads this, CampMinder
 *                    renamed the session, and Manage > Registration asks staff to look at the two again.
 *
 * Kindred-owned: the CampMinder sync never writes them. A new season's session takes the names of the session it
 * continues, and staff change them on Manage > Registration. The endpoint checks the two lengths; the caps here only
 * bound the columns.
 */
const NAME_FIELDS = { short_name: 100, tiny_name: 100, names_given_for: 5000 }

migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("camp_sessions")
    for (const [name, max] of Object.entries(NAME_FIELDS)) {
      collection.fields.add(
        new Field({ type: "text", name: name, required: false, presentable: false, min: 0, max: max, pattern: "" })
      )
    }
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("camp_sessions")
    for (const name of Object.keys(NAME_FIELDS)) {
      collection.fields.removeByName(name)
    }
    app.save(collection)
  }
)
