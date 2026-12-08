/// <reference path="../pb_data/types.d.ts" />
/**
 * Who pays, PR 1 of 4 ("add and fill"): the new fields, the season fund terms, and a backfill BY RULE. Nothing reads
 * the new fields yet; the old ones stay as they are until PR 4 drops them.
 *
 * aid_sources.payer      -- who pays a CampMinder line: '' = undecided, 'not_aid' = never counted (reserved: no fund
 *                           may take that key), otherwise a fund's key (aid_grantors.key). Not per season: a line
 *                           name means one program, and re-pointing one is a correction that reaches its history.
 * aid_sources.decided_at -- when payer last changed. The check that asks "did anything pricing this request change
 *                           after it was decided" reads this, not the record's `updated`.
 * aid_grantors.notes     -- optional, staff-facing. (A "fund" is an aid_grantors row; the camp's own programs are
 *                           funds too, on the camp side.)
 * aid_fund_terms         -- what a fund IS in a season, one row per fund per year (unique together): side, by_request,
 *                           program_families, incentive, pays_after_camp_aid (shown as "Pays last"), aid_form_question
 *                           and changed_at. A season reads its own row, else the latest earlier one; an edit to one
 *                           season pins the later inheriting seasons first, so it changes no other season. All five
 *                           rules are null: only the superuser (FastAPI, the Go sync) reads or writes it.
 *
 * The backfill decides every line from the old fields, never by a name (the repository is public):
 *   camp, counts as aid                   -> own_aid, one new generic camp-side fund ("Camp's own aid"),
 *                                            by request, need-based, no program list. Staff rename it later.
 *   camp, does not count                  -> not_aid (application markers, placeholders)
 *   outside or incentive, does not count  -> not_aid
 *   outside or incentive, with a grantor  -> that grantor, which becomes an outside fund
 *   outside or incentive, no grantor      -> STOP
 *   unknown                               -> '' (undecided)
 * Each fund gets ONE terms row at 2017, which every later season inherits. An outside fund's program_families is the
 * sorted union of its lines' families (lines with none add nothing). Lines that carry DIFFERENT non-empty family sets
 * -> STOP: it stands in for the spec's "two pools" check without needing a season's rules (compared as sorted sets;
 * a line with no families does not vote). Incentive is its lines' flag; aid_form_question
 * comes from its lines' source_family (one_happy_camper -> one_happy_camper, synagogue_federation -> synagogue);
 * pays_after_camp_aid is copied from the grantor. Mixed incentive flags or both form questions -> STOP. So is a line
 * naming a grantor that does not exist, the reserved key, or the camp-side fund, and so is an own_aid grantor that
 * already exists: the backfill makes that fund, and never guesses that one it did not make is it (down deletes the one
 * it made).
 *
 * Every object keyed by a stored value (a grantor key, a family, a source_family) is made with Object.create(null), so
 * a key such as "constructor" or "__proto__" is an ordinary entry, never an inherited property.
 *
 * Any STOP throws with the whole list BEFORE a record is written, and the migration's transaction rolls the schema
 * back with it: the backfill never defaults, and a stopped boot is fixed by hand, then re-run.
 *
 * Timestamps keep what the old records said, so the change check sees no change from the migration: decided_at is the
 * line's `updated`; a grantor's terms changed_at is the grantor's `updated`; own_aid's is the latest `updated` among the
 * lines it absorbs ('' when none). The lines are written by SQL, not a record save, so their own `updated` (which that
 * check reads today) does not move either. For the same reason the new own_aid grantor's created and updated are set,
 * by SQL, to its terms row's changed_at (left at the save's own time when it absorbs no line). The old fields are not
 * touched, and nothing is deleted.
 */

const OWN_AID = "own_aid"
const NOT_AID = "not_aid"
const TERMS_YEAR = 2017
const FORM_QUESTION_BY_FAMILY = Object.assign(Object.create(null), {
  one_happy_camper: "one_happy_camper",
  synagogue_federation: "synagogue",
})

/** An empty object with no prototype: a stored value used as a key never reads an inherited property. */
function emptyMap() {
  return Object.create(null)
}

/** A fund's votes, every map prototype-free. */
function emptyVote() {
  return { families: emptyMap(), familySets: emptyMap(), incentive: emptyMap(), questions: emptyMap() }
}

/** A line's implied_program_families as a string array; null when the stored value is not a list. */
function readFamilies(row) {
  const text = row.getString("implied_program_families")
  if (!text || text === "null") {
    return []
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (_parseErr) {
    return null
  }
  if (!Array.isArray(parsed) || parsed.some((f) => typeof f !== "string")) {
    return null
  }
  return parsed
}

/**
 * Every line's payer and every fund's 2017 terms, decided from the old fields, with the STOP list. Reads only.
 */
function decideWhoPays(sourceRows, grantorRows) {
  const stops = []
  const grantorByKey = emptyMap()
  for (const grantor of grantorRows) {
    grantorByKey[grantor.getString("key")] = grantor
  }
  if (grantorByKey[NOT_AID]) {
    stops.push({ grantor: NOT_AID, reason: "a grantor holds the reserved key" })
  }
  if (grantorByKey[OWN_AID]) {
    stops.push({ grantor: OWN_AID, reason: "an own_aid grantor already exists; the backfill makes that fund itself" })
  }

  const payers = []
  const votes = emptyMap() // outside fund key -> { families, familySets, incentive, questions }
  let ownAidChangedAt = ""
  const sorted = sourceRows.slice().sort((a, b) => (a.getString("description_key") < b.getString("description_key") ? -1 : 1))
  for (const row of sorted) {
    const key = row.getString("description_key")
    const funderType = row.getString("funder_type")
    const counts = row.getBool("counts_as_aid")
    const grantorKey = row.getString("grantor_key")
    let payer
    if (funderType === "unknown") {
      payer = ""
    } else if (funderType === "camp") {
      payer = counts ? OWN_AID : NOT_AID
      if (counts && row.getString("updated") > ownAidChangedAt) {
        ownAidChangedAt = row.getString("updated")
      }
    } else if (funderType === "outside" || funderType === "incentive") {
      if (!counts) {
        payer = NOT_AID
      } else if (grantorKey === "") {
        stops.push({ source: key, reason: "an outside line that counts as aid names no grantor" })
        continue
      } else if (grantorKey === NOT_AID || grantorKey === OWN_AID) {
        stops.push({ source: key, reason: "an outside line names a reserved or camp-side fund key" })
        continue
      } else if (!grantorByKey[grantorKey]) {
        stops.push({ source: key, reason: "the line's grantor does not exist" })
        continue
      } else {
        payer = grantorKey
        const families = readFamilies(row)
        if (families === null) {
          stops.push({ source: key, reason: "implied_program_families is not a list" })
          continue
        }
        const vote = votes[grantorKey] || (votes[grantorKey] = emptyVote())
        for (const family of families) {
          vote.families[family] = true
        }
        if (families.length > 0) {
          const familySet = Array.from(new Set(families)).sort().join(",")
          vote.familySets[familySet] = true
        }
        vote.incentive[String(row.getBool("incentive"))] = true
        const question = FORM_QUESTION_BY_FAMILY[row.getString("source_family")]
        if (question) {
          vote.questions[question] = true
        }
      }
    } else {
      stops.push({ source: key, reason: "funder_type has no rule" })
      continue
    }
    payers.push({ id: row.id, payer: payer })
  }

  const terms = [
    {
      fund_key: OWN_AID,
      side: "camp",
      by_request: true,
      program_families: [],
      incentive: false,
      pays_after_camp_aid: false,
      aid_form_question: "",
      changed_at: ownAidChangedAt,
    },
  ]
  const outsideKeys = Object.keys(grantorByKey).filter((k) => k !== OWN_AID && k !== NOT_AID).sort()
  for (const fundKey of outsideKeys) {
    const vote = votes[fundKey] || emptyVote()
    const incentiveFlags = Object.keys(vote.incentive)
    const questions = Object.keys(vote.questions).sort()
    if (Object.keys(vote.familySets).length > 1) {
      stops.push({ grantor: fundKey, reason: "its lines carry different program families" })
    }
    if (incentiveFlags.length > 1) {
      stops.push({ grantor: fundKey, reason: "its lines disagree on incentive" })
    }
    if (questions.length > 1) {
      stops.push({ grantor: fundKey, reason: "its lines answer both aid form questions" })
    }
    const grantor = grantorByKey[fundKey]
    terms.push({
      fund_key: fundKey,
      side: "outside",
      by_request: false,
      program_families: Object.keys(vote.families).sort(),
      incentive: incentiveFlags.length === 1 && incentiveFlags[0] === "true",
      pays_after_camp_aid: grantor.getBool("pays_after_camp_aid"),
      aid_form_question: questions.length === 1 ? questions[0] : "",
      changed_at: grantor.getString("updated"),
    })
  }
  return { payers: payers, terms: terms, stops: stops, ownAidChangedAt: ownAidChangedAt }
}

migrate((app) => {
  const sources = app.findCollectionByNameOrId("aid_sources")
  sources.fields.add(new Field({ type: "text", name: "payer", required: false, presentable: false, min: 0, max: 60, pattern: "" }))
  sources.fields.add(new Field({ type: "date", name: "decided_at", required: false, presentable: false, min: "", max: "" }))
  app.save(sources)

  const grantors = app.findCollectionByNameOrId("aid_grantors")
  grantors.fields.add(new Field({ type: "text", name: "notes", required: false, presentable: false, min: 0, max: 2000, pattern: "" }))
  app.save(grantors)

  const fundTerms = new Collection({
    type: "base",
    name: "aid_fund_terms",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "fund_key", required: true, presentable: true, min: 1, max: 60, pattern: "^[a-z][a-z0-9_]*$" },
      { type: "number", name: "year", required: true, presentable: false, min: 2017, max: 2100, onlyInt: true },
      { type: "select", name: "side", required: true, presentable: false, values: ["camp", "outside"], maxSelect: 1 },
      { type: "bool", name: "by_request", required: false, presentable: false },
      { type: "json", name: "program_families", required: false, presentable: false, maxSize: 2000 },
      { type: "bool", name: "incentive", required: false, presentable: false },
      { type: "bool", name: "pays_after_camp_aid", required: false, presentable: false },
      { type: "select", name: "aid_form_question", required: false, presentable: false, values: ["one_happy_camper", "synagogue"], maxSelect: 1 },
      { type: "date", name: "changed_at", required: false, presentable: false, min: "", max: "" },
      { type: "autodate", name: "created", required: false, presentable: false, onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", required: false, presentable: false, onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX `idx_aid_fund_terms_fund_key_year` ON `aid_fund_terms` (`fund_key`, `year`)"],
  })
  app.save(fundTerms)

  // Decide everything first; write nothing until there is nothing left to stop on.
  const decided = decideWhoPays(
    app.findRecordsByFilter("aid_sources", "id != ''", "", 0, 0),
    app.findRecordsByFilter("aid_grantors", "id != ''", "", 0, 0),
  )
  if (decided.stops.length > 0) {
    throw new Error("who-pays backfill stopped: " + JSON.stringify(decided.stops))
  }

  // No own_aid grantor exists (that STOPs above), so this is the one down deletes.
  const ownAid = new Record(grantors)
  ownAid.set("key", OWN_AID)
  ownAid.set("name", "Camp's own aid")
  ownAid.set("covers_canteen", "unknown")
  ownAid.set("notes", "")
  app.save(ownAid)
  // Dated like the lines it absorbs, by SQL (a save stamps "now"), so today's check on grantors' updated sees no
  // change from the migration. With no line to date it by, the save's own time stands.
  if (decided.ownAidChangedAt !== "") {
    app
      .db()
      .newQuery("UPDATE aid_grantors SET created = {:at}, updated = {:at} WHERE id = {:id}")
      .bind({ at: decided.ownAidChangedAt, id: ownAid.id })
      .execute()
  }

  // By SQL, so the line's own `updated` keeps its value (a record save would move it to now).
  for (const line of decided.payers) {
    app
      .db()
      .newQuery("UPDATE aid_sources SET payer = {:payer}, decided_at = updated WHERE id = {:id}")
      .bind({ payer: line.payer, id: line.id })
      .execute()
  }

  for (const t of decided.terms) {
    const row = new Record(fundTerms)
    row.set("fund_key", t.fund_key)
    row.set("year", TERMS_YEAR)
    row.set("side", t.side)
    row.set("by_request", t.by_request)
    row.set("program_families", t.program_families)
    row.set("incentive", t.incentive)
    row.set("pays_after_camp_aid", t.pays_after_camp_aid)
    row.set("aid_form_question", t.aid_form_question)
    row.set("changed_at", t.changed_at)
    app.save(row)
  }
}, (app) => {
  app.delete(app.findCollectionByNameOrId("aid_fund_terms"))

  // up STOPs when an own_aid grantor already exists, so the one here is the one up made.
  for (const ownAid of app.findRecordsByFilter("aid_grantors", "key = {:key}", "", 0, 0, { key: "own_aid" })) {
    app.delete(ownAid)
  }
  const grantors = app.findCollectionByNameOrId("aid_grantors")
  grantors.fields.removeByName("notes")
  app.save(grantors)

  const sources = app.findCollectionByNameOrId("aid_sources")
  sources.fields.removeByName("payer")
  sources.fields.removeByName("decided_at")
  app.save(sources)
})
