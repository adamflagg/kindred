/**
 * The sessions' short and tiny names on Manage › Registration as data: what each box shows, what stops a save, and what
 * one writes. What staff type lies in the card's own edits (`SeasonEdits`), so its one Save and Cancel cover it.
 *
 * `bunking/session_names.py` holds the rules and refuses the same names; the check here says so before the save.
 */
import type { SessionNamesIn, SessionNamesRow } from '../../../types/api-generated'
import type { RegistrationSection } from '../../../utils/sessionTypePredicates'
import { splitWeekendName } from '../../weekend/weekendNames'
import type { SeasonEdits, SetupRow } from './seasonSetupModel'

export const SHORT_MAX = 28
export const TINY_MAX = 12

/** A session staff can name, as the server lists it, with the section the card files it under. */
export interface NamedSession extends SessionNamesRow {
  section: RegistrationSection
}

export type NameField = 'short_name' | 'tiny_name'
/** The edit that keeps the names of a session CampMinder renamed. */
const KEPT = 'kept'
export const nameKey = (cmId: number, field: NameField | typeof KEPT) => `${String(cmId)}.${field}`
export const nameKeys = (cmId: number) => [
  nameKey(cmId, 'short_name'),
  nameKey(cmId, 'tiny_name'),
  nameKey(cmId, KEPT),
]

export interface ShownNames extends NamedSession {
  /** What the two boxes hold, as typed. */
  short: string
  tiny: string
  kept: boolean
  changed: boolean
  /** Which box can't be saved so, and why, in staff's words. */
  shortProblem: string | null
  tinyProblem: string | null
  problem: string | null
}

const tidy = (text: string) => text.trim().split(/\s+/).join(' ')
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase()

type Typed = Pick<ShownNames, 'cm_id' | 'name' | 'short' | 'tiny'>

function shortProblem(s: Typed, others: readonly Typed[]): string | null {
  const short = tidy(s.short)
  if (short.length > SHORT_MAX)
    return `${String(short.length)} characters. ${String(SHORT_MAX)} fit.`
  if (short !== '')
    return others.some((o) => same(tidy(o.short) || o.name, short))
      ? `Another session is already "${short}".`
      : null
  return others.some((o) => same(o.short, s.name))
    ? `With no short name it shows "${s.name}", and that is another session's.`
    : null
}

function tinyProblem(s: Typed, others: readonly Typed[]): string | null {
  const tiny = tidy(s.tiny)
  if (tiny.length > TINY_MAX)
    return `Tiny: ${String(tiny.length)} characters. ${String(TINY_MAX)} fit.`
  if (tiny !== '')
    return others.some((o) => same(tidy(o.tiny) || tidy(o.short) || o.name, tiny))
      ? `Another session's Tiny is already "${tiny}".`
      : null
  const instead = tidy(s.short) || s.name
  return others.some((o) => same(o.tiny, instead))
    ? `With no tiny name it shows "${instead}", and that is another session's Tiny.`
    : null
}

/** The edits with more boxes typed. Back to what is stored is no edit: left in, it would undo a name stored later. */
export function editNames(
  sessions: readonly NamedSession[],
  edits: SeasonEdits,
  cells: SeasonEdits
): SeasonEdits {
  const stored = new Map(
    sessions.flatMap((s) => [
      [nameKey(s.cm_id, 'short_name'), s.short_name],
      [nameKey(s.cm_id, 'tiny_name'), s.tiny_name],
    ])
  )
  return Object.fromEntries(
    Object.entries({ ...edits, ...cells }).filter(
      ([key, cell]) => !(key in cells) || cell.value !== stored.get(key)
    )
  )
}

/** The sessions with the edits laid over them. Only one that changed is checked: it is the one staff can put right. */
export function namesShown(sessions: readonly NamedSession[], edits: SeasonEdits): ShownNames[] {
  const typed = sessions.map((s) => {
    const text = (field: NameField) => {
      const value = edits[nameKey(s.cm_id, field)]?.value
      return typeof value === 'string' ? value : s[field]
    }
    const [short, tiny] = [text('short_name'), text('tiny_name')]
    const kept = s.named_as !== '' && edits[nameKey(s.cm_id, KEPT)] !== undefined
    const changed = kept || tidy(short) !== s.short_name || tidy(tiny) !== s.tiny_name
    return { ...s, short, tiny, kept, changed }
  })
  return typed.map((s) => {
    const others = typed.filter((o) => o.cm_id !== s.cm_id)
    const [short, tiny] = s.changed
      ? [shortProblem(s, others), tinyProblem(s, others)]
      : [null, null]
    return {
      ...s,
      shortProblem: short,
      tinyProblem: tiny,
      problem: [short, tiny].filter((p) => p !== null).join(' ') || null,
    }
  })
}

/** How many boxes differ from what is stored; names kept as they are count once. */
export const nameChanges = (shown: readonly ShownNames[]): number =>
  shown.reduce((n, s) => {
    const boxes = Number(tidy(s.short) !== s.short_name) + Number(tidy(s.tiny) !== s.tiny_name)
    return n + (boxes || Number(s.kept))
  }, 0)

export const nameWrites = (shown: readonly ShownNames[]): SessionNamesIn[] =>
  shown
    .filter((s) => s.changed)
    .map((s) => ({ cm_id: s.cm_id, short_name: tidy(s.short), tiny_name: tidy(s.tiny) }))

/** A session the card lists by itself: it has no short name, or CampMinder renamed it since it was given one. */
export const needsLook = (s: SessionNamesRow) => s.short_name === '' || s.named_as !== ''

/** The sessions whose box is empty and whose CampMinder name fits it. */
export const fitting = (shown: readonly ShownNames[]) =>
  shown.filter((s) => s.short === '' && s.name.length <= SHORT_MAX)

const SECTION_GROUPS: Partial<Record<RegistrationSection, string>> = {
  summer: 'Summer',
  quest: 'Quests',
  teen: 'Teen Programs',
  family: 'Family Camp',
  adult: 'Adult weekends',
}
const TYPE_GROUPS: Readonly<Record<string, string>> = {
  bmitzvah: 'B*Mitzvah',
  hebrew: 'Hebrew and Family School',
  school: 'Hebrew and Family School',
}
/** The groups of the two columns, in the order they stand. */
export const GROUP_COLUMNS: ReadonlyArray<readonly string[]> = [
  ['Summer', 'Quests', 'Teen Programs'],
  ['Family Camp', 'Adult weekends', 'B*Mitzvah', 'Hebrew and Family School', 'Other'],
]
export const groupOf = (s: NamedSession): string =>
  SECTION_GROUPS[s.section] ?? TYPE_GROUPS[s.session_type] ?? 'Other'

/** Sessions named alike: a group, with all-gender cabins, Hebrew and Family School each on their own. */
const kindOf = (s: NamedSession) =>
  ['ag', 'hebrew', 'school'].includes(s.session_type) ? s.session_type : groupOf(s)

/**
 * The session whose stored names stand as grey examples in an empty box: of the same kind this season, with both names,
 * and the shortest tiny one. Taken from the data and never written here, as this code is public.
 */
export const exampleFor = <T extends NamedSession>(s: T, all: readonly T[]): T | undefined =>
  all
    .filter(
      (o) =>
        o.cm_id !== s.cm_id && kindOf(o) === kindOf(s) && o.short_name !== '' && o.tiny_name !== ''
    )
    .toSorted((a, b) => a.tiny_name.length - b.tiny_name.length)[0]

/** The types whose rows below go by their short name (`setupNames`). */
const ROW_TYPES: ReadonlySet<string> = new Set([
  'main',
  'embedded',
  'ag',
  'quest',
  'bmitzvah',
  'family',
  'adult',
])

/** The card's rows with a name as it is being typed. */
export function withTypedNames<
  T extends Pick<SetupRow, 'key' | 'name' | 'fullName' | 'yearName' | 'section'>,
>(rows: readonly T[], shown: readonly ShownNames[]): T[] {
  const typed = new Map(
    shown
      .filter((s) => ROW_TYPES.has(s.session_type) && tidy(s.short) !== s.short_name)
      .map((s) => [`session_${String(s.cm_id)}`, tidy(s.short) || s.name])
  )
  return rows.map((row) => {
    const name = typed.get(row.key)
    if (name === undefined) return row
    const weekend = row.section === 'family' || row.section === 'adult'
    const yearName =
      weekend && name !== row.fullName ? splitWeekendName(row.fullName).qualifier : ''
    return { ...row, name, yearName }
  })
}
