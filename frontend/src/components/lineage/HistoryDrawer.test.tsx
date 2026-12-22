import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { session } from '../../test/explorerSession'
import { HistoryDrawer, type HistoryDrawerProps } from './HistoryDrawer'
import type { Session } from './lineageIndex'
import { PAYLOAD } from './testPayload'

const A = '2027:9100001'
const B = '2027:9100012'
const D1 = '2027:9100014'
const E = '2027:9100005'
const F = '2027:9100016'
const G = '2027:9100007'
const H = '2027:9100008'

function setup(id: string, over: Partial<HistoryDrawerProps> = {}) {
  const spies = {
    onEdit: vi.fn(() => Promise.resolve()),
    onPick: vi.fn(),
    onMore: vi.fn(),
    onOpen: vi.fn(),
    onShow: vi.fn(),
    onClose: vi.fn(),
  }
  const props: HistoryDrawerProps = {
    data: PAYLOAD,
    id,
    right: 2027,
    tab: 'summer',
    saving: false,
    ...spies,
    ...over,
  }
  const view = render(<HistoryDrawer {...props} />)
  return {
    ...spies,
    unmount: view.unmount,
    again: (next: Partial<HistoryDrawerProps>) =>
      view.rerender(<HistoryDrawer {...props} {...next} />),
  }
}
const sessions = (...changed: Session[]) => ({
  ...PAYLOAD,
  sessions: PAYLOAD.sessions.map((s) => changed.find((c) => c.id === s.id) ?? s),
})
const drawer = () => screen.getByRole('dialog', { name: 'Session history' })
const about = () => screen.getByTestId('history-session')
const buttons = () =>
  within(about())
    .queryAllByRole('button')
    .map((b) => b.textContent)
/** jsdom has no AnimationEvent, so React listens for the prefixed name. */
const slideOut = () => fireEvent(drawer(), new Event('webkitAnimationEnd', { bubbles: true }))

describe('HistoryDrawer', () => {
  it('says what the history holds, and which session is open', () => {
    setup(D1)
    expect(screen.getByTestId('slide-in-kicker')).toHaveTextContent('At Camp, part of Session D')
    expect(drawer()).toHaveTextContent('2 seasons, 2026 to 2027, split, a link set by hand')
    expect(about()).toHaveTextContent('Session D, first half')
    expect(about()).toHaveTextContent(
      '2027, 5 nights, Jun 13, 2027 to Jun 18, 2027, CampMinder id 9100014'
    )
    expect(screen.getByTitle('Lineage key')).toHaveTextContent('ID:9100014')
  })

  it('says when CampMinder filed it in another season, and leaves out what is not known', () => {
    const odd = session(2028, 9100070, {
      season: 2027,
      nights: null,
      start_date: null,
      end_date: null,
    })
    setup(odd.id, { data: { ...PAYLOAD, sessions: [...PAYLOAD.sessions, odd] } })
    expect(about()).toHaveTextContent('2027 (filed under 2028), no dates, CampMinder id 9100070')
  })

  it('says a link was set by hand', () => {
    setup(B)
    expect(about()).toHaveTextContent('Continues Session B (2026). Set by hand.')
  })

  it.each([
    ['linked by rule', A, ['Change link', 'Not the same session', 'More']],
    ['linked by hand', B, ['Change link', 'Unlink', 'More']],
    ['to link', F, ['Link to Session F', 'Pick a match', 'New this year', 'More']],
    ['to check', G, ['Keep the link', 'Change link', 'Not the same session', 'More']],
    ['a placeholder', H, ['Clear marker', 'More']],
  ])('has the buttons of a session that is %s', (_, id, expected) => {
    setup(id)
    expect(buttons()).toEqual(expected)
  })

  it('has the buttons of a session marked new', () => {
    setup(F, {
      data: sessions(
        session(2027, 9100016, { name: 'Session F', prev: [], state: 'new', link: 'none' })
      ),
    })
    expect(buttons()).toEqual(['Link to 2026 instead', 'Undo “new this year”', 'More'])
  })

  it('sends each edit to onEdit, and picking to onPick', () => {
    const { onEdit, onPick } = setup(F)
    fireEvent.click(screen.getByText('Link to Session F'))
    fireEvent.click(screen.getByText('New this year'))
    expect(onEdit.mock.calls).toEqual([
      [{ action: 'link', year: 2027, cm_id: 9100016, target: { year: 2026, cm_id: 9100006 } }],
      [{ action: 'new', year: 2027, cm_id: 9100016 }],
    ])
    fireEvent.click(screen.getByText('Pick a match'))
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: F }))
  })

  it('opens the More menu at its own button', () => {
    const { onMore } = setup(A)
    const more = screen.getByRole('button', { name: 'More' })
    fireEvent.click(more)
    expect(onMore).toHaveBeenCalledWith(expect.objectContaining({ id: A }), more)
  })

  it('has every edit off while a save runs, and still reads', () => {
    const { onOpen } = setup(F, { saving: true, right: 2025 })
    for (const name of ['Link to Session F', 'Pick a match', 'New this year', 'More']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.getByRole('button', { name: 'Open 2027 in the book' })).toBeEnabled()
    fireEvent.click(within(screen.getByTestId('history-rows')).getByRole('button'))
    expect(onOpen).toHaveBeenCalledWith(F)
  })

  it('stays open on a session it was leaving, once that one is opened again', () => {
    const { again } = setup('2026:9100001', { right: 2024 })
    const leaving = () => screen.getByTestId('history-drawer').className.includes('slide-out')
    fireEvent.click(screen.getByRole('button', { name: 'Open 2026 in the book' }))
    expect(leaving()).toBe(true)
    fireEvent.click(within(screen.getByTestId('history-rows')).getAllByRole('button')[0] as Element)
    again({ id: A })
    expect(leaving()).toBe(false)
    again({ id: '2026:9100001' })
    expect(leaving()).toBe(false)
  })

  it('only reads when nothing can be edited', () => {
    setup(A, { onEdit: undefined })
    expect(buttons()).toEqual([])
  })

  it('lists the seasons newest first, with the ones it was not in', () => {
    setup(E)
    const rows = screen.getByTestId('history-rows')
    expect(rows).toHaveTextContent('Not in 2026')
    const names = within(rows).getAllByRole('button')
    expect(names).toHaveLength(2)
    expect(names[0]).toHaveTextContent('Jun 13, 5 nights')
    expect(names[0]).toHaveAttribute('aria-current', 'true')
    expect(rows).toHaveTextContent('Now')
    // The newest season of the page is the current one, whichever season this session ended in.
    expect(within(rows).getByText('2027').className).not.toBe(
      within(rows).getByText('2025').className
    )
  })

  it('names the tab of a session that came from another one, and says what still needs a link', () => {
    setup('2027:9100032')
    expect(screen.getByTestId('history-rows')).toHaveTextContent('Jun 13, 5 nights, Teen Programs')
  })

  it('badges a session still to link', () => {
    setup(F)
    expect(screen.getByTestId('history-rows')).toHaveTextContent('To link')
  })

  it('opens another session of the timeline in the same drawer', () => {
    const { onOpen, onClose, again } = setup(A)
    const rows = within(screen.getByTestId('history-rows')).getAllByRole('button')
    fireEvent.click(rows[2] as HTMLElement)
    expect(onOpen.mock.calls).toEqual([['2025:9100001']])
    const before = drawer()
    again({ id: '2025:9100001' })
    expect(drawer()).toBe(before)
    expect(about()).toHaveTextContent('2025, 5 nights')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('names what rides along, and the row’s note', () => {
    const { again } = setup(A)
    expect(drawer()).toHaveTextContent('Rides along with it (not lineages):')
    expect(screen.getByText('Adult Reg: Weekend 1')).toBeInTheDocument()
    expect(drawer()).not.toHaveTextContent('Row note')
    again({
      id: B,
      data: sessions(
        session(2027, 9100012, { name: 'Session B', link: 'hand', note: 'Moved a week later' })
      ),
    })
    expect(drawer()).toHaveTextContent('Row note: Moved a week later')
    expect(drawer()).not.toHaveTextContent('Rides along')
  })

  describe('Open in the book', () => {
    it('is not offered for a session on show', () => {
      setup('2026:9100001')
      expect(screen.queryByText(/in the book/)).toBeNull()
    })

    it.each([
      ['another season', '2025:9100001', {}, 'Open 2025 in the book'],
      ['another tab', A, { tab: 'teen' }, 'Open 2027 in the book'],
    ])('shows the card of %s, and the drawer slides away', (_, id, over, label) => {
      const { onShow, onClose } = setup(id, over)
      fireEvent.click(screen.getByText(label))
      expect(onShow).toHaveBeenCalledWith(expect.objectContaining({ id }))
      slideOut()
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('closes on Escape, on its scrim and on its X, after the slide', () => {
    for (const leave of [
      () => fireEvent.keyDown(document, { key: 'Escape' }),
      () => fireEvent.click(screen.getByTestId('history-scrim')),
      () => fireEvent.click(screen.getByRole('button', { name: 'Close panel' })),
    ]) {
      const { onClose, unmount } = setup(A)
      leave()
      expect(onClose).not.toHaveBeenCalled()
      slideOut()
      expect(onClose).toHaveBeenCalledTimes(1)
      unmount()
    }
  })

  it('reads a refetch, and closes when the session is gone', () => {
    const { again, onClose } = setup(A)
    again({ data: sessions(session(2027, 9100001, { name: 'Session A Plus' })) })
    expect(about()).toHaveTextContent('Session A Plus')
    again({ data: { ...PAYLOAD, sessions: PAYLOAD.sessions.filter((s) => s.id !== A) } })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
