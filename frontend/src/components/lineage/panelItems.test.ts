import { describe, it, expect } from 'vitest'
import { first, session, unlinked, TABS } from '../../test/explorerSession'
import type { Session } from './lineageIndex'
import {
  dueCount,
  panelItems,
  panelLabel,
  panelLede,
  panelStartsOpen,
  railInitials,
} from './panelItems'

const prior = session(2026, 9100001, { name: 'Lakeside Week', prev: [], order: 0 })
const sum = unlinked(2027, 9100002, { name: 'Lakeside Week', order: 0 })
const quest = unlinked(2027, 9100003, {
  name: 'Quest North',
  tab: 'quest',
  session_type: 'quest',
  order: 1,
})
const teen = unlinked(2027, 9100004, {
  name: 'Teen Trip',
  tab: 'teen',
  session_type: 'tli',
  order: 2,
})
const check = session(2027, 9100005, {
  name: 'Renamed',
  prev: ['2026:9100005'],
  check: 'renamed',
  order: 3,
})
const oldNo = unlinked(2025, 9100006, { name: 'Left Over A', order: 0 })
const oldB = unlinked(2026, 9100007, { name: 'Left Over B', order: 4 })
const oldChk = session(2026, 9100008, {
  check: 'renamed',
  prev: ['2025:9100008'],
  name: 'Left Over C',
  order: 5,
})
const marker = session(2027, 9100009, {
  marker: 'placeholder',
  state: 'marker',
  prev: [],
  order: 6,
})
const checkWas = session(2026, 9100005, { name: 'Renamed', prev: [], order: 9 })
const all = [
  first(2022, 9100010),
  prior,
  checkWas,
  sum,
  quest,
  teen,
  check,
  oldNo,
  oldB,
  oldChk,
  marker,
]

describe('panelItems', () => {
  it('lists every type of the season on show, in tab order', () => {
    const { due } = panelItems(all, 2027, 'summer', TABS)
    expect(due.map((i) => i.session.name)).toEqual([
      'Lakeside Week',
      'Quest North',
      'Teen Trip',
      'Renamed',
    ])
  })

  it('counts the to-check items, and says what each one is', () => {
    const { due } = panelItems(all, 2027, 'summer', TABS)
    expect(due.map((i) => i.kind)).toEqual(['to_link', 'to_link', 'to_link', 'check'])
    expect(dueCount(all, 2027)).toBe(4)
    expect(dueCount(all, 2027, 'quest')).toBe(1)
    expect(dueCount(all, 2022)).toBe(0)
  })

  it('suggests a match with its sentence, or says there is none', () => {
    const { due } = panelItems(all, 2027, 'summer', TABS)
    expect(due[0]!.suggestion?.target.id).toBe('2026:9100001')
    expect(due[0]!.sentence).toBe('Likely Lakeside Week (2026), same name, same type, same week')
    expect(due[1]!.suggestion).toBeNull()
    expect(due[1]!.sentence).toBe("No close match among 2026's unlinked sessions.")
  })

  it('words a to-check item', () => {
    const { due } = panelItems(all, 2027, 'summer', TABS)
    expect(due[3]!.sentence).toBe('Keeps the link to Renamed (2026), renamed. Same CampMinder id.')
    expect(due[3]!.meta).toBe('At Camp, 2027, 5 nights')
  })

  it('words a to-check item whose link has a row', () => {
    const p = session(2026, 9100031, { name: 'Prior', prev: [] })
    const s = session(2027, 9100032, { prev: [p.id], link: 'hand', via: null, check: 'renamed' })
    const { due } = panelItems([p, s], 2027, 'summer', TABS)
    expect(due[0]!.sentence).toBe('Keeps the link to Prior (2026). Renamed since it was saved.')
  })

  it('copes with a link from before the first season shown', () => {
    const s = session(2027, 9100033, {
      prev: [],
      gap: true,
      link: 'hand',
      via: null,
      check: 'renamed',
    })
    const { due } = panelItems([s], 2027, 'summer', TABS)
    expect(due[0]!.sentence).toBe('Keeps the link. Renamed since it was saved.')
  })

  it('offers the same actions as the card and the drawer', () => {
    const { due } = panelItems(all, 2027, 'summer', TABS)
    expect(due[0]!.actions.map((a) => a.label)).toEqual([
      'Link to Lakeside Week',
      'Pick a match',
      'New this year',
    ])
    expect(due[3]!.actions.map((a) => a.label)).toEqual([
      'Keep the link',
      'Change link',
      'Not the same session',
    ])
  })

  it('can drag only an item of the tab on show, and says why not', () => {
    const { due } = panelItems(all, 2027, 'summer', TABS)
    expect(due[0]!.draggable).toBe(true)
    expect(due[1]!.draggable).toBe(false)
    expect(due[1]!.hint).toBe('In Quests. Open that tab to drag it.')
    expect(due[3]!.draggable).toBe(false)
    expect(due[3]!.hint).toBe('')
  })

  it('lists the left-overs newest first, greyed, never draggable, and not counted', () => {
    const { leftOver } = panelItems(all, 2027, 'summer', TABS)
    expect(leftOver.map((i) => i.session.name)).toEqual([
      'Left Over B',
      'Left Over C',
      'Left Over A',
    ])
    expect(leftOver.every((i) => i.old && !i.draggable)).toBe(true)
    expect(leftOver[0]!.hint).toBe('Turn back to 2026 to drag it.')
    expect(dueCount(all, 2027)).toBe(4)
  })

  it('never lists a marker or a first-season session', () => {
    const items = panelItems(all, 2027, 'summer', TABS)
    const names = [...items.due, ...items.leftOver].map((i) => i.session.name)
    expect(names).not.toContain('Session A')
    expect(items.due.some((i) => i.session.id === marker.id)).toBe(false)
  })
})

describe('panelStartsOpen', () => {
  it('opens when the season on show has something to link, and is a rail without', () => {
    expect(panelStartsOpen(all, 2027)).toBe(true)
    expect(panelStartsOpen(all, 2022)).toBe(false)
  })

  it('does not open for left-overs alone', () => {
    expect(panelStartsOpen([oldNo, session(2027, 9100050, { prev: [] })], 2027)).toBe(false)
  })
})

describe('railInitials', () => {
  it('uses the first initial and a short number', () => {
    expect(railInitials('Family Camp 2')).toBe('F2')
    expect(railInitials('Weekend 5 Extra')).toBe('W5')
  })
  it('uses two initials otherwise, or two letters of one word', () => {
    expect(railInitials('Quest North')).toBe('QN')
    expect(railInitials('Lakeside')).toBe('LA')
    expect(railInitials('Week of the Lake')).toBe('WL')
  })
  it('does not let a leading number stand for the initial', () => {
    expect(railInitials('2 Week Session')).toBe('W2')
  })
  it('never fails on an odd name', () => {
    expect(railInitials('')).toBe('?')
  })
})

describe('panelLede', () => {
  const lede = (over: typeof all) => panelLede(panelItems(over, 2027, 'summer', TABS).due, 2027)

  it('says what to do with a session that has no link', () => {
    expect(lede([prior, sum])).toBe(
      'No link to 2026 yet. Drag one left onto the 2026 card it continues, or use its buttons.'
    )
  })

  it('adds the to-check ones, and says only those when there is nothing else', () => {
    expect(lede([prior, sum, checkWas, check])).toBe(
      'No link to 2026 yet. Drag one left onto the 2026 card it continues, or use its buttons. The others are linked but need a look: keep the link, or change it.'
    )
    expect(lede([checkWas, check])).toBe(
      'Linked to an earlier season, but something changed and nobody has looked: keep the link, or change it.'
    )
  })

  it('says to drag only when something listed can be dragged from the open tab', () => {
    expect(panelLede(panelItems([prior, sum], 2027, 'teen', TABS).due, 2027)).toBe(
      'No link to 2026 yet. Use the buttons on each one.'
    )
  })

  it('is empty when nothing is due', () => {
    expect(lede([prior])).toBe('')
  })
})

describe('an item to check', () => {
  const kick = (s: typeof check) => panelItems([checkWas, s], 2027, 'summer', TABS).due[0]?.kick
  it('says above its name why it is there', () => {
    expect(kick(check)).toBe('Renamed, still linked')
    expect(kick({ ...check, check: 'inherited_offset' })).toBe('Linked, to check')
  })
  it('has nothing to say above a session with no link', () => {
    expect(panelItems([prior, sum], 2027, 'summer', TABS).due[0]?.kick).toBe('')
  })
})

describe('panelLabel', () => {
  const words = (s: Session, over: Session[] = []) => {
    const [item] = panelItems([s, ...over], 2027, 'summer', TABS).due
    return item?.actions.map((a) => panelLabel(a, item))
  }
  it('shortens what the item already says, and nothing else', () => {
    const s = unlinked(2027, 9100090, { name: 'Session K' })
    const p = session(2026, 9100091, { name: 'Session K', prev: [], state: 'new', link: 'none' })
    expect(words(s, [p])).toEqual(['Link', 'Pick', 'New this year'])
    expect(words(s)).toEqual(['Pick a match', 'New this year'])
  })
})
