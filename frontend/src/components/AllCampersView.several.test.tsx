/**
 * All Campers with several sessions picked at once (#3513, its Campers part): the rows and words of Analytics' picker,
 * each tick at once, and what is picked stands in the address. Only the fetchers are mocked.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { lineageMap } from '../test/lineageFixtures'
import { createWrapper } from '../test/testUtils'
import { seasonIndex, type SeasonIndexState } from '../utils/sessionForSeason'

const session = (year: number, cm_id: number, name: string, session_type = 'main', more = {}) => ({
  id: `pb-${String(year)}-${String(cm_id)}`,
  cm_id,
  name,
  session_type,
  year,
  parent_id: 0,
  start_date: `${String(year)}-07-01`,
  end_date: `${String(year)}-07-14`,
  retired_at: '',
  cancelled_at: '',
  ...more,
})
const SESSIONS = [
  session(2026, 1002, 'Session 2'),
  session(2026, 1003, 'Session 3'),
  session(2026, 1004, 'Session 4'),
  session(2026, 1005, 'All-Gender Session 2', 'ag', { parent_id: 1002 }),
  session(2026, 1006, 'Session 5', 'main', { cancelled_at: '2026-05-01 12:00:00.000Z' }),
  session(2026, 1007, 'Session 6', 'main', { retired_at: '2026-05-01 12:00:00.000Z' }),
  session(2026, 2001, 'Quest: Pacific Crest', 'quest'),
  session(2026, 3001, 'TLI: Rising 11th', 'tli'),
  session(2027, 1012, 'Session 2 New'),
  session(2027, 1003, 'Session 3'),
  // CampMinder gave Session 8's id to another session the next year
  session(2026, 1008, 'Session 8', 'embedded'),
  session(2027, 1008, 'Session 9', 'embedded'),
  session(2027, 1018, 'Session 8 New', 'embedded'),
]
const PEOPLE = [
  [1, 'Bianca', 'Quesada', 1002],
  [1, 'Bianca', 'Quesada', 1003],
  [2, 'Cedric', 'Lomax', 1003],
  [3, 'Marlowe', 'Vukovic', 1004],
  [4, 'Pilar', 'Birdsong', 1005],
  [5, 'Quiana', 'Voss', 2001],
  [6, 'Soledad', 'Upchurch', 3001],
  [7, 'Vikram', 'Igwe', 1012],
  [8, 'Walter', 'Ravenscroft', 1018],
] as const
const LOADED = seasonIndex(
  lineageMap([
    { year: 2026, cm_id: 1002, key: 'TWO' },
    { year: 2027, cm_id: 1012, key: 'TWO' },
    { year: 2026, cm_id: 1003 },
    { year: 2027, cm_id: 1003 },
    { year: 2026, cm_id: 1004 },
    { year: 2026, cm_id: 1006 },
    { year: 2026, cm_id: 1008, key: 'EIGHT', type: 'embedded' },
    { year: 2027, cm_id: 1008, key: 'NINE', type: 'embedded' },
    { year: 2027, cm_id: 1018, key: 'EIGHT', type: 'embedded' },
  ]),
  SESSIONS
)

interface State {
  year: number
  index: unknown
  csv: string
  reads: number
  retries: number
  sessionsFail: boolean
}
const state = vi.hoisted((): State => ({
  year: 2026,
  index: 'loading',
  csv: '',
  reads: 0,
  retries: 0,
  sessionsFail: false,
}))
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({
    index: state.index as SeasonIndexState,
    error: null,
    retry: () => {
      state.retries += 1
    },
  }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => state.year }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: ({ filter }: { filter: string }) => {
        state.reads += 1
        if (state.sessionsFail) return Promise.reject(new Error('offline'))
        return Promise.resolve(
          SESSIONS.filter(
            (s) =>
              filter.includes(`year = ${String(s.year)}`) &&
              !(s.cancelled_at && filter.includes('&& cancelled_at = ""'))
          )
        )
      },
    }),
  },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: (ids: string[]) => {
    state.reads += 1
    return Promise.resolve(
      PEOPLE.flatMap(([cm_id, first_name, last_name, sessionCmId]) =>
        SESSIONS.filter((s) => s.cm_id === sessionCmId && ids.includes(s.id)).map((s) => ({
          id: `${String(cm_id)}-${s.id}`,
          status: 'enrolled',
          session: s.id,
          expand: {
            person: { cm_id, first_name, last_name, is_camper: true, gender: 'F', grade: 5 },
            session: s,
          },
        }))
      )
    )
  },
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../hooks/useVirtualTable', () => ({
  useVirtualTable: ({ data }: { data: unknown[] }) => ({
    parentRef: { current: null },
    rowVirtualizer: {
      getTotalSize: () => data.length * 72,
      getVirtualItems: () => data.map((_, index) => ({ index, size: 72, start: index * 72 })),
    },
  }),
}))
vi.mock('../utils/csvExport', async (original) => ({
  ...(await original<object>()),
  downloadCsv: (csv: string) => {
    state.csv = csv
  },
}))

import AllCampersView from './AllCampersView'

// Read off the page itself: an open list hides the rest from a role query
const names = () =>
  [...document.querySelectorAll('a[href^="/camper/"]')].map((link) => link.textContent)
const button = () => screen.getByRole('button', { name: /^Session: / })
const headline = () => {
  const count = screen.getByTestId('camper-count')
  return `${count.textContent ?? ''} ${count.nextElementSibling?.textContent ?? ''}`
}
const address = () => decodeURIComponent(window.location.search)
const click = (row: string) =>
  fireEvent.click(
    within(screen.getByRole('listbox')).getByRole('option', {
      name: new RegExp(`^.?${row}( ?\\d)?$`),
    })
  )
/** What the row's box shows: ✓ ticked, – some of what it covers. */
const tickOf = (row: HTMLElement) => {
  const box = within(row).getByTestId<HTMLInputElement>('tick')
  return box.checked ? '✓' : box.indeterminate ? '–' : ''
}
const shows = (list: string[]) => waitFor(() => expect(names()).toEqual(list))

async function open(search = '') {
  window.history.replaceState({}, '', `/campers${search}`)
  const view = render(<AllCampersView />, { wrapper: createWrapper() })
  await waitFor(() => expect(names().length).toBeGreaterThan(0))
  return {
    flip: (year: number) => {
      state.year = year
      view.rerender(<AllCampersView />)
    },
  }
}

const EVERYONE = [
  'Bianca Quesada',
  'Cedric Lomax',
  'Marlowe Vukovic',
  'Pilar Birdsong',
  'Quiana Voss',
  'Soledad Upchurch',
]

beforeEach(() => {
  state.year = 2026
  state.index = LOADED
  state.csv = ''
  state.retries = 0
  state.sessionsFail = false
  window.history.replaceState({}, '', '/campers')
})

describe('AllCampersView, several sessions at once', () => {
  it("has Analytics' rows: every session ticked under its group, none of them cancelled or retired", async () => {
    await open()
    expect(button()).toHaveAccessibleName('Session: All Summer')
    fireEvent.click(button())
    expect(screen.getAllByRole('option').map((o) => `${tickOf(o)}${o.textContent}`)).toEqual([
      '✓All Summer',
      '✓At Camp4',
      '✓Session 2',
      '✓Session 3',
      '✓Session 4',
      '✓Session 8',
      '✓Quests1',
      '✓Quest: Pacific Crest',
      '✓Teens1',
      '✓TLI',
    ])
  })

  it('lists everyone in any picked session, each once, at every tick and with nothing read again', async () => {
    await open()
    const before = state.reads
    fireEvent.click(button())
    click('All Summer')
    await shows(EVERYONE)
    click('Session 2')
    // Its all-gender cabins go with it.
    await shows(['Bianca Quesada', 'Pilar Birdsong'])
    click('Session 3')
    await shows(['Bianca Quesada', 'Cedric Lomax', 'Pilar Birdsong'])
    expect(headline()).toBe('3 campers of 6')
    expect(button()).toHaveAccessibleName('Session: Session 2, Session 3')
    click('Quests')
    await shows(['Bianca Quesada', 'Cedric Lomax', 'Pilar Birdsong', 'Quiana Voss'])
    expect(headline()).toBe('4 campers and questers of 6')
    expect(button()).toHaveAccessibleName('Session: Session 2, Session 3 +1')
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(state.reads).toBe(before)
  })

  it('downloads the campers listed, one in two picked sessions on one line', async () => {
    await open('?session=1002,1003')
    fireEvent.click(screen.getByRole('button', { name: /csv/i }))
    const rows = state.csv.trim().split('\n').slice(1)
    expect(rows.map((line) => line.split(',').slice(1, 3).join(' '))).toEqual([
      'Bianca Quesada',
      'Cedric Lomax',
      'Pilar Birdsong',
    ])
  })

  it('keeps what is picked in the address, with the season beside it', async () => {
    await open('?year=2026')
    fireEvent.click(button())
    click('All Summer')
    click('Session 4')
    await waitFor(() => expect(address()).toBe('?year=2026&session=1004'))
    click('Session 2')
    await waitFor(() => expect(address()).toBe('?year=2026&session=1002,1004'))
    fireEvent.click(screen.getByTitle('Clear filters'))
    await waitFor(() => expect(address()).toBe('?year=2026'))
    await shows(EVERYONE)
  })

  it.each([
    ['one session', '?session=1003', 'Session 3', ['Bianca Quesada', 'Cedric Lomax']],
    [
      'several',
      '?session=1003,1004',
      'Session 3, Session 4',
      ['Bianca Quesada', 'Cedric Lomax', 'Marlowe Vukovic'],
    ],
    [
      'a group and a session',
      '?session=quests,1004',
      'Session 4, Quests',
      ['Marlowe Vukovic', 'Quiana Voss'],
    ],
    ['a teen session, as its program', '?session=3001', 'TLI', ['Soledad Upchurch']],
    ['a cancelled session, which stands nowhere', '?session=1006', 'All Summer', EVERYONE],
    ['a session nobody knows', '?session=99', 'All Summer', EVERYONE],
    ["another season's id", '?session=1012', 'Session 2', ['Bianca Quesada', 'Pilar Birdsong']],
  ])('opens a link with %s', async (_, search, face, list) => {
    await open(search)
    await waitFor(() => expect(button()).toHaveAccessibleName(`Session: ${face}`))
    await shows(list)
  })

  it('follows each picked session to another season and back, one that did not run left out', async () => {
    const { flip } = await open('?session=1002,1004')
    await shows(['Bianca Quesada', 'Marlowe Vukovic', 'Pilar Birdsong'])
    flip(2027)
    await shows(['Vikram Igwe'])
    expect(button()).toHaveAccessibleName('Session: Session 2 New')
    // The address says what the page shows, so a shared link opens the same
    await waitFor(() => expect(address()).toBe('?session=1012'))
    flip(2026)
    await shows(['Bianca Quesada', 'Marlowe Vukovic', 'Pilar Birdsong'])
    expect(button()).toHaveAccessibleName('Session: Session 2, Session 4')
    await waitFor(() => expect(address()).toBe('?session=1002,1004'))
  })

  it('shows all summer on a plain link to the page, also after a season that had none of the picks', async () => {
    const { flip } = await open('?session=1004')
    await shows(['Marlowe Vukovic'])
    flip(2027)
    await waitFor(() => expect(address()).toBe(''))
    expect(button()).toHaveAccessibleName('Session: All Summer')
    flip(2026)
    await shows(['Marlowe Vukovic'])
    await waitFor(() => expect(address()).toBe('?session=1004'))
    // The Campers tab: the page's own address, with no pick in it
    act(() => {
      window.history.pushState({}, '', '/campers')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await shows(EVERYONE)
    expect(button()).toHaveAccessibleName('Session: All Summer')
    expect(address()).toBe('')
  })

  it('takes no tick while the picks are not worked out yet, so none of them is lost', async () => {
    state.index = 'loading'
    window.history.replaceState({}, '', '/campers?session=1003,1012')
    const view = render(<AllCampersView />, { wrapper: createWrapper() })
    expect(button()).toBeDisabled()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(button()).toBeDisabled()
    state.index = LOADED
    view.rerender(<AllCampersView />)
    await shows(['Bianca Quesada', 'Cedric Lomax', 'Pilar Birdsong'])
    expect(button()).toBeEnabled()
  })

  it("says so when a picked session can't be looked up, with a retry", async () => {
    state.index = 'failed'
    await open('?session=1003,1012')
    await shows(['Bianca Quesada', 'Cedric Lomax'])
    expect(screen.getByText(/a picked session may be missing from this list/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }))
    expect(state.retries).toBe(1)
  })

  it('says nothing of a failed look-up that no pick needs', async () => {
    state.index = 'failed'
    await open('?session=1003')
    await shows(['Bianca Quesada', 'Cedric Lomax'])
    expect(screen.queryByText(/may be missing/)).toBeNull()
  })

  it('follows a session of a link whose id is another session the next year', async () => {
    window.history.replaceState({}, '', '/campers?session=1008')
    const view = render(<AllCampersView />, { wrapper: createWrapper() })
    await waitFor(() => expect(button()).toHaveAccessibleName('Session: Session 8'))
    await screen.findByText('No campers found')
    state.year = 2027
    view.rerender(<AllCampersView />)
    await shows(['Walter Ravenscroft'])
    expect(button()).toHaveAccessibleName('Session: Session 8 New')
    await waitFor(() => expect(address()).toBe('?session=1018'))
    // Picking that other session by hand is a new pick, not the one the link had
    fireEvent.click(button())
    click('Session 8 New')
    click('Session 9')
    await waitFor(() => expect(button()).toHaveAccessibleName('Session: Session 9'))
    await waitFor(() => expect(address()).toBe('?session=1008'))
  })

  it('keeps the link while the season is not known yet', async () => {
    state.year = 0
    window.history.replaceState({}, '', '/campers?session=1004')
    const view = render(<AllCampersView />, { wrapper: createWrapper() })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(address()).toBe('?session=1004')
    state.year = 2026
    view.rerender(<AllCampersView />)
    await shows(['Marlowe Vukovic'])
  })

  it.each(['the sessions', "the other seasons' sessions"])(
    'keeps the link when %s cannot be read',
    async (what) => {
      state.sessionsFail = what === 'the sessions'
      state.index = 'failed'
      const search = state.sessionsFail ? '?session=1004' : '?session=1012'
      window.history.replaceState({}, '', `/campers${search}`)
      render(<AllCampersView />, { wrapper: createWrapper() })
      await waitFor(() => expect(screen.queryByText('Loading campers...')).toBeNull())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(address()).toBe(search)
    }
  )

  it('keeps the row of a retired session in the open list once it is unticked', async () => {
    await open('?session=1007,1003')
    fireEvent.click(button())
    click('Session 6')
    await waitFor(() => expect(address()).toBe('?session=1003'))
    expect(screen.getByRole('option', { name: /^.?Session 6$/ })).toBeInTheDocument()
  })
})
