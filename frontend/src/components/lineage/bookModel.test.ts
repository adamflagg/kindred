import { describe, it, expect } from 'vitest'
import { first, session, unlinked, TABS } from '../../test/explorerSession'
import { bookModel, type BookNode } from './bookModel'

const keys = (nodes: BookNode[]): string[] =>
  nodes.flatMap((n) => (n.kind === 'block' ? [`[${n.title}]`, ...keys(n.children)] : [n.key]))

describe('bookModel', () => {
  it('orders the older column by the newer one, so linked cards sit across from each other', () => {
    const o1 = first(2025, 9100001, { name: 'One', order: 0, state: 'linked', link: 'rule' })
    const o2 = first(2025, 9100002, { name: 'Two', order: 1, state: 'linked', link: 'rule' })
    const n1 = session(2026, 9100011, { name: 'N1', order: 0, prev: [o2.id] })
    const n2 = session(2026, 9100012, { name: 'N2', order: 1, prev: [o1.id] })
    const m = bookModel([o1, o2, n1, n2], 'summer', 2025)
    expect(keys(m.newer.nodes)).toEqual([n1.id, n2.id])
    expect(keys(m.older.nodes)).toEqual([o2.id, o1.id])
    expect(m.older.year).toBe(2025)
    expect(m.newer.year).toBe(2026)
  })

  it('draws a likely match across from its unlinked card, as a likely connector', () => {
    const o1 = session(2025, 9100001, { name: 'Elsewhere', order: 0, prev: [] })
    const q = session(2025, 9100002, { name: 'Quest North', order: 1, prev: [] })
    const n1 = session(2026, 9100011, { name: 'Other', order: 0, prev: [o1.id] })
    const u = unlinked(2026, 9100012, { name: 'Quest North', order: 1 })
    const m = bookModel([o1, q, n1, u], 'summer', 2025)
    expect(keys(m.older.nodes)).toEqual([o1.id, q.id])
    const likely = m.links.filter((l) => l.kind === 'likely')
    expect(likely).toHaveLength(1)
    expect(likely[0]!).toMatchObject({ from: u.id, to: q.id, badge: 'likely' })
  })

  it('frames a parent and its children, and keeps parts of one session together though not adjacent', () => {
    const o = [1, 2, 3].map((n) =>
      session(2025, 9100000 + n, { name: `Old ${n}`, order: n - 1, prev: [] })
    )
    const a = session(2026, 9100011, {
      name: 'Part 1',
      order: 0,
      group: 'Session D',
      prev: [o[0]!.id],
    })
    const mid = session(2026, 9100012, { name: 'Middle', order: 1, prev: [o[1]!.id] })
    const b = session(2026, 9100013, {
      name: 'Part 2',
      order: 2,
      group: 'Session D',
      prev: [o[0]!.id],
    })
    const m = bookModel([...o, a, mid, b], 'summer', 2025)
    expect(keys(m.newer.nodes)).toEqual(['[Session D]', a.id, b.id, mid.id])
    const block = m.newer.nodes[0]!
    expect(block.kind === 'block' && block.parts).toBe(2)
  })

  it('orders the older column by the newer column as drawn, with a frame pulled together', () => {
    const o = [1, 2, 3].map((n) =>
      session(2025, 9100000 + n, { name: `Old ${n}`, order: n - 1, prev: [] })
    )
    const a = session(2026, 9100011, {
      name: 'Part 1',
      order: 0,
      group: 'Session D',
      prev: [o[0]!.id],
    })
    const mid = session(2026, 9100012, { name: 'Middle', order: 1, prev: [o[1]!.id] })
    const b = session(2026, 9100013, {
      name: 'Part 2',
      order: 2,
      group: 'Session D',
      prev: [o[2]!.id],
    })
    const m = bookModel([...o, a, mid, b], 'summer', 2025)
    expect(keys(m.newer.nodes)).toEqual(['[Session D]', a.id, b.id, mid.id])
    expect(keys(m.older.nodes)).toEqual([o[0]!.id, o[2]!.id, o[1]!.id])
  })

  it('does not frame a lone session named like its group', () => {
    const a = session(2026, 9100011, { name: 'Solo', order: 0, group: 'Solo', prev: [] })
    expect(bookModel([a], 'summer', 2025).newer.nodes[0]!.kind).toBe('card')
  })

  it('shows a ghost for a link that skips the older season', () => {
    const two = session(2024, 9100001, { name: 'Back Then', prev: [] })
    const n = session(2026, 9100011, { name: 'Now', prev: [two.id], gap: true })
    const m = bookModel([two, n], 'summer', 2025)
    const ghost = m.older.nodes[0]!
    expect(ghost).toMatchObject({ kind: 'ghost', words: 'Now skips 2025' })
    expect(ghost.kind === 'ghost' && ghost.session.id).toBe(two.id)
    expect(m.links[0]!).toMatchObject({ kind: 'skip', from: n.id, badge: 'skips 2025' })
  })

  it('shows a ghost for a link into another tab', () => {
    const teen = session(2025, 9100001, {
      name: 'Teen Trip',
      tab: 'teen',
      session_type: 'tli',
      prev: [],
    })
    const n = session(2026, 9100011, { name: 'Now', prev: [teen.id] })
    const m = bookModel([teen, n], 'summer', 2025, TABS)
    expect(m.older.nodes).toHaveLength(1)
    expect(m.older.nodes[0]!).toMatchObject({
      kind: 'ghost',
      words: 'From Teen Programs: Teen Trip (2025)',
    })
    expect(m.links[0]!.kind).toBe('skip')
    expect(m.links[0]!.badge).toBeNull()
  })

  it('puts the badge of a split once per group', () => {
    const o = session(2025, 9100001, { name: 'Whole', prev: [] })
    const a = session(2026, 9100011, { name: 'Whole A', order: 0, prev: [o.id] })
    const b = session(2026, 9100012, { name: 'Whole B', order: 1, prev: [o.id] })
    const badges = bookModel([o, a, b], 'summer', 2025).links.map((l) => l.badge)
    expect(badges.filter((x) => x === 'split')).toHaveLength(1)
    expect(badges).toHaveLength(2)
  })

  it('puts the badge of a merge once per merged session', () => {
    const o1 = session(2025, 9100001, { name: 'Left', order: 0, prev: [] })
    const o2 = session(2025, 9100002, { name: 'Right', order: 1, prev: [] })
    const n = session(2026, 9100011, { name: 'Both', prev: [o1.id, o2.id] })
    const links = bookModel([o1, o2, n], 'summer', 2025).links
    expect(links.map((l) => l.badge).filter((b) => b === 'merged')).toHaveLength(1)
    expect(links).toHaveLength(2)
  })

  it('tags a rename "renamed", and leaves a same-name link plain', () => {
    const o = session(2025, 9100001, { name: 'Old Name', order: 0, prev: [] })
    const same = session(2025, 9100002, { name: 'Steady', order: 1, prev: [] })
    const n1 = session(2026, 9100011, { name: 'New Name', order: 0, prev: [o.id] })
    const n2 = session(2026, 9100012, { name: 'Steady', order: 1, prev: [same.id] })
    const links = bookModel([o, same, n1, n2], 'summer', 2025).links
    expect(links.find((l) => l.from === n1.id)?.badge).toBe('renamed')
    expect(links.find((l) => l.from === n2.id)?.badge).toBeNull()
  })

  it('keeps a hand link as kind "hand", a kept one too, and a rule link as "rule"', () => {
    const o = [1, 2, 3].map((n) => session(2025, 9100000 + n, { order: n, prev: [] }))
    const hand = session(2026, 9100011, { order: 0, prev: [o[0]!.id], link: 'hand' })
    const kept = session(2026, 9100012, { order: 1, prev: [o[1]!.id], link: 'hand', kept: true })
    const rule = session(2026, 9100013, { order: 2, prev: [o[2]!.id], link: 'rule' })
    const kinds = bookModel([...o, hand, kept, rule], 'summer', 2025).links.map((l) => l.kind)
    expect(kinds).toEqual(['hand', 'hand', 'rule'])
  })

  it('gives an empty column for a season with no sessions, and filters by tab', () => {
    const n = session(2026, 9100011, { prev: [] })
    const m = bookModel([n], 'summer', 2025)
    expect(m.older.nodes).toEqual([])
    expect(m.links).toEqual([])
    const t = bookModel([n], 'teen', 2025)
    expect(t.newer.nodes).toEqual([])
  })

  it('draws no connector for a link from before the first season shown', () => {
    const s = session(2026, 9100011, { prev: [], gap: true, link: 'hand', via: null })
    const m = bookModel([s], 'summer', 2025)
    expect(m.links).toEqual([])
    expect(m.newer.nodes).toHaveLength(1)
  })

  it('keeps a marker as a card', () => {
    const marker = session(2026, 9100011, { marker: 'placeholder', state: 'marker', prev: [] })
    expect(bookModel([marker], 'summer', 2025).newer.nodes[0]!.kind).toBe('card')
  })
})
