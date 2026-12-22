/**
 * Small shared helpers for the lineage page's rules. Every fact about a session (its state, its link, what it
 * needs) is the server's answer on the row: nothing here re-derives the read rule (docs/reference/session-lineages.md).
 */
import type { ExplorerSession, ExplorerTab, LineagePlanRequest } from '../../types/api-generated'

export type Session = ExplorerSession
export type EditRequest = LineagePlanRequest
export interface Ref {
  year: number
  cm_id: number
}

/** A session is named "<year>:<cm_id>", by the season CampMinder filed it in. */
export function refOf(id: string): Ref {
  const [year, cmId] = id.split(':')
  return { year: Number(year), cm_id: Number(cmId) }
}

export const nightsText = (n: number): string => `${n} night${n === 1 ? '' : 's'}`

/** To link: nothing earlier, and nobody has said it is new. */
export const isUnlinked = (s: Session): boolean => s.state === 'to_link'

/** Linked, but nobody has looked since it changed (a rename, or an inherited season setting). */
export const needsCheck = (s: Session): boolean => s.state === 'linked' && s.check !== null

/** What the to-link panel counts. */
export const isDue = (s: Session): boolean => isUnlinked(s) || needsCheck(s)

export const isMarker = (s: Session): boolean => s.marker !== null

interface Index {
  byId: Map<string, Session>
  kids: Map<string, Session[]>
}

const indexes = new WeakMap<readonly Session[], Index>()

function indexOf(all: readonly Session[]): Index {
  let found = indexes.get(all)
  if (!found) {
    const byId = new Map(all.map((s) => [s.id, s]))
    const kids = new Map<string, Session[]>()
    for (const s of all) {
      for (const p of s.prev) kids.set(p, [...(kids.get(p) ?? []), s])
    }
    found = { byId, kids }
    indexes.set(all, found)
  }
  return found
}

export const sessionById = (all: readonly Session[], id: string): Session | undefined =>
  indexOf(all).byId.get(id)

/** The sessions it is linked to, among the ones served. */
export function priorsOf(s: Session, all: readonly Session[]): Session[] {
  const { byId } = indexOf(all)
  return s.prev.flatMap((id) => byId.get(id) ?? [])
}

/** The sessions linked to it. */
export const kidsOf = (s: Session, all: readonly Session[]): Session[] =>
  indexOf(all).kids.get(s.id) ?? []

export function tabLabel(tabs: readonly ExplorerTab[], key: string): string {
  return tabs.find((t) => t.key === key)?.label ?? key
}

/** "Name (2026)", or "2026's Name (2)" when the name ends in a bracket. */
export const named = (s: Session): string =>
  s.name.endsWith(')') ? `${s.season}'s ${s.name}` : `${s.name} (${s.season})`

/** The newest season among the sessions. */
export const newestSeason = (all: readonly Session[]): number =>
  all.reduce((m, s) => Math.max(m, s.season), 0)

/** "2025" or "2025–2026". */
export const seasonSpan = (a: number, b: number): string => (a === b ? `${a}` : `${a}–${b}`)

/** The seasons between the oldest of its priors and `s` that none of them sits in, or null when there are none. */
export function skippedSeasons(s: Session, priors: readonly Session[]): string | null {
  if (!priors.length) return null
  const oldest = Math.min(...priors.map((p) => p.season))
  const held = new Set(priors.map((p) => p.season))
  const skipped = Array.from({ length: s.season - 1 - oldest }, (_, i) => oldest + 1 + i).filter(
    (y) => !held.has(y)
  )
  const [from] = skipped
  return from === undefined ? null : seasonSpan(from, skipped[skipped.length - 1] ?? from)
}

/** The first season the page shows. */
export const firstSeason = (all: readonly Session[]): number =>
  all.reduce((m, s) => Math.min(m, s.season), Infinity)

export const byOrder = (a: Session, b: Session): number => a.order - b.order
