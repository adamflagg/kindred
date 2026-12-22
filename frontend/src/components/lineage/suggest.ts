/**
 * The one-click suggestion and the picker's lists (spec 4.7). A UI heuristic, not the read rule: the only thing it
 * takes from the server is `hint`.
 */
import type { ExplorerTab } from '../../types/api-generated'
import {
  byOrder,
  isMarker,
  kidsOf,
  nightsText,
  sessionById,
  tabLabel,
  type Session,
} from './lineageIndex'

export interface Match {
  target: Session
  score: number
  nameLikeness: number
  reason: string
}

export interface Scored {
  score: number
  nameLikeness: number
  /** Days apart on the calendar, or null when either start is blank. */
  daysApart: number | null
  /** Sessions of the newer season, other than `s`, that already continue the candidate. */
  continuedBy: number
}

const bigrams = (text: string): string[] => {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, '')} `
  const out: string[] = []
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2))
  return out
}

/** Dice on character bigrams, 0 to 1. */
function dice(a: string, b: string): number {
  const left = bigrams(a)
  const pool = bigrams(b)
  const total = left.length + pool.length
  let hits = 0
  for (const g of left) {
    const at = pool.indexOf(g)
    if (at >= 0) {
      hits++
      pool.splice(at, 1)
    }
  }
  return total === 0 ? 0 : (2 * hits) / total
}

/** Day of the year a session starts, so 2026's Jun 14 and 2027's Jun 13 are the same slot. */
function dayOfYear(iso: string | null): number | null {
  if (!iso) return null
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  return Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5)
}

function daysApart(a: Session, c: Session): number | null {
  const x = dayOfYear(a.start_date)
  const y = dayOfYear(c.start_date)
  if (x === null || y === null) return null
  const d = Math.abs(x - y)
  return Math.min(d, 365 - d)
}

const closeness = (days: number | null): number =>
  days === null ? 0 : days <= 7 ? 1 : days <= 21 ? 0.6 : days <= 45 ? 0.25 : 0

function nightsTerm(a: Session, c: Session): number {
  if (a.nights === null || c.nights === null) return 0
  return a.nights === c.nights ? 0.08 : Math.abs(a.nights - c.nights) <= 1 ? 0.04 : 0
}

/** `candidate` is a session of the season before `s`'s. */
export function scoreMatch(s: Session, candidate: Session, all: readonly Session[]): Scored {
  const nameLikeness = dice(s.name, candidate.name)
  const continuedBy = kidsOf(candidate, all).filter(
    (k) => k.season === s.season && k.id !== s.id
  ).length
  const days = daysApart(s, candidate)
  const score =
    0.5 * nameLikeness +
    (candidate.tab === s.tab ? 0.16 : 0) +
    (candidate.session_type === s.session_type ? 0.04 : 0) +
    0.16 * closeness(days) +
    nightsTerm(s, candidate) +
    (continuedBy ? 0 : 0.06)
  return { score: Math.min(1, score), nameLikeness, daysApart: days, continuedBy }
}

/** The to-link session's one-click suggestion, or null when nothing is close enough. */
export function bestMatch(s: Session, all: readonly Session[]): Match | null {
  if (s.hint) {
    const c = sessionById(all, s.hint)
    // Unless something later continues it: the planner would refuse a link past it.
    if (c && !isMarker(c) && !kidsOf(c, all).some((k) => k.season > c.season && k.id !== s.id)) {
      const { score, nameLikeness } = scoreMatch(s, c, all)
      return { target: c, score, nameLikeness, reason: `same CampMinder id, ran in ${c.season}` }
    }
  }
  const top = all
    .filter(
      (c) =>
        c.season === s.season - 1 &&
        c.id !== s.id &&
        !isMarker(c) &&
        !kidsOf(c, all).some((k) => k.season === s.season && k.id !== s.id)
    )
    .map((c) => ({ c, scored: scoreMatch(s, c, all) }))
    .sort((a, b) => b.scored.score - a.scored.score || byOrder(a.c, b.c))[0]
  if (!top) return null
  const sameTab = top.c.tab === s.tab
  const close = top.scored.daysApart !== null && top.scored.daysApart <= 10
  const { nameLikeness } = top.scored
  if (!(nameLikeness >= 0.55 || (nameLikeness >= 0.4 && sameTab && close))) return null
  const reason = [
    nameLikeness > 0.95 ? 'same name' : 'similar name',
    sameTab ? 'same type' : '',
    close ? 'same week' : '',
  ]
    .filter(Boolean)
    .join(', ')
  return { target: top.c, score: top.scored.score, nameLikeness, reason }
}

export interface PickerRow {
  target: Session
  score: number
  /** "name 80% alike, same type, 5 nights, nothing in 2027 continues it yet" */
  why: string
  /** It is what `s` links to now. */
  current: boolean
  /** The first of the likely matches, while nothing is typed. */
  best: boolean
}

export interface PickerSections {
  likely: PickerRow[]
  rest: PickerRow[]
  skip: PickerRow[]
}

/**
 * The picker's three lists for a session (spec 4.7): likely matches in the season before (same tab, top 4), everything
 * else there (same tab first), and the season before that, same tab, not continued. Markers are never offered: the
 * planner refuses them. `query` matches a name or a tab label.
 */
export function pickerSections(
  s: Session,
  all: readonly Session[],
  query: string,
  tabs: readonly ExplorerTab[] = []
): PickerSections {
  const q = query.trim().toLowerCase()
  const matches = (c: Session) =>
    !q || c.name.toLowerCase().includes(q) || tabLabel(tabs, c.tab).toLowerCase().includes(q)
  const y = s.season - 1
  const row = (c: Session, best = false): PickerRow => {
    const { score, nameLikeness, continuedBy } = scoreMatch(s, c, all)
    const why = [
      `name ${Math.round(nameLikeness * 100)}% alike`,
      c.tab === s.tab ? 'same type' : tabLabel(tabs, c.tab),
      c.nights === null ? '' : nightsText(c.nights),
      continuedBy
        ? `already continued in ${c.season + 1}`
        : `nothing in ${c.season + 1} continues it yet`,
    ]
      .filter(Boolean)
      .join(', ')
    return { target: c, score, why, current: s.prev.includes(c.id), best }
  }
  const pool = all
    .filter((c) => c.season === y && c.id !== s.id && !isMarker(c) && matches(c))
    .map((c) => row(c))
    .sort((a, b) => b.score - a.score)
  const likely = pool.filter((r) => r.target.tab === s.tab).slice(0, 4)
  if (likely[0] && !q) likely[0] = { ...likely[0], best: true }
  const rest = pool
    .filter((r) => !likely.some((l) => l.target.id === r.target.id))
    .sort(
      (a, b) =>
        Number(a.target.tab !== s.tab) - Number(b.target.tab !== s.tab) ||
        byOrder(a.target, b.target)
    )
  const skip = all
    .filter(
      (c) =>
        c.season === y - 1 &&
        c.tab === s.tab &&
        !isMarker(c) &&
        matches(c) &&
        !kidsOf(c, all).some((k) => k.season === y)
    )
    .sort(byOrder)
    .map((c) => row(c))
  return { likely, rest, skip }
}
