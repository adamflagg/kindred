import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { acquireOverlayToken, releaseOverlayToken } from '../../kit/modalStack'
import { session } from '../../test/explorerSession'
import { bookModel } from './bookModel'

const { motion } = vi.hoisted(() => ({
  motion: {
    finish: null as null | (() => void),
    turns: [] as Array<{ from: number; to: number }>,
    opens: false,
  },
}))
/** Each turn applies its change at once and stays running until `finishMotion()`. */
vi.mock('./slideTurn', () => ({
  slideTurn: (_root: unknown, change: () => void, by: { from: number; to: number }) => {
    motion.turns.push({ from: by.from, to: by.to })
    change()
    return new Promise<void>((resolve) => (motion.finish = resolve))
  },
  openBook: () => (motion.opens ? new Promise<void>((resolve) => (motion.finish = resolve)) : null),
  fadeUp: (_root: unknown, change: () => void) => {
    change()
    return new Promise<void>((resolve) => (motion.finish = resolve))
  },
}))

const query = {
  data: undefined as SessionLineageExplorerResponse | undefined,
  error: null as Error | null,
  isPending: false,
  isFetching: false,
  refetch: vi.fn(),
}
vi.mock('../../hooks/lineage/useLineageExplorer', () => ({ useLineageExplorer: () => query }))

import { LineageExplorer } from './LineageExplorer'
import { PAYLOAD } from './testPayload'
import { storeSessionNames } from '../../test/sessionNames'

storeSessionNames()

let search = ''
function Where() {
  search = useLocation().search
  return null
}

function page(url = '/x', initialSeason = 2027, props = {}) {
  const ui = (season: number) => (
    <MemoryRouter initialEntries={[url]}>
      <LineageExplorer initialSeason={season} {...props} />
      <Where />
    </MemoryRouter>
  )
  const view = render(ui(initialSeason))
  return { ...view, season: (next: number) => view.rerender(ui(next)) }
}

const finishMotion = async () => {
  await act(async () => {
    motion.finish?.()
    motion.finish = null
    await Promise.resolve()
  })
}
const years = () => [
  screen.getByTestId('lineage-head-older').textContent,
  screen.getByTestId('lineage-head-newer').textContent,
]
const shows = (left: number) => {
  const [older, newer] = years()
  expect(older).toContain(String(left))
  expect(newer).toContain(String(left + 1))
}
const strip = () => within(screen.getByRole('group', { name: 'Seasons' }))
const year = (y: number) => strip().getByRole('button', { name: new RegExp(`^${y}`) })
const tab = (label: string) =>
  within(screen.getByRole('group', { name: 'Program' })).getByRole('button', {
    name: new RegExp(`^${label}`),
  })
const lines = () => screen.queryAllByTestId('lineage-line')
const newer = () => within(screen.getByTestId('lineage-newer'))
const older = () => within(screen.getByTestId('lineage-older'))

beforeEach(() => {
  Object.assign(query, { data: PAYLOAD, error: null, isPending: false, isFetching: false })
  motion.finish = null
  motion.turns = []
  search = ''
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('LineageExplorer: where it opens', () => {
  it("puts the app's season on the right page", () => {
    page('/x', 2026)
    shows(2025)
  })

  it('follows the app when its season is changed with the page open, once a running turn ends', async () => {
    const view = page('/x?book=2024', 2027)
    shows(2023)
    fireEvent.click(year(2022))
    shows(2022)
    view.season(2026)
    await act(async () => Promise.resolve())
    shows(2022)
    await finishMotion()
    await waitFor(() => shows(2025))
    expect(search).toContain('book=2026')
  })

  it('stays where it is for a season it does not show', async () => {
    const view = page('/x', 2026)
    view.season(2019)
    await act(async () => Promise.resolve())
    shows(2025)
  })
})

describe('LineageExplorer: turning', () => {
  it('turns the same way from the strip, the chevrons and the arrow keys, and writes the URL', async () => {
    page('/x', 2026)
    fireEvent.click(year(2025))
    shows(2024)
    expect(search).toBe('?book=2025&type=summer')
    await finishMotion()
    fireEvent.click(screen.getByRole('button', { name: 'Newer season' }))
    shows(2025)
    await finishMotion()
    fireEvent.click(screen.getByRole('button', { name: 'Older season' }))
    shows(2024)
    await finishMotion()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    shows(2025)
    await finishMotion()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    shows(2024)
    expect(motion.turns.at(-1)).toEqual({ from: 2025, to: 2024 })
  })

  it('leaves the arrow keys alone while someone types, and with a dialog open', () => {
    page('/x', 2026)
    const field = document.createElement('input')
    document.body.append(field)
    fireEvent.keyDown(field, { key: 'ArrowLeft' })
    shows(2025)
    field.remove()
    const dialog = acquireOverlayToken()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    shows(2025)
    releaseOverlayToken(dialog)
  })

  it('changes nothing at an edge but says why for four seconds', () => {
    vi.useFakeTimers()
    page('/x', 2027)
    fireEvent.click(year(2027))
    shows(2026)
    const words = '2027 is the newest season: it stays on the right.'
    expect(screen.getByText(words)).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(3900)
    })
    expect(screen.getByText(words)).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.queryByText(words)).toBeNull()
    expect(motion.turns).toEqual([])
  })

  it('says the same for an arrow key at the edge, counts four seconds from the last one, and a turn clears it', () => {
    vi.useFakeTimers()
    page('/x?book=2023', 2027)
    const words = '2022 is the first season shown: it stays on the left.'
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByText(words)).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.queryByText(words)).toBeNull()
  })

  it('switches off the chevron that has nowhere to go', () => {
    page('/x', 2027)
    expect(screen.getByRole('button', { name: 'Newer season' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Older season' })).toBeEnabled()
  })

  it('ignores a second turn, or a tab, while one is running', async () => {
    page('/x', 2027)
    fireEvent.click(year(2024))
    shows(2024)
    fireEvent.click(year(2022))
    fireEvent.click(tab('Quests'))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    shows(2024)
    expect(motion.turns).toHaveLength(1)
    await finishMotion()
    fireEvent.click(year(2022))
    shows(2022)
  })
})

describe('LineageExplorer: tabs', () => {
  it('counts the right page, flags what is due, and writes ?type=', async () => {
    page('/x', 2027)
    expect(tab('At Camp')).toHaveTextContent('At Camp 92')
    expect(screen.getByTitle('1 to link, 1 to check')).toHaveTextContent('2')
    expect(tab('Quests')).toHaveTextContent('Quests 1')
    fireEvent.click(tab('Quests'))
    expect(newer().getByText('Quest North')).toBeInTheDocument()
    expect(older().getByTitle('From Teen Programs: Trip South (2026)')).toBeInTheDocument()
    expect(search).toBe('?book=2027&type=quest')
    expect(motion.turns).toEqual([])
    await finishMotion()
  })

  it('says a season with no sessions of the tab is empty', () => {
    page('/x?type=quest&book=2025', 2027)
    expect(older().getByText('No Quests sessions in 2024.')).toBeInTheDocument()
    const note = newer().getByText('No Quests sessions in 2025.')
    expect(note.closest('[data-kit-state="empty"]')).not.toHaveClass('border') // the book's card is the box
  })
})

describe('LineageExplorer: the book', () => {
  it('heads each page with its season, what it is, how many it holds and what is due', () => {
    page('/x', 2027)
    const [left, right] = years()
    expect(left).toBe('2026Season before6 sessions')
    expect(right).toBe('2027This season9 sessions, 1 to link, 1 to check')
    expect(screen.getByText('At Camp, 2026')).toBeInTheDocument()
    expect(screen.getByText('At Camp, 2027')).toBeInTheDocument()
  })

  it('calls an older pair "Viewing"', () => {
    page('/x', 2026)
    expect(years()[1]).toContain('Viewing')
  })

  it('draws cards, a frame whose parts sit together, a ghost, and what a session rides with', () => {
    page('/x', 2027)
    const frame = newer().getByText('2 parts').closest('section') as HTMLElement
    expect(
      within(frame)
        .getAllByRole('article')
        .map((a) => a.dataset['key'])
    ).toEqual(['2027:9100014', '2027:9100024'])
    expect(older().getByTitle('Session E skips 2026')).toBeInTheDocument()
    expect(newer().getByText('with AG 2 (7-8), adult registration')).toBeInTheDocument()
    expect(newer().getByText('placeholder, not a link')).toBeInTheDocument()
  })

  it('draws no by-hand tag and claims no check, on any card or line', () => {
    page('/x', 2027)
    for (const side of ['lineage-older', 'lineage-newer'])
      expect(screen.getByTestId(side).textContent).not.toMatch(/by hand|kept|checked/i)
    expect(screen.queryByTitle(/checked/i)).toBeNull()
  })

  it('counts what is not tracked for the season on the right page', async () => {
    page('/x', 2027)
    expect(screen.getByText(/^Not tracked here in 2027: 1 other/)).toBeInTheDocument()
    fireEvent.click(year(2026))
    await finishMotion()
    expect(screen.getByText(/^Not tracked here in 2026: nothing\./)).toBeInTheDocument()
  })

  it('has a legend that names each line and the keys', () => {
    page('/x', 2027)
    const legend = screen.getByTestId('lineage-legend')
    for (const words of ['continues by rule', 'skipped a season', 'likely match, not linked yet'])
      expect(within(legend).getByText(words)).toBeInTheDocument()
    expect(within(legend).getByText('←')).toBeInTheDocument()
  })
})

describe('LineageExplorer: the lines', () => {
  it('draws one per link, with its kind', () => {
    page('/x', 2027)
    const { links } = bookModel(PAYLOAD.sessions, 'summer', 2026, PAYLOAD.tabs)
    expect(links.length).toBeGreaterThan(6)
    expect(lines().map((l) => [l.dataset['from'], l.dataset['to'], l.dataset['kind']])).toEqual(
      links.map((l) => [l.from, l.to, l.kind])
    )
  })

  it('draws a kept link like a hand link, with a pencil that claims only that it is saved', () => {
    page('/x', 2027)
    const kept = lines().find((l) => l.dataset['from'] === '2027:9100003')
    expect(kept?.dataset['kind']).toBe('hand')
    // Session B, both parts of Session D, and Session E.
    expect(screen.getAllByTitle('Set by hand')).toHaveLength(4)
    expect(screen.getByTitle('The link is saved')).toHaveTextContent('renamed')
  })

  it('tags a rename in neutral grey, and amber when nobody has looked at it', () => {
    page('/x', 2027)
    const tags = within(screen.getByTestId('lineage-lines')).getAllByText('renamed')
    const looks = tags.map((t) => t.className)
    expect(looks).toHaveLength(2)
    expect(looks[0]).not.toMatch(/sky|blue|amber/)
    expect(looks[1]).toMatch(/amber/)
  })

  it('wait until the page has opened, and so does a turn', async () => {
    motion.opens = true
    page()
    expect(screen.queryByTestId('lineage-lines')).toBeNull()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    shows(2026)
    motion.opens = false
    await finishMotion()
    expect(screen.getByTestId('lineage-lines')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    shows(2025)
  })

  it('stay up when a refetch changes a session, so nothing is drawn in again', () => {
    const view = page()
    const layer = screen.getByTestId('lineage-lines')
    query.data = { ...PAYLOAD, sessions: PAYLOAD.sessions.map((s) => ({ ...s })) }
    view.season(2027)
    expect(screen.getByTestId('lineage-lines')).toBe(layer)
  })

  it('are gone during a turn and back after it', async () => {
    page('/x', 2027)
    fireEvent.click(year(2026))
    expect(lines()).toEqual([])
    await finishMotion()
    expect(lines().length).toBeGreaterThan(0)
  })

  it('light the whole lineage under the pointer and dim the rest', () => {
    page('/x', 2027)
    const card = newer().getByTitle('Session F').closest('article') as HTMLElement
    fireEvent.pointerOver(card)
    const state = (from: string) =>
      lines().find((l) => l.dataset['from'] === from)?.dataset['state']
    expect(state('2027:9100016')).toBe('lit')
    expect(state('2027:9100001')).toBe('dim')
    fireEvent.pointerOver(newer().getByTitle('Session H').closest('article') as HTMLElement)
    // A session with no line of its own dims nothing.
    expect(state('2027:9100001')).toBe('rest')
    fireEvent.pointerLeave(screen.getByTestId('lineage-body'))
    expect(state('2027:9100016')).toBe('rest')
  })
})

describe('LineageExplorer: its states', () => {
  it('loads, keeping its head', () => {
    Object.assign(query, { data: undefined, isPending: true })
    page()
    expect(screen.getByText('Loading session lineage data...')).toBeInTheDocument()
    expect(screen.getByText('Session lineage')).toBeInTheDocument()
  })

  it("waits for the app's season before it opens anywhere", () => {
    const view = page('/x', 0)
    expect(screen.getByText('Loading session lineage data...')).toBeInTheDocument()
    view.season(2026)
    shows(2025)
  })

  it("says why it failed even while the app's season is not known", () => {
    Object.assign(query, { data: undefined, error: new Error('no luck') })
    page('/x', 0)
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('says why it failed, and tries again', () => {
    Object.assign(query, { data: undefined, error: new Error('no luck') })
    page()
    expect(screen.getByText(/no luck/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(query.refetch).toHaveBeenCalledTimes(1)
  })

  it('says when there are no sessions at all', () => {
    query.data = { ...PAYLOAD, sessions: [], tabs: [] }
    page()
    expect(screen.getByText('No sessions yet.')).toBeInTheDocument()
  })

  it('keeps the page while it refetches, and when that refetch fails', () => {
    Object.assign(query, { isFetching: true, error: new Error('blip') })
    page('/x', 2027)
    shows(2026)
    expect(screen.queryByText(/blip/)).toBeNull()
  })

  it('is read only without onEdit: the only buttons turn a page or open a history', () => {
    page('/x', 2027)
    const inBook = within(screen.getByTestId('lineage-book')).getAllByRole('button')
    const names = new Set(PAYLOAD.sessions.map((s) => s.name))
    const others = inBook.filter((b) => !names.has(b.textContent) && !b.hasAttribute('data-key'))
    expect(others.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Older season',
      'Newer season',
    ])
    for (const words of [/^Link/, /match/, /New this year/, /Keep the link/, /More/])
      expect(screen.queryByRole('button', { name: words })).toBeNull()
  })

  it('draws one path for two sessions with the same name, and no key twice', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const twin = session(2027, 9100041, { prev: ['2026:9100001'], order: 9 })
    query.data = { ...PAYLOAD, sessions: [...PAYLOAD.sessions, twin] }
    page('/x', 2027)
    expect(lines().filter((l) => l.dataset['to'] === '2026:9100001')).toHaveLength(2)
    expect(errors).not.toHaveBeenCalled()
  })
})
