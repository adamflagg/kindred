/** What the Geographic Data page says about a saved choice about a name, and about undoing it. */
import { campDay, formatLongDate } from '../../../kit/dates'
import type { SavedNameItem } from '../../../types/api-generated'

const DID: Readonly<Record<SavedNameItem['kind'], readonly [verb: string, how: string]>> = {
  merge: ['Merged', 'merged into'],
  mapping: ['Mapped', 'mapped to'],
  rename: ['Renamed', 'renamed to'],
  approval: ['Approved', 'approved'],
  rejection: ['Rejected', 'rejected'],
}

const named = (name: string) => `“${name}”`
const savedOn = ({ saved_at, saved_by }: SavedNameItem) =>
  formatLongDate(campDay(saved_at)) + (saved_by ? ` by ${saved_by}` : '')

/** "A", "A and B", "A, B and C". */
function listed(words: ReadonlyArray<string | number>): string {
  const last = String(words.at(-1) ?? '')
  return words.length < 2 ? last : `${words.slice(0, -1).join(', ')} and ${last}`
}

/** "Merged Mar 1, 2026 by Emma Johnson · from season 2025 on": saved with 2026 open, it counts for 2025 too. */
export function savedLine(item: SavedNameItem): string {
  return `${DID[item.kind][0]} ${savedOn(item)} · from season ${String(item.counts_from)} on`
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
  const title = `Undo this ${kind}?`
  if (kind === 'approval' || kind === 'rejection') {
    return {
      title,
      what: `${named(name)} was ${DID[kind][1]} on ${savedOn(item)}.`,
      ...(kind === 'approval' ? approvalWords(item) : rejectionWords(item)),
    }
  }
  return {
    title,
    what: `${named(name)} was ${DID[kind][1]} ${named(becomes)} on ${savedOn(item)}.`,
    changes: changes.map(({ seasons, moves }) => ({
      when: afterSync(seasons),
      lines:
        moves.length === 0
          ? [`Nothing changes. Another saved choice decides what ${named(name)} counts as.`]
          : moves.map((move) =>
              move.after === null
                ? `${named(move.name)} stops counting as ${named(move.now)} and goes back to what it was before.`
                : `${named(move.name)} counts as ${named(move.after)} instead of ${named(move.now)}, by another saved choice.`
            ),
    })),
    also: [...closedLine(item.unchanged_seasons), ...staysLine(item), ...placeLine(item), STAYS],
  }
}

const STAYS = 'What families wrote stays as it is. The undo goes in the Audit Log.'

/** The page reads approvals as they are, so nothing here waits for a sync. */
function approvalWords(item: SavedNameItem): Pick<UndoWords, 'changes' | 'also'> {
  return { changes: [{ when: 'Right away:', lines: approvalLines(item) }], also: [STAYS] }
}

function approvalLines(item: SavedNameItem): string[] {
  const { name, counts_from: first, replaced, kept_from: from, drops_name, drops_spot } = item
  const nothing = drops_spot ? '' : 'Nothing changes. '
  if (replaced) {
    return [
      `${nothing}A later choice about ${named(name)} counts instead.`,
      ...(drops_spot ? ['The spot saved for it goes too.'] : []),
    ]
  }
  const offTheMap = drops_spot ? ['It leaves the map: the spot saved for it goes too.'] : []
  if (from !== null && from <= first) {
    return [`${nothing}Another saved choice keeps ${named(name)} a known place.`, ...offTheMap]
  }
  if (!drops_name) {
    return [`${named(name)} stays a known place: it is on the place list.`, ...offTheMap]
  }
  const unresolved = `${named(name)} is not a known place any more and is back among the names to match.`
  if (from === null) return [unresolved, ...offTheMap, 'Campers still count as it.']
  const before = Array.from({ length: from - first }, (_, i) => first + i)
  return [
    `In ${span(before)} ${unresolved}`,
    `From season ${String(from)} on another saved choice keeps it a known place.`,
    ...offTheMap,
    'Campers still count as it.',
  ]
}

function rejectionWords(item: SavedNameItem): Pick<UndoWords, 'changes' | 'also'> {
  const { name, kept_from: from, changes, unchanged_seasons: closed } = item
  return {
    changes: changes.map(({ seasons }) => ({
      when: afterSync(seasons),
      lines: [
        from !== null && seasons.every((season) => season >= from)
          ? `Nothing changes. ${named(name)} was rejected another time too.`
          : `${named(name)} is back on this page, if campers still count as it.`,
      ],
    })),
    also: [
      ...(closed.length > 0
        ? [
            `In ${span(closed)} it stays off this page: ${closed.length === 1 ? 'it is' : 'they are'} closed.`,
          ]
        : []),
      STAYS,
    ],
  }
}

const afterSync = (seasons: readonly number[]) => `After the next sync, in ${listed(seasons)}:`

/** "2023", "2023 and 2024", "2021 to 2024": closed seasons come in a row. */
const span = (seasons: readonly number[]) =>
  seasons.length < 3 ? listed(seasons) : `${String(seasons[0])} to ${String(seasons.at(-1))}`

function closedLine(seasons: readonly number[]): string[] {
  if (seasons.length === 0) return []
  if (seasons.length === 1) return [`${listed(seasons)} is closed and keeps the names it has.`]
  return [`${span(seasons)} are closed and keep the names they have.`]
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
      `${named(becomes)} was made by this rename. It leaves ${from} right away, and if anyone is still counted as it, it is among the names to match.`,
    ]
  }
  return drops_spot
    ? [`${named(becomes)} leaves the map right away: this rename gave it its spot.`]
    : []
}
