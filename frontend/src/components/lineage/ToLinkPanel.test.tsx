import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { unlinked } from '../../test/explorerSession'
import type { DragSlotProps } from './DragSlot'
import type { Session } from './lineageIndex'
import { PAYLOAD } from './testPayload'
import { ToLinkPanel, type ToLinkPanelProps } from './ToLinkPanel'

const EXTRA = [
  unlinked(2027, 9100041, {
    name: 'Quest South',
    tab: 'quest',
    session_type: 'quest',
    order: 20,
    nights: 1,
  }),
  unlinked(2025, 9100042, { name: 'Session Old', order: 9 }),
  unlinked(2026, 9100043, { name: 'Zebra', order: 9 }),
]
const withSessions = (sessions: Session[]) => ({ ...PAYLOAD, sessions })
const DATA = withSessions([...PAYLOAD.sessions, ...EXTRA])
const DONE = withSessions(PAYLOAD.sessions.filter((s) => s.state !== 'to_link' && !s.check))

function setup(
  over: Partial<Omit<ToLinkPanelProps, 'onEdit' | 'onPick' | 'onShow' | 'onFold'>> = {}
) {
  const props = {
    data: DATA,
    right: 2027,
    tab: 'summer',
    maxHeight: 600,
    saving: false,
    onEdit: vi.fn(() => Promise.resolve()),
    onPick: vi.fn<(session: Session) => void>(),
    onShow: vi.fn<(session: Session) => void>(),
    onFold: vi.fn(),
    ...over,
  }
  const view = render(<ToLinkPanel {...props} />)
  return {
    ...props,
    again: (next: Partial<ToLinkPanelProps>) => view.rerender(<ToLinkPanel {...props} {...next} />),
  }
}
const item = (name: string) => {
  const li = screen.getByRole('button', { name }).closest('li')
  if (!li) throw new Error(`no item ${name}`)
  return li
}
const labels = (name: string) =>
  within(item(name))
    .getAllByRole('button')
    .slice(1)
    .map((b) => b.textContent)

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate')
})

describe('ToLinkPanel', () => {
  it('counts the season’s to-dos of every tab, and lists them in tab order', () => {
    setup()
    expect(screen.getByText('To link in 2027')).toBeInTheDocument()
    expect(screen.getByTestId('queue-count')).toHaveTextContent('3')
    expect(screen.getByText(/^No link to 2026 yet\. Drag one left/)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.dataset['item'])).toEqual([
      '2027:9100016',
      '2027:9100007',
      '2027:9100041',
      '2026:9100043',
      '2025:9100042',
    ])
  })

  it('says what an item is and what it likely continues, with that name in bold', () => {
    setup()
    const f = item('Session F')
    expect(f).toHaveTextContent('At Camp, 2027, 5 nights')
    expect(f).toHaveTextContent('Likely Session F (2026), same name, same type, same week')
    expect(within(f).getByText('Session F', { selector: 'b' })).toBeInTheDocument()
    const g = item('Session G Too')
    expect(g).toHaveTextContent('Renamed, still linked')
    expect(within(g).getByText('Session G', { selector: 'b' })).toBeInTheDocument()
    expect(item('Quest South')).toHaveTextContent("No close match among 2026's unlinked sessions.")
  })

  it('has short button words, with Pick a match when there is no suggestion', () => {
    setup()
    expect(labels('Session F')).toEqual(['Link', 'Pick', 'New this year'])
    expect(labels('Session G Too')).toEqual(['Keep the link', 'Change link', 'Not the same'])
    expect(labels('Quest South')).toEqual(['Pick a match', 'New this year'])
  })

  it('sends each edit, and opens the picker for Pick and Change link', () => {
    const { onEdit, onPick } = setup()
    const press = (name: string, button: string) =>
      fireEvent.click(within(item(name)).getByRole('button', { name: button }))
    press('Session F', 'Link')
    expect(onEdit).toHaveBeenLastCalledWith({
      action: 'link',
      year: 2027,
      cm_id: 9100016,
      target: { year: 2026, cm_id: 9100006 },
    })
    press('Session F', 'New this year')
    expect(onEdit).toHaveBeenLastCalledWith({ action: 'new', year: 2027, cm_id: 9100016 })
    press('Session G Too', 'Keep the link')
    expect(onEdit).toHaveBeenLastCalledWith({ action: 'keep', year: 2027, cm_id: 9100007 })
    press('Session G Too', 'Not the same')
    expect(onEdit).toHaveBeenLastCalledWith({ action: 'new', year: 2027, cm_id: 9100007 })
    expect(onEdit).toHaveBeenCalledTimes(4)
    press('Session F', 'Pick')
    press('Session G Too', 'Change link')
    expect(onPick.mock.calls.map(([s]) => s.id)).toEqual(['2027:9100016', '2027:9100007'])
    expect(onEdit).toHaveBeenCalledTimes(4)
  })

  it('shows a session’s card from its name, whatever its tab and season', () => {
    const { onShow } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Quest South' }))
    fireEvent.click(screen.getByRole('button', { name: 'Session Old' }))
    expect(onShow.mock.calls.map(([s]) => s.id)).toEqual(['2027:9100041', '2025:9100042'])
  })

  it('switches off every edit while saving, but not reading or folding', () => {
    const { onFold } = setup({ saving: true })
    for (const li of screen.getAllByRole('listitem')) {
      const [name, ...edits] = within(li).getAllByRole('button')
      expect(name).toBeEnabled()
      expect(edits.length).toBeGreaterThan(0)
      for (const b of edits) expect(b).toBeDisabled()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Fold the list' }))
    expect(onFold).toHaveBeenCalledTimes(1)
  })

  it('says it is done when the season has nothing left, and still lists the left-overs', () => {
    setup({ data: withSessions([...DONE.sessions, ...EXTRA.slice(1)]) })
    expect(screen.getByText('Every 2027 session is linked or marked new.')).toBeInTheDocument()
    expect(screen.getByTestId('queue-count')).toHaveTextContent('0')
    expect(screen.getByText('Left over from earlier seasons')).toBeInTheDocument()
    expect(screen.getByText('Still unlinked in an earlier season.')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('has no left-over section without any, and words one that holds a link to check', () => {
    const { again } = setup({ data: DONE })
    expect(screen.queryByText('Left over from earlier seasons')).toBeNull()
    again({
      data: withSessions([
        ...DONE.sessions,
        {
          ...PAYLOAD.sessions[0]!,
          id: '2026:9100050',
          cm_id: 9100050,
          season: 2026,
          year: 2026,
          name: 'Session Q',
          prev: ['2025:9100001'],
          link: 'rule',
          state: 'linked',
          check: 'renamed',
        },
      ]),
    })
    expect(screen.getByText('Still to link or to check in an earlier season.')).toBeInTheDocument()
  })

  it('hands each item to the drag slot, and uses it only where the item can be dragged', () => {
    const seen: string[] = []
    const Slot = ({ item: it, children }: DragSlotProps) => {
      seen.push(it.session.name)
      return children({ drag: { title: 'grab' }, lifted: true })
    }
    const { again } = setup({ Drag: Slot })
    expect(seen).toEqual(['Session F', 'Session G Too', 'Quest South', 'Zebra', 'Session Old'])
    expect(screen.getAllByTestId('queue-grip')).toHaveLength(1)
    expect(item('Session F')).toHaveAttribute('title', 'grab')
    expect(item('Quest South')).toHaveTextContent('In Quests. Open that tab to drag it.')
    expect(item('Zebra')).toHaveTextContent('Turn back to 2026 to drag it.')
    again({ Drag: Slot, saving: true })
    expect(screen.queryByTestId('queue-grip')).toBeNull()
  })

  it('brings the item a chip named into view', () => {
    const scrolled: string[] = []
    const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset['item'] ?? '')
    }
    setup({ ping: '2027:9100041' })
    expect(scrolled).toEqual(['2027:9100041'])
    if (own) Object.defineProperty(Element.prototype, 'scrollIntoView', own)
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  it('shrinks out an item that is done, once, and never on a turn', () => {
    const ends: Array<() => void> = []
    Element.prototype.animate = vi.fn(() => {
      const motion = { onfinish: null as null | (() => void) }
      ends.push(() => motion.onfinish?.())
      return motion as unknown as Animation
    })
    const { again } = setup()
    const ghosts = () => document.querySelectorAll('[data-leaving]')
    again({ data: withSessions(DATA.sessions.filter((s) => s.id !== '2027:9100016')) })
    expect(ghosts()).toHaveLength(1)
    expect(ghosts()[0]).toHaveTextContent('Session F')
    ends.forEach((end) => end())
    expect(ghosts()).toHaveLength(0)
    again({ data: DATA, right: 2026 })
    expect(ghosts()).toHaveLength(0)
  })
})
