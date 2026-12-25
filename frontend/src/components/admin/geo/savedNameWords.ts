/** What the Geographic Data page says about a saved merge, mapping or rename, and about undoing it. */
import { campDay, formatLongDate } from '../../../kit/dates'
import type { SavedNameItem } from '../../../types/api-generated'

const DID: Readonly<Record<SavedNameItem['kind'], readonly [verb: string, how: string]>> = {
  merge: ['Merged', 'merged into'],
  mapping: ['Mapped', 'mapped to'],
  rename: ['Renamed', 'renamed to'],
}

const named = (name: string) => `“${name}”`
const savedOn = (item: SavedNameItem) => formatLongDate(campDay(item.saved_at))

/** "A", "A and B", "A, B and C". */
function listed(words: ReadonlyArray<string | number>): string {
  const last = String(words.at(-1) ?? '')
  return words.length < 2 ? last : `${words.slice(0, -1).join(', ')} and ${last}`
}

/** "Merged Mar 1, 2026 · from season 2026 on": a saved name holds for its season and every later one. */
export function savedLine(item: SavedNameItem): string {
  return `${DID[item.kind][0]} ${savedOn(item)} · from season ${String(item.year)} on`
}

export interface UndoWords {
  readonly title: string
  readonly what: string
  /** By season: when, and what happens then. */
  readonly changes: ReadonlyArray<{ readonly when: string; readonly lines: readonly string[] }>
  readonly also: readonly string[]
}

export function undoWords(item: SavedNameItem): UndoWords {
  const { kind, name, becomes, changes } = item
  return {
    title: `Undo this ${kind}?`,
    what: `${named(name)} was ${DID[kind][1]} ${named(becomes)} on ${savedOn(item)}.`,
    changes: changes.map(({ seasons, moves }) => ({
      when: `After the next sync, in ${listed(seasons)}:`,
      lines:
        moves.length === 0
          ? [`Nothing changes. Another saved choice decides what ${named(name)} counts as.`]
          : moves.map((move) =>
              move.after === null
                ? `${named(move.name)} stops counting as ${named(move.now)} and goes back to what it was before.`
                : `${named(move.name)} counts as ${named(move.after)} instead of ${named(move.now)}, by another saved choice.`
            ),
    })),
    also: [
      ...closedLine(item.unchanged_seasons),
      ...staysLine(item),
      ...placeLine(item),
      'What families wrote stays as it is. The undo goes in the Audit Log.',
    ],
  }
}

function closedLine(seasons: readonly number[]): string[] {
  if (seasons.length === 0) return []
  if (seasons.length === 1) return [`${listed(seasons)} is closed and keeps the names it has.`]
  const which =
    seasons.length === 2 ? listed(seasons) : `${String(seasons[0])} to ${String(seasons.at(-1))}`
  return [`${which} are closed and keep the names they have.`]
}

/** Names that count as the same place by their own choices, so the undo leaves them there. */
function staysLine({ name, becomes, changes, stays }: SavedNameItem): string[] {
  if (stays.length === 0) return []
  // Where it leads today: `becomes` itself may have been merged on.
  const place = changes[0]?.moves.find((move) => move.name === name)?.now ?? becomes
  return [
    stays.length === 1
      ? `${named(stays[0] ?? '')} still counts as ${named(place)}: it has its own saved choice.`
      : `${listed(stays.map(named))} still count as ${named(place)}: they have their own saved choices.`,
  ]
}

function placeLine({ becomes, drops_name, drops_spot }: SavedNameItem): string[] {
  if (drops_name) {
    const from = drops_spot ? 'the known places and the map' : 'the known places'
    return [
      `${named(becomes)} was made by this rename. It leaves ${from} right away, and anyone still counted as it shows under Unresolved.`,
    ]
  }
  return drops_spot
    ? [`${named(becomes)} leaves the map right away: this rename gave it its spot.`]
    : []
}
