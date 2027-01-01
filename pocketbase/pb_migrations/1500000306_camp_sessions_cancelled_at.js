/// <reference path="../pb_data/types.d.ts" />
/**
 * camp_sessions.cancelled_at: when staff marked the session cancelled. Empty means it runs.
 * Dependencies: camp_sessions (1500000013), lodging_session_status (1500000142)
 *
 * Kindred-owned, for a session of any type in any season: the CampMinder sync never writes it, and never deletes or
 * retires a session that carries it (sync/session_references.go).
 *
 * An all-gender session ("ag") and an Adult Registration ("family_adult") take the answer of the session they belong
 * to, so the same date is on all of them and `cancelled_at = ''` is right for every reader.
 *
 * Copies the weekends marked so far from lodging_session_status, dated when the mark was last saved. That table stays
 * as it is and in use; lodging/session_cancelled.go keeps the two in step.
 *
 * Who may write it: registration.manage (owner ruling 379), this one field. The rule names every other field of the
 * table, so a migration that adds a field to camp_sessions adds it to the rule too, or anyone with
 * registration.manage could write it; TestOnlyRegistrationManageMarksASessionCancelled fails until it does.
 */
const ADMIN = "@request.auth.is_admin = true"
const REGISTRATION_MANAGE = '@request.auth.cached_permissions ~ "registration.manage"'
const FIELD = "cancelled_at"

migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("camp_sessions")
    const onlyTheMark = [REGISTRATION_MANAGE]
    for (let i = 0; i < collection.fields.length; i++) {
      const name = collection.fields[i].name
      if (name !== "id" && name !== FIELD) onlyTheMark.push(`@request.body.${name}:isset = false`)
    }
    collection.fields.add(
      new Field({ type: "date", name: FIELD, required: false, presentable: false, min: "", max: "" })
    )
    collection.updateRule = `${ADMIN} || (${onlyTheMark.join(" && ")})`
    app.save(collection)

    app
      .db()
      .newQuery(
        `UPDATE camp_sessions SET cancelled_at = s.updated
         FROM lodging_session_status AS s
         WHERE s.session_cm_id = camp_sessions.cm_id AND s.year = camp_sessions.year AND s.status = 'cancelled'`
      )
      .execute()
    app
      .db()
      .newQuery(
        `UPDATE camp_sessions SET cancelled_at = main.cancelled_at
         FROM camp_sessions AS main
         WHERE camp_sessions.session_type IN ('ag', 'family_adult')
           AND main.cm_id = camp_sessions.parent_id AND main.year = camp_sessions.year`
      )
      .execute()
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("camp_sessions")
    collection.updateRule = ADMIN
    collection.fields.removeByName(FIELD)
    app.save(collection)
  }
)
