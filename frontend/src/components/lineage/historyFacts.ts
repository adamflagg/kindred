/** The history drawer's facts line and its timeline rows (spec 4.10). */
import { cardChips, type Chip } from './cardFacts'
import {
  byOrder,
  isUnlinked,
  kidsOf,
  needsCheck,
  newestSeason,
  priorsOf,
  type Session,
} from './lineageIndex'

export interface HistoryItem {
  session: Session
  chips: Chip[]
  badge: 'to_link' | 'now' | 'open' | null
  /** The session the drawer is open on. */
  open: boolean
  /** The first row of its season: the year is written only there. */
  first: boolean
}

export interface HistoryRow {
  season: number
  /** "Not in 2024": a season the session has nothing in. */
  gap: boolean
  items: HistoryItem[]
}

function ancestors(s: Session, all: readonly Session[]): Session[] {
  const seen = new Map<string, Session>()
  const walk = (x: Session) =>
    priorsOf(x, all).forEach((p) => {
      if (!seen.has(p.id)) {
        seen.set(p.id, p)
        walk(p)
      }
    })
  walk(s)
  return [...seen.values()]
}

function descendants(s: Session, all: readonly Session[]): Session[] {
  const seen = new Map<string, Session>()
  const walk = (x: Session) =>
    kidsOf(x, all).forEach((k) => {
      if (!seen.has(k.id)) {
        seen.set(k.id, k)
        walk(k)
      }
    })
  walk(s)
  return [...seen.values()]
}

/** The session, everything it came from and everything that came from it, by id: what lights up under the pointer. */
export const lineageIds = (s: Session, all: readonly Session[]): Set<string> =>
  new Set([s, ...ancestors(s, all), ...descendants(s, all)].map((x) => x.id))

/** The session, what it came from, what came from it, and this season's other parts of the same program. */
function lineageOf(s: Session, all: readonly Session[]): Session[] {
  const found = new Map<string, Session>([[s.id, s]])
  for (const x of [...ancestors(s, all), ...descendants(s, all)]) found.set(x.id, x)
  for (const p of s.prev) {
    const prior = all.find((x) => x.id === p)
    if (prior) for (const k of kidsOf(prior, all)) if (k.season === s.season) found.set(k.id, k)
  }
  return [...found.values()]
}

function factsOf(list: readonly Session[], all: readonly Session[]): string {
  const seasons = [...new Set(list.map((x) => x.season))].sort((a, b) => a - b)
  const facts = [
    seasons.length === 1
      ? `${seasons[0]} only`
      : `${seasons.length} seasons, ${seasons[0]} to ${seasons[seasons.length - 1]}`,
  ]
  let renamed = 0
  let back = false
  let split = false
  let merged = false
  let skipped = false
  let hand = false
  for (const x of list) {
    if (x.link === 'hand' && !x.kept) hand = true
    if (x.prev.length > 1) merged = true
    for (const p of priorsOf(x, all)) {
      if (!list.includes(p)) continue
      if (kidsOf(p, all).filter((k) => k.season === x.season).length > 1) split = true
      else if (x.prev.length === 1 && p.name !== x.name) {
        renamed++
        if (ancestors(p, all).some((a) => a.name === x.name)) back = true
      }
      if (x.season - p.season > 1) skipped = true
    }
  }
  if (list.some(isUnlinked)) facts.push('needs a link')
  if (list.some(needsCheck)) facts.push('a rename to check')
  if (renamed) {
    facts.push(
      (renamed > 1 ? `renamed ${renamed} times` : 'renamed once') + (back ? ', then back' : '')
    )
  }
  if (split) facts.push('split')
  if (merged) facts.push('merged')
  if (skipped) facts.push('skipped a season')
  if (hand) facts.push('a link set by hand')
  return facts.join(', ')
}

/** One row per season from the newest to the oldest across the session's history, and the facts line over it. */
export function historyOf(
  s: Session,
  all: readonly Session[]
): { rows: HistoryRow[]; facts: string } {
  const list = lineageOf(s, all)
  const seasons = list.map((x) => x.season)
  const newest = newestSeason(all)
  const rows: HistoryRow[] = []
  for (let season = Math.max(...seasons); season >= Math.min(...seasons); season--) {
    const here = list.filter((x) => x.season === season).sort(byOrder)
    rows.push({
      season,
      gap: here.length === 0,
      items: here.map((x, i) => ({
        session: x,
        chips: cardChips(x, all),
        badge: isUnlinked(x)
          ? 'to_link'
          : season === newest && i === 0
            ? 'now'
            : x.id === s.id
              ? 'open'
              : null,
        open: x.id === s.id,
        first: i === 0,
      })),
    })
  }
  return { rows, facts: factsOf(list, all) }
}
