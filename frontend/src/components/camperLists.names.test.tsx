/**
 * All Campers and a session's Campers tab find and print a camper by the same rules (release check, 2026-12-23):
 * a full name finds a camper who has a nickname, a name keeps its own capitals, and a nickname that only repeats the
 * first name is left out. Fictional names only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { everyReadIn } from '../test/everyReadIn'
import type { Camper } from '../types/app-types'

const SESSION = {
  id: 'pb-1',
  year: 2026,
  cm_id: 1001,
  name: 'Session 2',
  session_type: 'main',
  parent_id: 0,
  start_date: '2026-07-01',
  end_date: '2026-07-14',
  retired_at: '',
}
const state = vi.hoisted(() => ({ campers: [] as unknown[] }))

// jsdom has no layout, so the real virtualiser renders no rows: draw every row instead.
vi.mock('../hooks/useVirtualTable', () => ({
  useVirtualTable: ({ data }: { data: unknown[] }) => ({
    parentRef: { current: null },
    rowVirtualizer: {
      getTotalSize: () => data.length * 59,
      getVirtualItems: () =>
        data.map((_, index) => ({ index, key: index, size: 59, start: index * 59 })),
    },
    isPageScrolling: false,
  }),
}))
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve([SESSION]) }) },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../utils/transforms', () => ({
  buildCampersFromData: () => state.campers,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))

import AllCampersView from './AllCampersView'
import CampersView from './CampersView'

let nextId = 0
function camper(first: string, last: string, preferred = ''): Camper {
  nextId += 1
  return {
    id: `${String(nextId)}:1001`,
    name: `${first} ${last}`,
    first_name: first,
    last_name: last,
    preferred_name: preferred,
    age: 12.05,
    grade: 7,
    gender: 'M',
    person_cm_id: nextId,
    session_cm_id: 1001,
    created: '',
    updated: '',
  }
}

/** The names as a reader sees them, one string a row. */
const rows = () =>
  screen
    .queryAllByRole('link')
    .filter((link) => link.getAttribute('href')?.startsWith('/camper/'))
    .map((link) => link.parentElement?.textContent.trim())

const LISTS = [
  // All Campers prints a nickname after the whole name, the Campers tab between the names.
  ['All Campers', 'Bruno Rook "Rook"', () => <AllCampersView />],
  [
    'the Campers tab',
    'Bruno "Rook" Rook',
    (campers: Camper[]) => <CampersView sessionId="1" campers={campers} bunks={[]} />,
  ],
] as const

/** First name, last name, nickname. */
const SEARCHED = [
  ['Theodore', 'Winterbourne', '"Teddy"'],
  ['Anna  Lise', "O'McGyamfi-Rook", 'AL'],
  ['Anaïs', 'de la Fontanilla', ''],
] as const

describe.each(LISTS)('%s', (_name, brunoCalledRook, list) => {
  const open = async (...campers: Camper[]) => {
    state.campers = campers
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>{list(campers)}</MemoryRouter>
      </QueryClientProvider>
    )
    // Both lists hold their rows back for 100 ms. This timer starts after theirs, so it also ends after it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    await everyReadIn(client)
    expect(rows()).toHaveLength(campers.length)
  }
  const type = (value: string) =>
    fireEvent.change(screen.getByPlaceholderText('Search campers...'), { target: { value } })

  beforeEach(() => {
    nextId = 0
  })

  it('finds a camper with a nickname by the full name, and by the nickname', async () => {
    await open(camper('Theodore', 'Winterbourne', 'Teddy'), camper('Theodore', 'Rook'))
    for (const typed of [
      'theodore winterbourne',
      'Teddy',
      'teddy winterbourne',
      'Winterbourne Theodore',
    ]) {
      type(typed)
      expect(rows(), typed).toHaveLength(1)
      expect(rows()[0], typed).toContain('Winterbourne')
    }
  })

  // A person a test, as each piece redraws the page: all three people in one test came near its 5 seconds on a busy
  // machine. All three are still on the list each time.
  it.each(SEARCHED)(
    'still finds everything the old search found: %s %s',
    async (first, last, nick) => {
      await open(...SEARCHED.map(([f, l, n]) => camper(f, l, n)))
      // The old rule: what was typed is one piece of the printed name, the first name, the last name or the nickname.
      const bare = nick.replace(/^["']|["']$/g, '')
      // A set, as the two printed names begin alike: no piece is typed twice.
      const pieces = new Set<string>()
      for (const text of [`${first} ${last}`, `${first} "${bare}" ${last}`, nick]) {
        for (let from = 0; from < text.length; from += 3) pieces.add(text.slice(from, from + 9))
      }
      for (const typed of pieces) {
        type(typed)
        expect(rows().join('|'), typed).toContain(last)
      }
    }
  )

  it('prints a name with its own capitals', async () => {
    await open(camper('LeAnn', 'McGyamfi', 'DJ'), camper('Greta', 'de la Rook'))
    expect(rows().join('|')).toContain('McGyamfi')
    expect(rows().join('|')).toContain('LeAnn')
    expect(rows().join('|')).toContain('"DJ"')
    expect(rows()).toContain('Greta de la Rook')
  })

  it('leaves out a nickname that only repeats the first name', async () => {
    await open(camper('Bruno', 'Rook', 'bruno'))
    expect(rows()).toEqual(['Bruno Rook'])
  })

  it('shows a nickname that is the last name, so staff know to use it', async () => {
    await open(camper('Bruno', 'Rook', 'Rook'))
    expect(
      rows()[0]
        ?.replace(/\s*"Rook"\s*/, ' "Rook" ')
        .trim()
    ).toBe(brunoCalledRook)
  })

  it('puts one pair of quote marks round a nickname that is stored with its own', async () => {
    await open(camper('Kenji', 'Ugarte', '"q"'))
    expect(rows()[0]).toContain('"q"')
    expect(rows()[0]).not.toContain('""')
  })

  it('has the whole name on hover, should the row ever cut it', async () => {
    await open(camper('Theodore', 'Winterbourne', 'Teddy'))
    const row = screen.getByRole('link', { name: /Winterbourne/ }).parentElement
    const titles = [...(row?.querySelectorAll('[title]') ?? [])].map((el) => [
      el.getAttribute('title'),
      el.textContent,
    ])
    expect(titles.map(([title]) => title).join(' ')).toContain('Winterbourne')
    for (const [title, text] of titles) expect(text).toContain(title)
    expect(titles.map(([title]) => title).join(' ')).toContain('Teddy')
  })

  it('has the whole cabin name on hover, should its column ever cut it', async () => {
    const bunk = { id: 'b1', name: 'Overnight Trip to the Far Lake' }
    await open({
      ...camper('Bruno', 'Rook'),
      assigned_bunk: 'b1',
      expand: { assigned_bunk: bunk },
    } as unknown as Camper)
    expect(screen.getByText(bunk.name)).toHaveAttribute('title', expect.stringContaining(bunk.name))
    expect(screen.getByText(bunk.name)).toHaveClass('truncate')
  })
})
