/**
 * The book of two seasons, older on the left (spec 4.3). The newer column keeps its own order; the older one is
 * ordered by what links to it from the right, so linked cards sit across from each other, and an unlinked card's
 * likely match is pulled across from it. Parts of one session are matched by `group`, and need not be next to each
 * other in `order`.
 */
import type { ExplorerTab } from '../../types/api-generated'
import { byOrder, isUnlinked, kidsOf, priorsOf, tabLabel, type Session } from './lineageIndex'
import { bestMatch } from './suggest'

export interface CardNode {
  kind: 'card'
  key: string
  session: Session
}

/** A slim row for a link that leaves the older season: past it, or into another tab. Clicking opens `session`. */
export interface GhostNode {
  kind: 'ghost'
  key: string
  /** The older session the link goes to. */
  session: Session
  /** The newer session whose link it is. */
  child: Session
  words: string
}

export interface BlockNode {
  kind: 'block'
  key: string
  title: string
  /** How many sessions the frame holds. */
  parts: number
  children: Array<CardNode | GhostNode>
}

export type BookNode = CardNode | GhostNode | BlockNode

export interface Column {
  year: number
  nodes: BookNode[]
}

export interface BookLink {
  /** A card of the newer column. */
  from: string
  /** A card or ghost of the older column. */
  to: string
  kind: 'rule' | 'hand' | 'skip' | 'likely'
  badge: string | null
  child: Session
  parent: Session
}

export interface Book {
  older: Column
  newer: Column
  links: BookLink[]
}

type Leaf = CardNode | GhostNode

/** Frames by `group`, wherever their members sit; a frame stands where its first member is. */
function frame(leaves: Leaf[], year: number): BookNode[] {
  const frames: Array<{ key: string; title: string | null; items: Leaf[] }> = []
  const byKey = new Map<string, (typeof frames)[number]>()
  for (const leaf of leaves) {
    const group = leaf.kind === 'card' ? leaf.session.group : null
    const key = group ? `g:${group}` : `x:${leaf.key}`
    let f = byKey.get(key)
    if (!f) {
      f = { key, title: group, items: [] }
      byKey.set(key, f)
      frames.push(f)
    }
    f.items.push(leaf)
  }
  return frames.flatMap((f): BookNode[] => {
    const cards = f.items.filter((i): i is CardNode => i.kind === 'card')
    const lone = f.items.length === 1 && cards.length === 1 ? cards[0] : null
    if (!f.title || lone?.session.name === f.title) return f.items
    return [
      {
        kind: 'block',
        key: `g:${year}:${f.title}`,
        title: f.title,
        parts: cards.length,
        children: f.items,
      },
    ]
  })
}

const cardKey = (s: Session) => s.id

export function bookModel(
  all: readonly Session[],
  tab: string,
  left: number,
  tabs: readonly ExplorerTab[] = []
): Book {
  const right = left + 1
  const inTab = (season: number) =>
    all.filter((s) => s.season === season && s.tab === tab).sort(byOrder)

  const newerFlat = inTab(right)
  const newerNodes = frame(
    newerFlat.map((s) => ({ kind: 'card' as const, key: cardKey(s), session: s })),
    right
  )
  // The newer column is drawn framed, parts together; the older one follows it as drawn.
  const newer = newerNodes.flatMap((n) =>
    n.kind === 'block'
      ? n.children.flatMap((c) => (c.kind === 'card' ? [c.session] : []))
      : n.kind === 'card'
        ? [n.session]
        : []
  )
  const older = inTab(left)
  const links: BookLink[] = []
  const ghosts: GhostNode[] = []
  const rank = new Map<string, number>()
  const setRank = (key: string, r: number) => rank.set(key, Math.min(rank.get(key) ?? 1e9, r))
  const split = new Set<string>()
  const merged = new Set<string>()

  newer.forEach((s, i) => {
    const priors = priorsOf(s, all)
    priors.forEach((p, j) => {
      const direct = p.season === left && p.tab === tab
      const skips = p.season < left
      const hand = s.link === 'hand'
      let kind: BookLink['kind'] = hand ? 'hand' : 'rule'
      let badge: string | null = null
      let to = cardKey(p)
      if (direct) {
        setRank(to, i + j * 0.01)
        if (priors.length > 1) {
          if (!merged.has(s.id)) badge = 'merged'
          merged.add(s.id)
        } else if (kidsOf(p, all).filter((k) => k.season === s.season).length > 1) {
          if (!split.has(p.id)) badge = 'split'
          split.add(p.id)
        } else if (p.name !== s.name) {
          badge = 'renamed'
        }
      } else {
        to = `gh:${s.id}|${p.id}`
        const words =
          skips && p.tab === tab
            ? `${s.name} skips ${left}`
            : `From ${tabLabel(tabs, p.tab)}: ${p.name} (${p.season})`
        ghosts.push({ kind: 'ghost', key: to, session: p, child: s, words })
        rank.set(to, i + 0.2 + j * 0.01)
        kind = 'skip'
        badge = skips ? `skips ${left}` : null
      }
      links.push({ from: cardKey(s), to, kind, badge, child: s, parent: p })
    })
    if (isUnlinked(s)) {
      const match = bestMatch(s, all)
      const t = match?.target
      if (t?.season === left && t.tab === tab) {
        setRank(cardKey(t), i + 0.05)
        links.push({
          from: cardKey(s),
          to: cardKey(t),
          kind: 'likely',
          badge: 'likely',
          child: s,
          parent: t,
        })
      }
    }
  })

  // Older cards in the newer column's order; the ones nothing points at stay after the card before them.
  let last = -1
  const cards: Array<CardNode & { rank: number }> = older.map((s) => {
    const key = cardKey(s)
    if (rank.has(key)) last = rank.get(key) as number
    else {
      last += 0.001
      rank.set(key, last + 0.4)
    }
    return { kind: 'card', key, session: s, rank: rank.get(key) as number }
  })
  const ordered: Array<Leaf & { rank: number }> = [
    ...cards,
    ...ghosts.map((g) => ({ ...g, rank: rank.get(g.key) as number })),
  ].sort((a, b) => a.rank - b.rank)

  const strip = ({ rank: _rank, ...leaf }: Leaf & { rank: number }): Leaf => leaf
  return {
    older: { year: left, nodes: frame(ordered.map(strip), left) },
    newer: { year: right, nodes: newerNodes },
    links,
  }
}
