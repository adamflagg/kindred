/**
 * The audit log's "What happened" sentences and Before/After cells, built on
 * the client from the structured fields (spec 2026-09-26 §6). Pure, so every
 * type and action is pinned by auditSentences.test.ts.
 *
 * A sentence is a list of parts; AuditLogTab renders `strong` in bold, `chip`
 * as the role/persona chip and `mono` in small monospace (mockup v8).
 *
 * The page's search runs on the server, which keeps its own copy of these words
 * (api/services/admin_audit_log_words.py). Change a sentence here, there and in
 * tests/fixtures/audit_log_lines.json together.
 *
 * Controller ruling (2026-09-26): `user_roles` grants, removals and updates
 * are type `access` (the Go writer classifies them so) — `roles` is reserved
 * for role *definitions* (the `roles` collection). `accessSentence` handles
 * `user_roles` first, ahead of the `_superusers` check.
 */
import { formatDateLook } from '../../../kit/dateFormats'
import { formatCampTime, formatLongDate } from '../../../kit/dates'
import { formatExactMoney } from '../../../kit/money'
import type { AuditEntry } from '../../../types/auditLog'
import { formatGradeOrdinal } from '../../../utils/gradeUtils'
import { SYNC_PHASES, syncJobName } from '../syncTypes'

export type SentencePart =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'chip'; text: string }
  | { kind: 'mono'; text: string }

const t = (text: string): SentencePart => ({ kind: 'text', text })
const b = (text: string): SentencePart => ({ kind: 'strong', text })
const chip = (text: string): SentencePart => ({ kind: 'chip', text })
const mono = (text: string): SentencePart => ({ kind: 'mono', text })

function detailOf(entry: AuditEntry): Record<string, unknown> {
  return entry.detail ?? {}
}

/** The first value that is a non-empty string, else ''. Empty strings count as missing. */
export function firstText(...values: Array<string | null | undefined>): string {
  for (const value of values) if (value) return value
  return ''
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''
}

/** "max_occupancy" → "max occupancy". */
const humanize = (name: string) => name.replaceAll('_', ' ')

// ── Verb wordings — each declared once, read through `verb()` (controller
// ruling: no inline verb-table literals; a distinct wording gets one name). ──

/** Role definitions (the `roles` collection), and a generic PB Admin verb. */
const VERB_DEFINITION: Record<string, string> = {
  create: 'created',
  update: 'edited',
  delete: 'deleted',
}
/** Adding/editing/removing a member of a collection or registry (superusers,
 * the lodging registry). */
const VERB_MEMBER: Record<string, string> = { create: 'added', update: 'edited', delete: 'removed' }
/** A `config` row: "changed", not "edited" — it's a setting, not a record. */
const VERB_SETTING: Record<string, string> = {
  create: 'added',
  update: 'changed',
  delete: 'removed',
}

function verb(table: Record<string, string>, action: string): string {
  return table[action] ?? action
}

/** Registry nouns for the Settings sentences. */
const LODGING_NOUN: Record<string, string> = {
  lodging_units: 'lodging unit',
  lodging_areas: 'lodging area',
  lodging_unit_aliases: 'cabin alias',
  lodging_ingest_issues: 'import issue',
}

function accessSentence(entry: AuditEntry): SentencePart[] {
  const target = firstText(entry.target_label, entry.record_id, 'an account')
  const after = entry.after ?? {}

  // Owner ruling: a role grant/removal/update is Access, not Roles.
  if (entry.collection === 'user_roles') {
    if (entry.action === 'delete') return [t('removed a role from '), b(target)]
    if (entry.action === 'create') return [t('gave '), b(target), t(' a role')]
    return [t('changed a role of '), b(target)] // update: a superuser-only path
  }
  if (entry.action === 'admin_granted')
    return [t('became an admin through the Pocket ID admin group')]
  if (entry.action === 'admin_removed') return [t('lost admin through the Pocket ID admin group')]
  if (entry.collection === '_superusers') {
    return [t(`${verb(VERB_MEMBER, entry.action)} the superuser `), b(target)]
  }
  switch (entry.action) {
    case 'create':
      return detailOf(entry)['via'] === 'first_sign_in'
        ? [t('account created at first sign-in')]
        : [t('created the account '), b(target)]
    case 'delete':
      return [t('removed user '), b(target)]
    default:
      if ('is_admin' in after) {
        return after['is_admin'] === true
          ? [t('made '), b(target), t(' an admin')]
          : [t('removed admin access from '), b(target)]
      }
      return [t('edited the account '), b(target)]
  }
}

/**
 * An admin's own name or words for a permission. The server says what happened to each and what the
 * permission was called at the time (label.go's permissionDetail); a row from before names has the
 * codename only, and always about the words.
 */
function permissionSentence(entry: AuditEntry): SentencePart[] {
  const d = detailOf(entry)
  const called = chip(firstText(str(d['called']), entry.target_label, entry.record_id))
  const name = str(d['name'])
  const words = str(d['description'])
  if (!name) {
    const did = firstText(words, entry.action === 'delete' ? 'reset' : 'reworded')
    return [t(`${did} the description of `), called]
  }
  return [
    ...(name === 'renamed'
      ? [t('renamed '), called, t(' to '), chip(str(d['renamed_to']))]
      : [t(`${name} the name of `), called]),
    ...(words ? [t(` and ${words} its description`)] : []),
  ]
}

/** Role DEFINITIONS (the `roles` collection) and what a permission is called: see the ruling above. */
function rolesSentence(entry: AuditEntry): SentencePart[] {
  // An admin's names and words for permissions audit under the same Roles type.
  if (entry.collection === 'permission_descriptions') return permissionSentence(entry)
  const target = firstText(entry.target_label, entry.record_id)
  const sentence = [t(`${verb(VERB_DEFINITION, entry.action)} the `), chip(target), t(' role')]
  // Only a deletion lists its holders, and only since the server began to.
  const heldBy = detailOf(entry)['held_by']
  if (!Array.isArray(heldBy)) return sentence
  return heldBy.length
    ? [...sentence, t(', held by '), b(heldBy.map(str).join(', '))]
    : [...sentence, t(', held by no one')]
}

function viewAsSentence(entry: AuditEntry): SentencePart[] {
  const persona = firstText(str(detailOf(entry)['persona']), 'a persona')
  if (entry.ended) {
    const minutes = Math.round((Date.parse(entry.ended) - Date.parse(entry.created)) / 60000)
    const span = minutes < 1 ? 'under a minute' : `${String(minutes)} min`
    return [t('previewed as '), chip(persona), t(` for ${span}`)]
  }
  return [
    t('previewed as '),
    chip(persona),
    t(`, from ${formatCampTime(entry.created)} (no end recorded)`),
  ]
}

/** The two buttons that start several jobs at once, by the route each calls. */
const SYNC_BUTTON: Readonly<Record<string, string>> = {
  refresh_bunking: 'Refresh Bunking',
  refresh_family_camp: 'Refresh Housing',
}

/** What the page calls a sync: its card's name, or its button's. A route spells a job's id with dashes. */
function syncName(job: string): string {
  const id = job.replaceAll('-', '_')
  return SYNC_BUTTON[id] ?? syncJobName(id)
}

function syncSentence(entry: AuditEntry): SentencePart[] {
  const d = detailOf(entry)
  const year = str(d['year'])
  const route = str(d['route'])
  const tail: SentencePart[] = []
  if (d['include_custom_values'] === true) tail.push(t(' (with custom values)'))
  if (d['dry_run'] === true) tail.push(t(' (dry run)'))
  const forYear = year ? [t(' for '), b(year)] : []
  if (route === 'run' && str(d['service']) === 'all')
    return [t('ran a full sync'), ...forYear, ...tail]
  if (route === 'run')
    return [t('ran the '), b(syncName(str(d['service']))), t(' sync'), ...forYear, ...tail]
  if (route === 'run-phase') {
    const phase = str(d['phase'])
    const name = SYNC_PHASES.find((p) => p.id === phase)?.name ?? phase
    return [t('ran the '), b(name), t(' phase'), ...forYear, ...tail]
  }
  return [t('ran the '), b(syncName(route)), t(' sync'), ...forYear, ...tail]
}

/** What a session lineage edit did, before and after the session's name. The keys are the page's own actions. */
const LINEAGE_EDIT: Record<string, readonly [string, string]> = {
  link: ['linked ', ''],
  unlink: ['unlinked ', ''],
  new: ['marked ', ' as new'],
  undo_new: ['took the “new” mark off ', ''],
  keep: ['kept the link of ', ''],
  mark_placeholder: ['marked ', ' as a placeholder'],
  mark_duplicate: ['marked ', ' as a duplicate'],
  clear_marker: ['cleared the marker on ', ''],
  set_season: ['changed the season ', ' counts toward'],
}

function lineageSentence(entry: AuditEntry): SentencePart[] {
  const d = detailOf(entry)
  const { year, cm_id } = (d['subject'] ?? {}) as Record<string, unknown>
  const session = firstText(entry.target_label, `session ${str(cm_id)} (${str(year)})`)
  const [did, rest] = LINEAGE_EDIT[str(d['edit'])] ?? ['changed the session link of ', '']
  const undid = d['undo'] === true ? 'undid the change that ' : ''
  return [t(undid + did), b(session), ...(rest ? [t(rest)] : [])]
}

/** A session's fee fields in the order and words Manage > Registration shows them. */
const FEE_WORD: ReadonlyArray<readonly [string, string]> = [
  ['price', 'fee'],
  ['family_rate_standard', 'fee'],
  ['family_rate_infant', 'infant fee'],
]

/** What a save of a session's names holds. `names_given_for` alone: its names were kept after CampMinder renamed it. */
const NAME_WORD: ReadonlyArray<readonly [string, string]> = [
  ['short_name', 'short name'],
  ['tiny_name', 'tiny name'],
  ['names_given_for', 'CampMinder’s name'],
]

/** "2027-03-15" → "Mar 15, 2027". */
const dayWords = (value: unknown): string | null => formatLongDate(str(value)) || null
/** To the cent: a log says what was typed, and two fees cents apart must not read the same. */
const feeWords = (value: unknown): string | null =>
  typeof value === 'number' ? formatExactMoney(value) : null

const countWords = (value: unknown): string | null =>
  typeof value === 'number' ? String(value) : null
/** 0 is "no grade" on Manage > Registration. */
const gradeWords = (value: unknown): string | null =>
  typeof value === 'number' && value !== 0 ? formatGradeOrdinal(value) : null
const percentWords = (value: unknown): string | null =>
  typeof value === 'number' ? `${String(value)}%` : null

type Words = (value: unknown) => string | null

/** What one session's `config` row holds, by its category, in the order and words Manage > Registration shows it. */
const SESSION_FIGURES: Readonly<
  Record<string, { all: string; figures: ReadonlyArray<readonly [string, string, Words]> }>
> = {
  budget: {
    all: 'goal',
    // Fees were kept here until they moved to the sessions themselves.
    figures: [
      ['participant_goal', 'goal', countWords],
      ['session_fee', 'fee', feeWords],
    ],
  },
  session_availability: {
    all: 'grades and Max',
    figures: [
      ['min_grade', 'lowest grade', gradeWords],
      ['max_grade', 'highest grade', gradeWords],
      ['capacity_override', 'Max', countWords],
    ],
  },
}

/** The `config` rows that hold one value for the whole season, by their key. */
const SEASON_VALUE: Readonly<Record<string, readonly [string, Words, moved: string]>> = {
  priority_reg_date: ['priority registration date', dayWords, 'moved'],
  early_reg_date: ['early registration date', dayWords, 'moved'],
  open_reg_date: ['open registration date', dayWords, 'moved'],
  aid_application_deadline: ['aid deadline', dayWords, 'moved'],
  limited_threshold: ['“Limited at”', percentWords, 'changed'],
}

/** A `config` row's code, "budget.2027.session_1000001", taken apart. Null for a setting that is no season's. */
function seasonCode(entry: AuditEntry): { category: string; year: string; key: string } | null {
  if (entry.type !== 'settings' || entry.collection !== 'config') return null
  const [, category, year, key] =
    /^(budget|session_availability|registration)\.(\d{4})\.(.+)$/.exec(entry.target_label ?? '') ??
    []
  return category && year && key ? { category, year, key } : null
}

/** What a `config` row held before and after: only what changed, and nothing when these words don't cover it. */
function configChanges(entry: AuditEntry): FieldChange[] {
  const code = seasonCode(entry)
  if (!code) return []
  const before = entry.before?.['value']
  const after = entry.after?.['value']
  const season = SEASON_VALUE[code.key]
  const changes: FieldChange[] = season
    ? [{ field: season[0], before: season[1](before), after: season[1](after) }]
    : (SESSION_FIGURES[code.category]?.figures ?? []).map(([key, field, words]) => ({
        field,
        before: words((before as Record<string, unknown> | null | undefined)?.[key]),
        after: words((after as Record<string, unknown> | null | undefined)?.[key]),
      }))
  return changes.filter((change) => change.before !== change.after)
}

/** What a season fact held before and after, in staff words. The server logs a blank as null. */
function seasonFactChanges(entry: AuditEntry): FieldChange[] | null {
  const config = configChanges(entry)
  if (config.length > 0) return config
  const before = entry.before ?? {}
  const after = entry.after ?? {}
  if (entry.action === 'session_names')
    return NAME_WORD.filter(([field]) => entry.fields?.includes(field)).map(([field, word]) => ({
      field: word,
      before: formatValue(before[field]),
      after: formatValue(after[field]),
    }))
  if (entry.action !== 'session_fee') return null
  return FEE_WORD.filter(([field]) => entry.fields?.includes(field)).map(([field, word]) => ({
    field: word,
    before: feeWords(before[field]),
    after: feeWords(after[field]),
  }))
}

/** Camp cancelled a session, or the mark came off it (Manage > Registration). */
const isCancelledMark = (entry: AuditEntry) =>
  entry.collection === 'camp_sessions' && entry.fields?.join() === 'cancelled_at'

/** The verb for a change, and the words that follow the thing it changed. */
function changeWords({ before, after }: FieldChange, moved: string): [did: string, how: string] {
  if (before === null) return ['set', ` to ${after ?? 'blank'}`]
  if (after === null) return ['cleared', `, which was ${before}`]
  return [moved, ` from ${before} to ${after}`]
}

/** "changed Family Camp 1's fee from $500 to $550 and infant fee from $100 to $120 (2027)". */
function sessionFactSentence(
  entry: AuditEntry,
  session: string,
  year: string,
  all = ''
): SentencePart[] {
  const quoted = (value: string | null) =>
    value !== null && entry.action === 'session_names' ? `“${value}”` : value
  const changes = (seasonFactChanges(entry) ?? []).map((change) => {
    const said = { ...change, before: quoted(change.before), after: quoted(change.after) }
    const [did, how] = changeWords(said, 'changed')
    return { did, what: change.field + how }
  })
  const did = changes[0]?.did ?? 'changed'
  const what = changes.map((c) => (c.did === did ? c.what : `${c.did} its ${c.what}`))
  const said = what.join(did === 'cleared' ? ', and ' : ' and ') || all
  return [t(`${did} `), b(session), t(`'s ${said} (${year})`)]
}

/** "moved the 2027 aid deadline from Mar 1 to Mar 15". A day outside the season's year keeps its own year. */
function seasonValueSentence(
  entry: AuditEntry,
  year: string,
  what: string,
  moved: string
): SentencePart[] {
  const change = seasonFactChanges(entry)?.[0]
  const [did, how] = change ? changeWords(change, moved) : ['changed', '']
  return [t(`${did} the `), b(year), t(` ${what}${how.replaceAll(`, ${year}`, '')}`)]
}

/** A `config` row: a season's value or one session's figures on Manage > Registration, else a setting of Summer > Setup. */
function configSentence(entry: AuditEntry): SentencePart[] {
  // The server looks up what the code stands for: a session's name, or the setting's own.
  const called = str(detailOf(entry)['called'])
  const code = seasonCode(entry)
  const season = code && SEASON_VALUE[code.key]
  if (season) return seasonValueSentence(entry, code.year, season[0], season[2])
  const figures = code && SESSION_FIGURES[code.category]
  if (figures) {
    const cmId = code.key.replace(/^session_/, '')
    return sessionFactSentence(entry, called || `session ${cmId}`, code.year, figures.all)
  }
  const did = t(`${verb(VERB_SETTING, entry.action)} the setting `)
  return [did, called ? b(called) : mono(firstText(entry.target_label, entry.record_id))]
}

const GEO_ACTIONS: ReadonlySet<string> = new Set(['geo_save', 'geo_undo'])

const GEO_DID: Readonly<Record<string, string>> = {
  merge: 'merged',
  mapping: 'mapped',
  rename: 'renamed',
  approval: 'approved',
  rejection: 'rejected',
}

/** An approval and a rejection keep the name they are about, so there is no second name to show. */
const keepsName = (entry: AuditEntry) =>
  ['approval', 'rejection'].includes(str(detailOf(entry)['kind']))

/** "merged the school Oakwood Academy into Oakwood Day School (2026)", and "undid the school merge of ...". */
function geoSentence(entry: AuditEntry): SentencePart[] {
  const d = detailOf(entry)
  const kind = firstText(str(d['kind']), 'change')
  const undo = entry.action === 'geo_undo'
  const becomes = firstText(str((undo ? entry.before : entry.after)?.['becomes']), 'another name')
  const did = undo
    ? `undid the ${str(d['category'])} ${kind} of `
    : `${GEO_DID[kind] ?? 'changed'} the ${str(d['category'])} `
  return [
    t(did),
    b(firstText(entry.target_label, entry.record_id)),
    ...(keepsName(entry) ? [] : [t(kind === 'merge' ? ' into ' : ' to '), b(becomes)]),
    t(` (${str(d['year'])})`),
  ]
}

function settingsSentence(entry: AuditEntry): SentencePart[] {
  const d = detailOf(entry)
  if (GEO_ACTIONS.has(entry.action)) return geoSentence(entry)
  if (entry.action === 'session_names' && entry.fields?.includes('names_given_for')) {
    const called = str(entry.before?.['names_given_for'])
    return [
      t('kept the names of '),
      b(firstText(entry.target_label, entry.record_id)),
      t(`, which CampMinder called “${called}” (${str(d['year'])})`),
    ]
  }
  if (entry.action === 'session_fee' || entry.action === 'session_names')
    return sessionFactSentence(
      entry,
      firstText(entry.target_label, entry.record_id),
      str(d['year'])
    )
  if (entry.action === 'sync_run') return syncSentence(entry)
  if (entry.action === 'session_lineage') return lineageSentence(entry)
  if (entry.action === 'roll_forward') {
    return [
      t('rolled the lodging registry forward from '),
      b(str(d['from_year'])),
      t(' to '),
      b(str(d['to_year'])),
      t(` (${firstText(str(d['units_created']), '0')} units)`),
    ]
  }
  if (entry.collection === 'config') return configSentence(entry)
  const target = firstText(entry.target_label, entry.record_id)
  if (entry.collection === 'lodging_session_status')
    return [t('set the weekend status of '), b(target)]
  if (isCancelledMark(entry)) {
    const season = str(d['year']) && ` (${str(d['year'])})`
    return formatValue(entry.after?.['cancelled_at']) === null
      ? [t('took the cancelled mark off '), b(target), t(season)]
      : [t('marked '), b(target), t(` as cancelled${season}`)]
  }
  const noun = LODGING_NOUN[entry.collection ?? ''] ?? entry.collection ?? 'record'
  // The Before and After cells leave a line's only field out, so the sentence says which it is.
  const [only, ...others] = entry.action === 'update' ? (entry.fields ?? []) : []
  const which = only && others.length === 0 ? [t(`: ${fieldWords(entry, only)}`)] : []
  return [t(`${verb(VERB_MEMBER, entry.action)} ${noun} `), b(target), ...which]
}

function pbAdminSentence(entry: AuditEntry): SentencePart[] {
  const d = detailOf(entry)
  const collection = entry.collection ?? ''
  if (entry.action === 'settings_change') return [t('changed the PocketBase settings')]
  if (entry.action === 'impersonate')
    return [t('impersonated '), b(firstText(entry.target_label, entry.record_id))]
  if (entry.action === 'schema_change') {
    switch (str(d['operation'])) {
      case 'create':
        return [t('created the collection '), b(collection)]
      case 'delete':
        return [t('deleted the collection '), b(collection)]
      case 'import': {
        const names = Array.isArray(d['collections']) ? d['collections'].length : 0
        return [t(`imported collections (${String(names)})`)]
      }
      default:
        return [t('changed the schema of '), b(collection)]
    }
  }
  const label = firstText(entry.target_label, entry.record_id)
  const v = verb(VERB_DEFINITION, entry.action)
  return label ? [t(`${v} `), b(collection), t(' · '), mono(label)] : [t(`${v} `), b(collection)]
}

function signInSentence(entry: AuditEntry): SentencePart[] {
  return str(detailOf(entry)['collection']) === '_superusers'
    ? [t('signed in to PocketBase admin')]
    : [t('signed in')]
}

/** The "What happened" sentence for one entry. */
export function describeEntry(entry: AuditEntry): SentencePart[] {
  switch (entry.type) {
    case 'access':
      return accessSentence(entry)
    case 'roles':
      return rolesSentence(entry)
    case 'view_as':
      return viewAsSentence(entry)
    case 'settings':
      return settingsSentence(entry)
    case 'pb_admin':
      return pbAdminSentence(entry)
    case 'sign_in':
      return signInSentence(entry)
  }
}

/** The screen label for each type (mockup v8). */
export const TYPE_LABEL: Record<AuditEntry['type'], string> = {
  access: 'Access',
  roles: 'Roles',
  view_as: 'View as',
  settings: 'Settings',
  pb_admin: 'PB Admin',
  sign_in: 'Sign-in',
}

/** Who did it: the name, else the email. */
export function actorLabel(entry: AuditEntry): string {
  return firstText(entry.actor_name, entry.actor_email, 'unknown')
}

// ── Before / After ────────────────────────────────────────────────────────────

export interface FieldChange {
  field: string
  before: string | null
  after: string | null
}

/** One value as the cell shows it; null renders as a dash. */
export function formatValue(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (Array.isArray(value))
    return value.length ? value.map((v) => formatValue(v) ?? '—').join(', ') : null
  if (typeof value === 'object') return JSON.stringify(value)
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

/** `user_roles` update fields whose raw before/after are relation ids, not
 * names — and the detail keys the Go writer resolves them into (label.go's
 * userRoleLabel). `role` is always resolved on both sides; `user` only when
 * the user relation itself changed (see the fallback below for why that's
 * safe to read unconditionally anyway). */
const USER_ROLE_NAME_KEYS: Record<string, { before: string; after: string }> = {
  role: { before: 'role_before', after: 'role' },
  user: { before: 'user_before', after: 'user' },
}

/** What the admin wrote first, since the cell shows three. */
const PERMISSION_FIELDS = ['name', 'description', 'base_name', 'base_description', 'codename']

/** The words of a `config` row's own columns, which its sentence already says: only its value is worth a cell. */
const CONFIG_COLUMNS: ReadonlySet<string> = new Set([
  'category',
  'subcategory',
  'config_key',
  'metadata',
  'description',
])

/** A field in words. Behind the app (PB Admin) it keeps the table's own name. */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  base_name: 'default name',
  base_description: 'default description',
}
/** What the cabin, area and alias forms call a field whose own name is not in their words. */
const LODGING_FIELD_WORDS: Readonly<Record<string, string>> = {
  alias_string: 'cabin string',
  default_combined: 'assigned as a whole building',
  has_ac: 'has A/C',
  has_pack_play_space: 'pack-n-play space',
  has_shared_fridge: 'fridge is shared',
  inventory_class: 'allocation',
  is_active: 'in use',
  is_confirmed: 'amenities confirmed',
  is_container: 'building with bedrooms',
  member_units: 'units',
  notes: 'note',
  shareability: 'sharing',
  sort_order: 'order',
}
function fieldWords(entry: AuditEntry, field: string): string {
  if (entry.type === 'pb_admin') return field
  const words = (entry.collection ?? '') in LODGING_NOUN ? LODGING_FIELD_WORDS : FIELD_WORDS
  return words[field] ?? humanize(field)
}

/** A switch's value as `ToggleSwitch` (ConfigInputs.tsx) reads it, null when it is no switch's. */
function switchWord(value: unknown): string | null {
  if ([true, 1, '1', 'true'].includes(value as never)) return 'on'
  return [false, 0, '0', 'false'].includes(value as never) ? 'off' : null
}

/** `detail[key]` when it resolved to a name, else the raw stored value —
 * covers rows written before this resolution existed (no `role_before`/
 * `user`/`user_before`), which fall back to the id they always had. */
function resolvedOrRaw(detail: Record<string, unknown>, key: string, raw: unknown): string | null {
  const resolved = str(detail[key])
  return resolved || formatValue(raw)
}

/**
 * The changed fields, in the order the server listed them (a permission's: the name first). A `user_roles`
 * create/delete is shown as the role name (there is no `fields` array for a
 * grant/removal). An update falls through to the generic before/after path,
 * since it carries real fields (controller ruling) — except that its `role`
 * and `user` fields store PocketBase relation ids, not names: those two read
 * the resolved names the Go writer puts in `detail` instead (kindred#2880
 * follow-up), falling back to the raw id only when a name is missing.
 *
 * A role's `permissions` are stored as codes; the server names them in `detail.permission_names`.
 * A lodging row holds other records' ids (a cabin's area, an alias's units), named in `detail.record_names`.
 * `detail.on_off` marks a setting that is a switch.
 */
export function fieldChanges(entry: AuditEntry): FieldChange[] {
  if (entry.collection === 'user_roles' && entry.action !== 'update') {
    const role = firstText(str(detailOf(entry)['role'])) || null
    return [
      entry.action === 'delete'
        ? { field: 'role', before: role, after: null }
        : { field: 'role', before: null, after: role },
    ]
  }
  const seasonFacts = seasonFactChanges(entry)
  if (seasonFacts) return seasonFacts
  // The date is the line's own, and the sentence says the rest.
  if (isCancelledMark(entry)) return []
  const before = entry.before ?? {}
  const after = entry.after ?? {}
  const isUserRoleUpdate = entry.collection === 'user_roles' && entry.action === 'update'
  const detail = detailOf(entry)
  const sameName = GEO_ACTIONS.has(entry.action) && keepsName(entry)
  const names = (detail[entry.collection === 'roles' ? 'permission_names' : 'record_names'] ??
    {}) as Record<string, string>
  const isSwitch =
    detail['on_off'] === true &&
    [before['value'], after['value']].every(
      (value) => formatValue(value) === null || switchWord(value) !== null
    )
  const isSetting = entry.type === 'settings' && entry.collection === 'config'
  const onlyValue = isSetting && (entry.fields ?? []).includes('value')
  const logged = (entry.fields ?? []).filter(
    (field) => !(sameName && field === 'becomes') && !(onlyValue && CONFIG_COLUMNS.has(field))
  )
  // A permission's row holds a name and words, each with the default under it, and mostly one is blank.
  const fields =
    entry.collection === 'permission_descriptions'
      ? PERMISSION_FIELDS.filter(
          (field) =>
            logged.includes(field) &&
            [before, after].some((side) => formatValue(side[field]) !== null)
        )
      : logged
  return fields.map((field) => {
    const nameKeys = isUserRoleUpdate ? USER_ROLE_NAME_KEYS[field] : undefined
    if (nameKeys) {
      return {
        field,
        before: resolvedOrRaw(detail, nameKeys.before, before[field]),
        after: resolvedOrRaw(detail, nameKeys.after, after[field]),
      }
    }
    const words = (side: Record<string, unknown>) => {
      const value = side[field]
      if (isSwitch && field === 'value') return switchWord(value)
      const named = (one: unknown) => (Object.hasOwn(names, str(one)) ? names[str(one)] : one)
      return formatValue(Array.isArray(value) ? value.map(named) : named(value))
    }
    return { field: fieldWords(entry, field), before: words(before), after: words(after) }
  })
}

// ── Long values (kindred#2880) ──────────────────────────────────────────────────
// A seeded config value was long enough to widen the Before/After column past its
// fixed width, or (with spaces) to wrap into an absurdly tall row. Both get a
// clamped preview and a "full value" control instead of rendering raw.

const LONG_VALUE_CHARS = 120

/** A value long enough to widen or over-tall its cell — more than ~120 chars, or multi-line. */
export function isLongValue(value: string | null): boolean {
  if (!value) return false
  return value.length > LONG_VALUE_CHARS || value.includes('\n')
}

/** Pretty-prints a Before/After value when it parses as JSON (object or array); otherwise unchanged. */
export function prettyPrintValue(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value)
    if (parsed !== null && typeof parsed === 'object') return JSON.stringify(parsed, null, 2)
  } catch {
    // Not JSON — show as-is.
  }
  return value
}

/** A sentence's parts as plain text, styling dropped — for a dialog title or similar. */
export function sentenceText(parts: SentencePart[]): string {
  return parts.map((part) => part.text).join('')
}

// ── Time ──────────────────────────────────────────────────────────────────────

/** The When cell: "Fri, Sep 25, 4:20 PM". */
export function whenLabel(iso: string): string {
  const date = new Date(iso)
  const day = formatDateLook(date, 'usWeekdayMonthDay')
  return `${day}, ${formatCampTime(iso)}`
}

/** The When cell's hover: full date, seconds and IP. */
export function whenTitle(entry: AuditEntry): string {
  const date = new Date(entry.created)
  const day = formatDateLook(date, 'usWeekdayYearMonthDay')
  const time = formatDateLook(date, 'usClockSeconds')
  return entry.ip ? `${day}, ${time} · IP ${entry.ip}` : `${day}, ${time}`
}
