/** The page with its edits on: the to-link panel, the history drawer, the menu, the picker, dragging, and what a save does. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unlinked } from '../../test/explorerSession'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'

const { motion } = vi.hoisted(() => ({
  motion: { hold: false, finish: null as null | (() => void), said: [] as string[] },
}))
/** Each motion applies its change at once, and ends at once unless `hold` is on; then `finishMotion()` ends it. */
const { play } = vi.hoisted(() => ({
  play: (name: string) => (_root: unknown, change: () => void) => {
    motion.said.push(name)
    change()
    return motion.hold
      ? new Promise<void>((resolve) => (motion.finish = resolve))
      : Promise.resolve()
  },
}))
vi.mock('./slideTurn', () => ({
  slideTurn: play('turn'),
  fadeUp: play('tab'),
  openBook: () => null,
}))
vi.mock('./foldPanel', () => ({ foldPanel: play('fold') }))
vi.mock('./cardFlash', async (real) => ({
  ...(await real<typeof import('./cardFlash')>()),
  flashCard: vi.fn(),
}))

const query = {
  data: undefined as SessionLineageExplorerResponse | undefined,
  error: null,
  isPending: false,
  isFetching: false,
  refetch: vi.fn(),
}
vi.mock('../../hooks/lineage/useLineageExplorer', () => ({ useLineageExplorer: () => query }))

import { flashCard } from './cardFlash'
import { askedAt, forgetAsker } from './editAnchor'
import { LineageExplorer, type LineageExplorerProps } from './LineageExplorer'
import type { EditRequest } from './lineageIndex'
import { forgetOwnScroll } from './ownScroll'
import { PAYLOAD } from './testPayload'
import { forgetPanelChoice } from './usePanelMode'

// Session F waits in At Camp, Session G Too is to check, and Quest South waits in another tab.
const DATA: SessionLineageExplorerResponse = {
  ...PAYLOAD,
  sessions: [
    ...PAYLOAD.sessions,
    unlinked(2027, 9100033, { name: 'Quest South', tab: 'quest', session_type: 'quest', order: 9 }),
  ],
}
const change = (id: string, over: Partial<(typeof DATA.sessions)[number]>) => ({
  ...DATA,
  sessions: DATA.sessions.map((s) => (s.id === id ? { ...s, ...over } : s)),
})
const F = '2027:9100016'
const LINK_F = {
  action: 'link',
  year: 2027,
  cm_id: 9100016,
  target: { year: 2026, cm_id: 9100006 },
}

let finishEdit: () => void
const onEdit = vi.fn((_: EditRequest) => new Promise<void>((resolve) => (finishEdit = resolve)))

function page(props: Partial<LineageExplorerProps> = {}, url = '/x') {
  const ui = (over: Partial<LineageExplorerProps>) => (
    <MemoryRouter initialEntries={[url]}>
      <LineageExplorer initialSeason={2027} onEdit={onEdit} {...props} {...over} />
    </MemoryRouter>
  )
  const view = render(ui({}))
  return { ...view, again: (over: Partial<LineageExplorerProps> = {}) => view.rerender(ui(over)) }
}
const tick = () => act(async () => Promise.resolve())
const finishMotion = () =>
  act(async () => {
    motion.finish?.()
    motion.finish = null
    await Promise.resolve()
  })
const panel = () => screen.queryByText('To link in 2027')?.closest('section') as HTMLElement
const item = (id: string) =>
  document.querySelector<HTMLElement>(`[data-side] [data-item="${id}"]`) as HTMLElement
const card = (id: string) =>
  document.querySelector<HTMLElement>(`article[data-key="${id}"]`) as HTMLElement
const drawer = () => screen.queryByRole('dialog', { name: 'Session history' })
const endSlide = () =>
  // jsdom has no AnimationEvent, so React listens for the prefixed name.
  fireEvent(drawer() as HTMLElement, new Event('webkitAnimationEnd', { bubbles: true }))
const right = () => screen.getByTestId('lineage-head-newer').textContent

beforeEach(() => {
  Object.assign(query, { data: DATA })
  Object.assign(motion, { hold: false, finish: null, said: [] })
  forgetPanelChoice()
  forgetAsker()
  forgetOwnScroll()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('the to-link panel in the page', () => {
  it('stands open beside the book with something to link, and folds to its rail and back', async () => {
    page()
    expect(within(panel()).getByText('Quest South')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Fold the list' }))
    await tick()
    expect(panel()).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Open the list' }))
    await tick()
    expect(panel()).toBeInTheDocument()
    expect(motion.said).toEqual(['fold', 'fold'])
  })

  it('opens from a chip of the rail', async () => {
    page()
    fireEvent.click(screen.getByRole('button', { name: 'Fold the list' }))
    await tick()
    const chip = item(F)
    expect(chip.tagName).toBe('BUTTON')
    fireEvent.click(chip)
    await tick()
    expect(item(F).tagName).toBe('LI')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('keeps the user’s choice through a turn, and takes the lines away while it moves', async () => {
    page()
    motion.hold = true
    fireEvent.click(screen.getByRole('button', { name: 'Fold the list' }))
    expect(screen.queryByTestId('lineage-lines')).toBeNull()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(right()).toContain('2027')
    await finishMotion()
    expect(screen.getByTestId('lineage-lines')).toBeInTheDocument()
    motion.hold = false
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await tick()
    expect(right()).toContain('2026')
    expect(screen.getByRole('button', { name: 'Open the list' })).toBeInTheDocument()
  })

  it('opens by itself when an edit leaves something to link', async () => {
    const linked = change(F, { state: 'linked', prev: ['2026:9100006'], link: 'hand' })
    const none = {
      ...linked,
      sessions: linked.sessions
        .filter((s) => s.id !== '2027:9100033')
        .map((s) => ({ ...s, check: null })),
    }
    query.data = none
    const view = page()
    expect(screen.getByRole('button', { name: 'Open the list' })).toBeInTheDocument()
    query.data = {
      ...none,
      sessions: none.sessions.map((s) =>
        s.id === F ? { ...s, state: 'to_link', prev: [], link: 'none' } : s
      ),
    }
    view.again()
    await waitFor(() => expect(panel()).toBeInTheDocument())
  })

  it('rings the card its item stands for while the pointer is on it', () => {
    page()
    const plain = card(F).className
    fireEvent.pointerOver(item(F))
    expect(card(F).className).not.toBe(plain)
    fireEvent.pointerLeave(document.querySelector('[data-side]') as HTMLElement)
    expect(card(F).className).toBe(plain)
    // One that is linked and only asks for a look, too.
    fireEvent.pointerOver(item('2027:9100007'))
    expect(card('2027:9100007').className).toContain('34%')
  })
})

describe('showing a card', () => {
  const show = (name: string) => fireEvent.click(within(panel()).getByRole('button', { name }))

  it('scrolls to it and flashes it, amber while it is still due', async () => {
    page()
    show('Session F')
    await tick()
    expect(flashCard).toHaveBeenCalledWith(card(F), true)
    expect(motion.said).toEqual([])
  })

  it('switches the tab first', async () => {
    page()
    motion.hold = true
    show('Quest South')
    await tick()
    expect(card('2027:9100033')).toBeInTheDocument()
    expect(flashCard).not.toHaveBeenCalled()
    await finishMotion()
    expect(flashCard).toHaveBeenCalledWith(card('2027:9100033'), true)
    expect(motion.said).toEqual(['tab'])
  })

  it('turns to the season of a session opened from its history', async () => {
    page()
    fireEvent.click(card('2027:9100001'))
    const history = within(screen.getByTestId('history-rows'))
    fireEvent.click(history.getAllByRole('button')[3] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Open 2024 in the book' }))
    await tick()
    endSlide()
    expect(right()).toContain('2024')
    expect(flashCard).toHaveBeenCalledWith(card('2024:9100001'), false)
    expect(motion.said).toEqual(['turn'])
  })

  it('waits for a running motion, and then goes', async () => {
    page()
    motion.hold = true
    fireEvent.click(screen.getByRole('button', { name: 'Older season' }))
    fireEvent.click(card('2026:9100001'))
    const history = within(screen.getByTestId('history-rows'))
    fireEvent.click(history.getAllByRole('button')[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Open 2027 in the book' }))
    await tick()
    expect(right()).toContain('2026')
    await finishMotion()
    expect(right()).toContain('2027')
    expect(flashCard).not.toHaveBeenCalled()
    await finishMotion()
    expect(flashCard).toHaveBeenCalledWith(card('2027:9100001'), false)
  })

  it('waits for an edit to end: its question would take the scroll for a no', async () => {
    page()
    motion.hold = true
    show('Quest South')
    await tick()
    fireEvent.click(within(item(F)).getByRole('button', { name: 'Link' }))
    await finishMotion()
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    await act(async () => finishEdit())
    await tick()
    expect(flashCard).toHaveBeenCalledWith(card('2027:9100033'), true)
  })

  it('gives up on a session the data has lost, and one whose tab is gone', async () => {
    const view = page()
    motion.hold = true
    show('Quest South')
    query.data = { ...DATA, sessions: DATA.sessions.filter((s) => s.id !== '2027:9100033') }
    view.again()
    await finishMotion()
    expect(flashCard).not.toHaveBeenCalled()
    motion.hold = false
    query.data = { ...DATA, tabs: DATA.tabs.filter((t) => t.key !== 'quest') }
    view.again()
    motion.said = []
    show('Quest South')
    await tick()
    await tick()
    expect(motion.said.length).toBeLessThanOrEqual(1)
    expect(flashCard).not.toHaveBeenCalled()
  })
})

describe('the controls over the page', () => {
  it('opens the history from a card and from a slim row', () => {
    page()
    fireEvent.click(card(F))
    expect(drawer()).toHaveTextContent('Session F')
    fireEvent.click(screen.getByTestId('history-scrim'))
    endSlide()
    expect(drawer()).toBeNull()
    fireEvent.click(screen.getByTitle('Session E skips 2026'))
    expect(drawer()).toHaveTextContent('Session E')
  })

  it('opens the menu at a card’s More button, and a second click closes it', () => {
    page()
    const more = within(card(F)).getByRole('button', { name: 'More' })
    fireEvent.mouseDown(more)
    fireEvent.click(more)
    expect(drawer()).toBeNull()
    expect(screen.getByRole('menu')).toHaveTextContent('Session F')
    fireEvent.mouseDown(more)
    fireEvent.click(more)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(more)
    fireEvent.click(screen.getByText('Mark duplicate'))
    expect(onEdit).toHaveBeenCalledWith({ action: 'mark_duplicate', year: 2027, cm_id: 9100016 })
  })

  it('opens the picker from a card, from an item and from the drawer, over it', () => {
    page()
    const picker = () => screen.queryByRole('dialog', { name: 'Link Session F' })
    fireEvent.click(within(card(F)).getByRole('button', { name: 'Pick a match' }))
    expect(picker()).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(picker()).toBeNull()
    fireEvent.click(within(item(F)).getByRole('button', { name: 'Pick' }))
    expect(picker()).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(card(F))
    fireEvent.click(within(drawer() as HTMLElement).getByRole('button', { name: 'Pick a match' }))
    expect(picker()).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(picker()).toBeNull()
    expect(drawer()).toBeInTheDocument()
  })
})

describe('an edit', () => {
  const buttons = () => [
    ...within(card(F)).getAllByRole('button').slice(1),
    ...within(item(F)).getAllByRole('button').slice(1),
  ]

  it('goes out once for two clicks, and every edit control is off until it is done', async () => {
    page()
    const [link] = buttons()
    act(() => {
      link?.click()
      link?.click()
    })
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onEdit).toHaveBeenCalledWith(LINK_F)
    expect(buttons().length).toBeGreaterThan(5)
    for (const b of buttons()) expect(b).toBeDisabled()
    expect(within(item(F)).queryByTestId('queue-grip')).toBeNull()
    await act(async () => finishEdit())
    for (const b of buttons()) expect(b).toBeEnabled()
  })

  it('leaves the controls off while the page says a save runs', () => {
    page({ saving: true })
    for (const b of buttons()) expect(b).toBeDisabled()
    fireEvent.click(card(F))
    expect(within(drawer() as HTMLElement).getByRole('button', { name: 'More' })).toBeDisabled()
  })

  it('flashes what it changed once the data shows it, and nothing before', async () => {
    const view = page()
    fireEvent.click(buttons()[0] as HTMLElement)
    await act(async () => finishEdit())
    expect(flashCard).not.toHaveBeenCalled()
    query.data = change(F, { state: 'linked', prev: ['2026:9100006'], link: 'hand' })
    view.again()
    expect(flashCard).toHaveBeenCalledTimes(1)
    expect(flashCard).toHaveBeenCalledWith(card(F), false)
    expect(item(F)).toBeNull()
  })

  it('flashes after a turn when the data came during it', async () => {
    const view = page()
    motion.hold = true
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    query.data = change('2026:9100001', { kept: true })
    view.again()
    expect(flashCard).not.toHaveBeenCalled()
    await finishMotion()
    expect(flashCard).toHaveBeenCalledWith(card('2026:9100001'), false)
  })
})

describe('dragging', () => {
  let under: Element | null = null
  beforeEach(() => {
    under = null
    document.elementFromPoint = () => under
  })
  const at = (x: number, y: number) => ({
    clientX: x,
    clientY: y,
    isPrimary: true,
    button: 0,
    pointerId: 1,
  })
  const press = (el: Element) => fireEvent.pointerDown(el, at(500, 300))
  const moveTo = async (el: Element | null, x = 300, y = 320) => {
    under = el
    await act(async () => {
      fireEvent.pointerMove(document, at(x, y))
      await Promise.resolve()
    })
  }
  const drop = async (x = 300, y = 320) => {
    await act(async () => {
      fireEvent.pointerUp(document, at(x, y))
      await Promise.resolve()
    })
    // The library keeps the click that follows a drag to itself, a little longer.
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)))
  }
  const drag = async (from: Element, to: Element | null) => {
    press(from)
    await moveTo(null, 480)
    await moveTo(to)
    await drop()
  }
  const ghost = () => screen.queryByTestId('link-drag')

  it('links a card to the card of the season before it lands on', async () => {
    page()
    card('2026:9100006').getBoundingClientRect = () =>
      ({ top: 90, left: 70, width: 20, height: 20 }) as DOMRect
    press(card(F))
    await moveTo(null, 480)
    expect(ghost()).toHaveTextContent('Session F2027, 5 nights. Drop on the 2026 session')
    expect(card('2026:9100001').className).toMatch(/outline-dashed/)
    expect(card('2027:9100001').className).not.toMatch(/outline-/)
    await moveTo(card('2026:9100006').firstElementChild)
    expect(ghost()).toHaveTextContent('Link to Session F (2026)')
    expect(card('2026:9100006').className).toMatch(/outline-solid/)
    await drop()
    expect(ghost()).toBeNull()
    expect(card('2026:9100001').className).not.toMatch(/outline-/)
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith(LINK_F))
    expect(askedAt()).toMatchObject({ top: 90, left: 70 })
    expect(drawer()).toBeNull()
  })

  it('rings the card of an item while it is dragged, and not one that is itself dragged', async () => {
    page()
    const ring = () => card(F).className.includes('34%')
    press(item(F))
    await moveTo(null, 480)
    expect(ring()).toBe(true)
    await drop()
    expect(ring()).toBe(false)
    press(card(F))
    await moveTo(null, 480)
    expect(ring()).toBe(false)
    await drop()
  })

  it('links an item of the panel, and a chip of the rail', async () => {
    page()
    await drag(item(F), card('2026:9100006'))
    expect(onEdit).toHaveBeenLastCalledWith(LINK_F)
    await act(async () => finishEdit())
    fireEvent.click(screen.getByRole('button', { name: 'Fold the list' }))
    await tick()
    await drag(item(F), card('2026:9100001'))
    expect(onEdit).toHaveBeenLastCalledWith({
      ...LINK_F,
      target: { year: 2026, cm_id: 9100001 },
    })
    expect(panel()).toBeUndefined()
  })

  it.each([
    ['empty space', F, () => null],
    ['itself', F, () => card(F)],
    ['a session of its own season', F, () => card('2027:9100001')],
    ['its current link', '2027:9100001', () => card('2026:9100001')],
    ['a slim row', F, () => screen.getByTitle('Session E skips 2026')],
  ])('sends nothing for a drop on %s', async (_, from, to) => {
    page()
    await drag(card(from), to())
    expect(onEdit).not.toHaveBeenCalled()
    expect(ghost()).toBeNull()
  })

  it('takes nothing on a marker, and a marker is not picked up', async () => {
    query.data = change('2026:9100006', { state: 'marker', marker: 'duplicate' })
    page()
    await drag(card(F), card('2026:9100006'))
    press(card('2027:9100008'))
    await moveTo(null, 400)
    expect(ghost()).toBeNull()
    await drop()
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('is a click under six pixels', async () => {
    page()
    press(card(F))
    await moveTo(null, 495, 300)
    expect(ghost()).toBeNull()
    await drop()
    fireEvent.click(card(F))
    expect(drawer()).toBeInTheDocument()
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('does not start on a button of the card, on another tab’s item, or during a save', async () => {
    const view = page()
    for (const from of [
      within(card(F)).getByRole('button', { name: 'More' }),
      item('2027:9100033'),
    ]) {
      press(from)
      await moveTo(null, 400)
      expect(ghost()).toBeNull()
      await drop()
    }
    expect(item('2027:9100033')).toHaveTextContent('In Quests. Open that tab to drag it.')
    view.again({ saving: true })
    press(card(F))
    await moveTo(null, 400)
    expect(ghost()).toBeNull()
    await drop()
  })

  it('keeps its grips while the page moves, but starts nothing then', async () => {
    page()
    motion.hold = true
    fireEvent.click(screen.getByRole('button', { name: 'Fold the list' }))
    await finishMotion()
    fireEvent.click(screen.getByRole('button', { name: 'Open the list' }))
    expect(within(item(F)).getByTestId('queue-grip')).toBeInTheDocument()
    press(item(F))
    await moveTo(card('2026:9100006'))
    expect(ghost()).toBeNull()
    expect(item(F).className).not.toMatch(/opacity-45/)
    await finishMotion()
    await drop()
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('stops at Escape, and the arrow keys stand aside meanwhile', async () => {
    page()
    press(card(F))
    await moveTo(card('2026:9100006'))
    expect(ghost()).toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft' })
    expect(right()).toContain('2027')
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' })
      await Promise.resolve()
    })
    expect(ghost()).toBeNull()
    await drop()
    expect(onEdit).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft' })
    await tick()
    expect(right()).toContain('2026')
  })

  it('sends nothing when the data changed under it and the drop makes no sense any more', async () => {
    const view = page()
    press(card(F))
    await moveTo(card('2026:9100006'))
    query.data = change(F, { state: 'linked', prev: ['2026:9100006'], link: 'hand' })
    view.again()
    await drop()
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('leaves no listener behind when the page goes in the middle of one', async () => {
    const added = vi.spyOn(window, 'addEventListener')
    const removed = vi.spyOn(window, 'removeEventListener')
    const view = page()
    press(card(F))
    await moveTo(card('2026:9100006'))
    view.unmount()
    const count = (spy: typeof added, type: string) =>
      spy.mock.calls.filter(([t]) => t === type).length
    for (const type of ['pointermove', 'scroll', 'pointerup'])
      expect(count(removed as typeof added, type)).toBeGreaterThanOrEqual(count(added, type))
    added.mockRestore()
    removed.mockRestore()
  })
})

describe('without onEdit', () => {
  it('has no panel, no menu, no buttons and no dragging, but still opens a history', async () => {
    render(
      <MemoryRouter initialEntries={['/x']}>
        <LineageExplorer initialSeason={2027} />
      </MemoryRouter>
    )
    expect(document.querySelector('[data-side]')).toBeNull()
    expect(screen.queryAllByRole('button', { name: 'More' })).toEqual([])
    document.elementFromPoint = () => card('2026:9100006')
    fireEvent.pointerDown(card(F), { clientX: 500, clientY: 300, isPrimary: true, button: 0 })
    await act(async () => void fireEvent.pointerMove(document, { clientX: 300, clientY: 300 }))
    expect(screen.queryByTestId('link-drag')).toBeNull()
    fireEvent.pointerUp(document)
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)))
    fireEvent.click(card(F))
    expect(drawer()).toBeInTheDocument()
    expect(within(drawer() as HTMLElement).queryByRole('button', { name: 'More' })).toBeNull()
  })
})
