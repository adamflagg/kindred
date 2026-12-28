/** Unresolved cabin names are a work queue, never a silent drop (spec §3.8). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../../hooks/useCurrentYear'

const mapUnresolvedAlias = vi.fn()
const ignoreIngestIssue = vi.fn()
const listUnresolvedAliasIssues = vi.fn()
const listLodgingUnits = vi.fn()
const listLodgingAliases = vi.fn()
const extendAliasForIssue = vi.fn()

function unitFixture(over: Record<string, unknown>) {
  return {
    area: 'a1',
    parent_unit: '',
    map_x: 0,
    map_y: 0,
    sleeps: 4,
    beds: null,
    bathroom: 'none',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    has_tub: false,
    has_crib: false,
    has_changing_table: false,
    has_shared_fridge: false,
    inventory_class: 'family_pool',
    is_confirmed: true,
    is_active: true,
    is_container: false,
    notes: '',
    ...over,
  }
}

const UNITS = [
  unitFixture({ id: 'u1', name: 'North 1', code: 'north-1' }),
  // A building. An alias member is an atomic room; a container is not
  // bookable, so mapping a cabin string onto one describes a placement that
  // cannot exist.
  unitFixture({ id: 'u2', name: 'North Lodge', code: 'north-lodge', is_container: true }),
  // Retired. Mapping a live cabin string onto it walks it back into the
  // registry through the alias, undoing the deactivation.
  unitFixture({ id: 'u3', name: 'Old Hall', code: 'old-hall', is_active: false }),
]

vi.mock('../../../services/lodgingCrud', () => ({
  listUnresolvedAliasIssues: (...args: unknown[]) => listUnresolvedAliasIssues(...args),
  listLodgingUnits: (...args: unknown[]) => listLodgingUnits(...args),
  listLodgingAliases: (...args: unknown[]) => listLodgingAliases(...args),
  mapUnresolvedAlias: (...args: unknown[]) => mapUnresolvedAlias(...args),
  extendAliasForIssue: (...args: unknown[]) => extendAliasForIssue(...args),
  ignoreIngestIssue: (...args: unknown[]) => ignoreIngestIssue(...args),
}))

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

import { queryKeys } from '../../../utils/queryKeys'
import { UnresolvedAliasQueue } from './UnresolvedAliasQueue'

const QUEUE_ROW = {
  id: 'q1',
  kind: 'unresolved_alias' as const,
  raw_value: 'North Lodge - 1and2',
  source_field: 'Family Camp Cabin',
  year: 2026,
  household_cm_id: 0,
  person_cm_id: 0,
  suggested_session: '',
  candidate_session_cm_ids: [],
  occurrences: 4,
  resolved_alias: '',
  first_seen: '2026-07-31 03:31:18.711Z',
  last_seen: '2026-07-31 10:04:24.058Z',
  is_resolved: false,
  resolution_note: '',
}

// One client per TEST, built outside the render path. Constructing it inside
// the wrapper body rebuilds it on every render of the wrapper, discarding the
// cache and starting a fresh loading pass underneath assertions that already
// resolved. (A `useState` initialiser would also fix that, but the hooks lint
// rule rejects a hook in a helper this rule cannot see as a component.)
let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

const YEAR_CONTEXT: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026],
  isTransitioning: false,
  isYearReady: true,
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <CurrentYearContext.Provider value={YEAR_CONTEXT}>{children}</CurrentYearContext.Provider>
    </QueryClientProvider>
  )
}

// `CurrentYearContext` returns the literal 0 until the backend supplies the
// configured year (`useCurrentYear.ts`). Both queries here must not fire
// against `year = 0` in that window — PocketBase answers with a successful
// `200 []`, not an error, so an ungated query renders a false empty queue.
const ZERO_YEAR_CONTEXT: CurrentYearContextType = {
  ...YEAR_CONTEXT,
  currentYear: 0,
  isYearReady: false,
}

function zeroYearWrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <CurrentYearContext.Provider value={ZERO_YEAR_CONTEXT}>
        {children}
      </CurrentYearContext.Provider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  mapUnresolvedAlias.mockReset()
  ignoreIngestIssue.mockReset().mockResolvedValue({})
  listUnresolvedAliasIssues.mockReset().mockResolvedValue([QUEUE_ROW])
  listLodgingUnits.mockReset().mockResolvedValue(UNITS)
  listLodgingAliases.mockReset().mockResolvedValue([])
  extendAliasForIssue.mockReset().mockResolvedValue(undefined)
})

const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('searchbox', { name: 'Search units' }))
}

describe('UnresolvedAliasQueue', () => {
  it('asks for the season picked in the header', async () => {
    render(<UnresolvedAliasQueue />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - 1and2')).toBeInTheDocument()
    })
    expect(listUnresolvedAliasIssues).toHaveBeenCalledWith(2026)
    expect(listLodgingUnits).toHaveBeenCalledWith(2026)
  })

  it('does not fetch until the year resolves', () => {
    render(<UnresolvedAliasQueue />, { wrapper: zeroYearWrapper })
    expect(listUnresolvedAliasIssues).not.toHaveBeenCalled()
    expect(listLodgingUnits).not.toHaveBeenCalled()
  })

  // See LodgingUnitsPanel's twin: the `enabled` gate stops the request but not
  // the render. A disabled query is `isLoading === false` with `data ===
  // undefined`, so QueryGuard shows the empty state and a cold load claims a
  // clean queue -- the most misleading thing this panel can say, because
  // "nothing to resolve" is exactly what staff are checking for.
  it('says it is still loading, not that the queue is clean, before the year resolves', () => {
    render(<UnresolvedAliasQueue />, { wrapper: zeroYearWrapper })
    expect(screen.queryByText(/No unresolved cabin names/i)).not.toBeInTheDocument()
    expect(screen.getByText(/Loading unresolved cabin names/i)).toBeInTheDocument()
  })

  it('shows the verbatim string, its source field and how often it was seen', async () => {
    render(<UnresolvedAliasQueue />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - 1and2')).toBeInTheDocument()
    })
    expect(screen.getByText('Family Camp Cabin')).toBeInTheDocument()
    // `year` is the camp year. first_seen/last_seen are ingest-RUN timestamps,
    // not a year window, so they must never be rendered as one.
    expect(screen.getByText('Seen 4× · 2026')).toBeInTheDocument()
  })

  it('maps the string to the chosen unit in one click', async () => {
    mapUnresolvedAlias.mockResolvedValue({ id: 'alias_1' })
    const user = userEvent.setup()

    render(<UnresolvedAliasQueue />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - 1and2')).toBeInTheDocument()
    })

    await openPicker(user)
    await user.click(screen.getByRole('checkbox', { name: 'North 1' }))
    await user.click(screen.getByRole('button', { name: 'Map to selected units' }))

    await waitFor(() => {
      expect(mapUnresolvedAlias).toHaveBeenCalledTimes(1)
    })
    const [queueId, aliasString, unitIds, options] = mapUnresolvedAlias.mock.calls[0] as [
      string,
      string,
      string[],
      { validFromYear?: number; sourceField?: string },
    ]
    expect(queueId).toBe('q1')
    expect(aliasString).toBe('North Lodge - 1and2')
    expect(unitIds).toEqual(['u1'])
    expect(options.validFromYear).toBe(2026)
    expect(options.sourceField).toBe('Family Camp Cabin')
  })

  it('will not map with nothing selected', async () => {
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - 1and2')).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: 'Map to selected units' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Not a cabin' }))
    await waitFor(() => {
      expect(ignoreIngestIssue).toHaveBeenCalledTimes(1)
    })
    const [queueId, note] = ignoreIngestIssue.mock.calls[0] as [string, string]
    expect(queueId).toBe('q1')
    // Resolving without an alias is what distinguishes ignored from mapped, so
    // the note is the only record of why — it must not be empty.
    expect(note).not.toBe('')
  })

  it('says the queue is empty without implying the whole ingest is clean', async () => {
    listUnresolvedAliasIssues.mockResolvedValue([])
    render(<UnresolvedAliasQueue />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText(/no unresolved cabin names/i)).toBeInTheDocument()
    })
  })
})

describe('UnresolvedAliasQueue — which units may be mapped to', () => {
  // This file's own header: "a member unit is an atomic room, and two or more
  // denote a merge". A container is a building, not a room, and an inactive
  // unit was deliberately retired — offering either re-enters it through the
  // alias, which is the one write on this screen nothing downstream validates.
  it('offers only active, non-container units', async () => {
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })
    await openPicker(user)
    expect(screen.getByRole('checkbox', { name: 'North 1' })).toBeInTheDocument()

    expect(screen.queryByRole('checkbox', { name: 'North Lodge' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Old Hall' })).not.toBeInTheDocument()
  })
})

describe('UnresolvedAliasQueue — units query state', () => {
  it('names the alias list, not the units, when only the alias list failed', async () => {
    listLodgingAliases.mockRejectedValue(new Error('network'))
    render(<UnresolvedAliasQueue />, { wrapper })

    await waitFor(() => {
      expect(screen.getByText(/cabin-name aliases could not be loaded/i)).toBeInTheDocument()
    })
    expect(screen.queryByText(/units could not be loaded/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not a cabin' })).toBeEnabled()
  })

  // The checkboxes are this screen's only action. Coerced to [], a failed
  // units fetch renders a queue of rows with nothing to map them to, and
  // "Map to selected units" stays disabled with no stated reason — which
  // reads as the queue itself being broken.
  it('says the units failed to load rather than showing an unmappable queue', async () => {
    listLodgingUnits.mockRejectedValue(new Error('network'))
    render(<UnresolvedAliasQueue />, { wrapper })

    await waitFor(() => {
      expect(screen.getByText(/units could not be loaded/i)).toBeInTheDocument()
    })
    // The queue row still renders: knowing WHICH strings are unresolved is
    // useful even when the mapping action is unavailable.
    expect(screen.getByText('North Lodge - 1and2')).toBeInTheDocument()
  })

  it('still offers "Not a cabin" when the units failed, since it needs no unit', async () => {
    listLodgingUnits.mockRejectedValue(new Error('network'))
    render(<UnresolvedAliasQueue />, { wrapper })

    await waitFor(() => {
      expect(screen.getByText(/units could not be loaded/i)).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Not a cabin' })).toBeEnabled()
  })
})

describe('UnresolvedAliasQueue — a name that already has an alias', () => {
  // The resolver ignores case and outer spaces, and resolves NEITHER of two
  // aliases for one name whose years overlap. A queue row can carry a name
  // that has an alias for OTHER years, so mapping it must pick years that do
  // not overlap that one (aliasRules.ts, guardAliasOverlap).
  function aliasFixture(over: Record<string, unknown>) {
    return {
      id: 'ex1',
      alias_string: 'north lodge - 1AND2',
      member_units: ['u1_2024'],
      valid_from_year: 0,
      valid_to_year: 2024,
      source_field: '',
      notes: '',
      expand: { member_units: [{ id: 'u1_2024', name: 'North 1', code: 'north-1' }] },
      ...over,
    }
  }

  it('pre-fills years that do not overlap it, and maps with them', async () => {
    // A LATER alias for the name, naming different units: the new one has to
    // stop the year before it starts.
    listLodgingAliases.mockResolvedValue([
      aliasFixture({
        valid_from_year: 2028,
        valid_to_year: 0,
        expand: { member_units: [{ id: 'x', name: 'Elsewhere', code: 'elsewhere' }] },
      }),
    ])
    mapUnresolvedAlias.mockResolvedValue({ id: 'alias_1' })
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })

    expect(await screen.findByText(/already has an alias for other years/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Valid from year')).toHaveValue(2026)
    expect(screen.getByLabelText('Valid to year')).toHaveValue(2027)

    await openPicker(user)
    await user.click(screen.getByRole('checkbox', { name: 'North 1' }))
    await user.click(screen.getByRole('button', { name: 'Map to selected units' }))

    await waitFor(() => {
      expect(mapUnresolvedAlias).toHaveBeenCalledTimes(1)
    })
    const [, , , options] = mapUnresolvedAlias.mock.calls[0] as [
      string,
      string,
      string[],
      { validFromYear?: number; validToYear?: number },
    ]
    expect(options.validFromYear).toBe(2026)
    expect(options.validToYear).toBe(2027)
  })

  it('goes red and will not map when the years are changed to overlap', async () => {
    listLodgingAliases.mockResolvedValue([aliasFixture({})])
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })

    const from = await screen.findByLabelText('Valid from year')
    expect(from).toHaveValue(2026)
    await user.clear(from)
    await user.type(from, '2020')

    expect(from).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/overlaps/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Map to selected units' })).toBeDisabled()
  })

  it('offers to extend the existing alias when the same units are picked', async () => {
    const existing = aliasFixture({})
    listLodgingAliases.mockResolvedValue([existing])
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })

    await openPicker(user)
    await user.click(screen.getByRole('checkbox', { name: 'North 1' }))
    // Matched by CODE: the old alias names last season's record for this unit.
    await user.click(screen.getByRole('button', { name: 'Extend that alias to cover 2026' }))

    await waitFor(() => {
      expect(extendAliasForIssue).toHaveBeenCalledTimes(1)
    })
    const [queueId, alias, years] = extendAliasForIssue.mock.calls[0] as [
      string,
      { id: string },
      { from: number; to: number },
    ]
    expect(queueId).toBe('q1')
    expect(alias.id).toBe('ex1')
    expect(years).toEqual({ from: 0, to: 0 })
    expect(mapUnresolvedAlias).not.toHaveBeenCalled()
  })

  it('will not map when an alias already covers this year', async () => {
    // It covers 2026 yet the string is unresolved -- typically its unit has no
    // 2026 record. A second alias would make the name ambiguous; the fix is
    // on that alias.
    listLodgingAliases.mockResolvedValue([aliasFixture({ valid_to_year: 0 })])
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })

    expect(await screen.findByText(/already covers 2026/i)).toBeInTheDocument()
    await openPicker(user)
    await user.click(screen.getByRole('checkbox', { name: 'North 1' }))
    expect(screen.queryByRole('button', { name: /Extend that alias/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Map to selected units' })).toBeDisabled()
  })
})

describe('UnresolvedAliasQueue — which season a name belongs to (#2762)', () => {
  const LAST_SEASON = { ...QUEUE_ROW, id: 'q2', raw_value: 'Far Barn', year: 2025 }
  const line = () => screen.findByTestId('unresolved-names-seasons')

  it.each([
    ['one of this season', [QUEUE_ROW], '1 name waits, from 2026.'],
    ['one of last season', [LAST_SEASON], '1 name waits, from last season, 2025.'],
    [
      'two of last season',
      [LAST_SEASON, { ...LAST_SEASON, id: 'q3' }],
      '2 names wait, all from last season, 2025.',
    ],
    [
      'both seasons',
      [QUEUE_ROW, { ...QUEUE_ROW, id: 'q4' }, LAST_SEASON],
      '3 names wait: 2 from 2026 and 1 from last season, 2025.',
    ],
  ])('%s', async (_name, rows, text) => {
    listUnresolvedAliasIssues.mockResolvedValue(rows)
    render(<UnresolvedAliasQueue />, { wrapper })
    expect(await line()).toHaveTextContent(text)
  })

  it('says nothing about seasons when no name waits', async () => {
    listUnresolvedAliasIssues.mockResolvedValue([])
    render(<UnresolvedAliasQueue />, { wrapper })
    await screen.findByText(/no unresolved cabin names/i)
    expect(screen.queryByTestId('unresolved-names-seasons')).not.toBeInTheDocument()
  })

  // An alias only resolves in a season its unit has a record for, so last season's name is
  // mapped to last season's units.
  it("offers last season's units for last season's name", async () => {
    listUnresolvedAliasIssues.mockResolvedValue([LAST_SEASON])
    listLodgingUnits.mockImplementation((year: number) =>
      Promise.resolve(
        year === 2025 ? [unitFixture({ id: 'u1_2025', name: 'North 1', code: 'north-1' })] : UNITS
      )
    )
    mapUnresolvedAlias.mockResolvedValue({ id: 'alias_1' })
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })
    await openPicker(user)
    await user.click(screen.getByRole('checkbox', { name: 'North 1' }))
    await user.click(screen.getByRole('button', { name: 'Map to selected units' }))
    await waitFor(() => expect(mapUnresolvedAlias).toHaveBeenCalledTimes(1))
    expect(mapUnresolvedAlias).toHaveBeenCalledWith(
      'q2',
      'Far Barn',
      ['u1_2025'],
      expect.objectContaining({ validFromYear: 2025 })
    )
  })

  // One alias answers a name in every season it covers. Left open, the other season's card said
  // "an alias already covers it, but it is not resolving" until the next nightly.
  it.each([
    ["last season's card also answers this season's", LAST_SEASON.id, ['q5']],
    ["this season's card leaves last season's open", 'q5', []],
  ])('mapping %s', async (_name, clicked, alsoResolve) => {
    listUnresolvedAliasIssues.mockResolvedValue([
      { ...LAST_SEASON, id: 'q5', raw_value: ' FAR barn', year: 2026 },
      QUEUE_ROW,
      LAST_SEASON,
    ])
    mapUnresolvedAlias.mockResolvedValue({ id: 'alias_1' })
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })
    const at = clicked === 'q5' ? 0 : 2
    await waitFor(() =>
      expect(screen.getAllByRole('searchbox', { name: 'Search units' })).toHaveLength(3)
    )
    await user.click(screen.getAllByRole('searchbox', { name: 'Search units' })[at] as HTMLElement)
    await user.click(screen.getByRole('checkbox', { name: 'North 1' }))
    await user.click(
      screen.getAllByRole('button', { name: 'Map to selected units' })[at] as HTMLElement
    )
    await waitFor(() => expect(mapUnresolvedAlias).toHaveBeenCalledTimes(1))
    expect(mapUnresolvedAlias).toHaveBeenCalledWith(
      clicked,
      expect.any(String),
      ['u1'],
      expect.objectContaining({ alsoResolve })
    )
  })
})

describe('UnresolvedAliasQueue — a refresh that fails with the page up', () => {
  it.each([
    ['units', () => listLodgingUnits, () => queryKeys.lodgingUnits(2026)],
    ['aliases', () => listLodgingAliases, () => queryKeys.lodgingAliases()],
  ])('keeps the pick when the %s fail, under one line', async (_name, read, key) => {
    listUnresolvedAliasIssues.mockResolvedValue([
      QUEUE_ROW,
      { ...QUEUE_ROW, id: 'q2', raw_value: 'Far Barn' },
    ])
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })
    const [search] = await screen.findAllByRole('searchbox', { name: 'Search units' })
    await user.click(search as HTMLElement)
    await user.click(screen.getByRole('checkbox', { name: 'North 1' }))

    read().mockRejectedValue(new Error('network'))
    await act(async () => {
      await client.refetchQueries({ queryKey: key() })
    })

    expect(await screen.findAllByText(/last refresh failed/i)).toHaveLength(1)
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument()
    const [map] = screen.getAllByRole('button', { name: 'Map to selected units' })
    expect(map).toBeEnabled()

    const before = read().mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(read().mock.calls.length).toBe(before + 1)
  })

  it("does not warn about last season's units once no name of last season is listed", async () => {
    const last = { ...QUEUE_ROW, id: 'q2', raw_value: 'Far Barn', year: 2025 }
    listUnresolvedAliasIssues.mockResolvedValue([QUEUE_ROW, last])
    const user = userEvent.setup()
    render(<UnresolvedAliasQueue />, { wrapper })
    await waitFor(() =>
      expect(screen.getAllByRole('searchbox', { name: 'Search units' })).toHaveLength(2)
    )
    listLodgingUnits.mockImplementation((year: number) =>
      year === 2025 ? Promise.reject(new Error('network')) : Promise.resolve(UNITS)
    )
    await act(async () => {
      await client.refetchQueries({ queryKey: queryKeys.lodgingUnits(2025) })
    })
    expect(await screen.findByText(/last refresh failed/i)).toBeInTheDocument()

    listUnresolvedAliasIssues.mockResolvedValue([QUEUE_ROW])
    await user.click(screen.getAllByRole('button', { name: 'Not a cabin' })[1] as HTMLElement)
    await waitFor(() => expect(screen.queryByText('Far Barn')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByText(/last refresh failed/i)).not.toBeInTheDocument())
  })
})
