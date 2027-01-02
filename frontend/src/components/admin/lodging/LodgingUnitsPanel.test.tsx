/** Units list: sortable, grouped by area, confirm in one click, never delete. */
import { KIT_BAND } from '../../../kit/kitStyles'
import { FIGURES_SHAPE, litRows, shapeOfTable, unlevelRows } from '../../../test/tableShape'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'

import { CurrentYearContext, type CurrentYearContextType } from '../../../hooks/useCurrentYear'

const deactivateLodgingUnit = vi.fn()
const confirmLodgingUnits = vi.fn()
const createLodgingUnit = vi.fn()
const updateLodgingUnit = vi.fn()
const listLodgingAreas = vi.fn()
const listLodgingUnits = vi.fn()

const AREAS = [
  { id: 'area_2', name: 'South Zone', code: 'SOUTH', map_x: 0, map_y: 0, sort_order: 2 },
  { id: 'area_1', name: 'North Zone', code: 'NORTH', map_x: 0, map_y: 0, sort_order: 1 },
]

// These handles are module-scoped so `vi.mock` can close over them, which
// means call records and resolved values outlive the test that set them.
// Without this reset a `toHaveBeenCalledWith` can match a call an earlier
// test made.
const UNITS = [
  { id: 'u1', name: 'Cabin A', code: 'cabin-a', area: 'area_1', sleeps: 0 },
  {
    id: 'u2',
    name: 'North Lodge',
    code: 'north-lodge',
    area: 'area_2',
    sleeps: 7,
    is_confirmed: true,
    is_container: true,
  },
  { id: 'u3', name: 'Cabin B', code: 'cabin-b', area: 'area_1', sleeps: 4 },
]

beforeEach(() => {
  deactivateLodgingUnit.mockReset()
  confirmLodgingUnits.mockReset()
  createLodgingUnit.mockReset()
  updateLodgingUnit.mockReset()
  listLodgingAreas.mockReset().mockResolvedValue(AREAS)
  listLodgingUnits.mockReset().mockResolvedValue(UNITS.map((u) => fixtureUnit(u)))
})

function fixtureUnit(over: Record<string, unknown>) {
  return {
    area: 'area_1',
    name: 'Cabin A',
    code: 'cabin-a',
    parent_unit: '',
    map_x: 0,
    map_y: 0,
    sleeps: 0,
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
    is_confirmed: false,
    is_active: true,
    is_container: false,
    notes: '',
    ...over,
  }
}

vi.mock('../../../services/lodgingCrud', () => ({
  listLodgingUnits: (...args: unknown[]) => listLodgingUnits(...args),
  listLodgingAreas: (...args: unknown[]) => listLodgingAreas(...args),
  deactivateLodgingUnit: (...args: unknown[]) => deactivateLodgingUnit(...args),
  confirmLodgingUnits: (...args: unknown[]) => confirmLodgingUnits(...args),
  createLodgingUnit: (...args: unknown[]) => createLodgingUnit(...args),
  updateLodgingUnit: (...args: unknown[]) => updateLodgingUnit(...args),
}))

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('./LodgingAreasDrawer', () => ({ LodgingAreasDrawer: () => <div>AREAS DRAWER</div> }))

// jsdom has no layout engine and does not implement scrollIntoView; the
// editor's open effect calls it, so it needs a stand-in rather than an
// assertion on what it does.
Element.prototype.scrollIntoView = vi.fn()

import { KIT_LINK_SM, KIT_LINK_SM_DANGER } from '../../../kit/tokens'
import { queryKeys } from '../../../utils/queryKeys'
import { LodgingUnitsPanel } from './LodgingUnitsPanel'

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
// configured year (`useCurrentYear.ts`). The units/areas queries must not
// fire against `year = 0` in that window — PocketBase answers with a
// successful `200 []`, not an error, so an ungated query renders a false
// "no lodging units" empty state on every cold load.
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

async function renderPanel() {
  render(<LodgingUnitsPanel />, { wrapper })
  await waitFor(() => {
    expect(screen.getByText('Cabin A')).toBeInTheDocument()
  })
}

// Owner, 2026-12-31: "cabins should get 'the sheet'".
describe('LodgingUnitsPanel drawn as the sheet', () => {
  beforeEach(() => {
    listLodgingUnits.mockResolvedValue([fixtureUnit({})])
  })

  it('has a line between columns, grey heads and close rows', async () => {
    await renderPanel()
    expect(shapeOfTable(screen.getByRole('table'))).toEqual(FIGURES_SHAPE)
  })

  it('heads each area with the one green band', async () => {
    await renderPanel()
    expect(screen.getByText('North Zone').closest('td')?.className).toContain(KIT_BAND)
  })

  it('stands the tick box, the words and the icons of a cabin on one line', async () => {
    await renderPanel()
    expect(unlevelRows(screen.getByRole('table'))).toEqual([])
  })

  it('lights no row: a click on a cabin opens nothing', async () => {
    await renderPanel()
    expect(litRows(screen.getAllByRole('row'))).toEqual([])
  })

  it('still folds an area from anywhere on its band', async () => {
    await renderPanel()
    const toggle = screen.getByRole('button', { name: /North Zone/ })
    expect(toggle.className).toMatch(/after:inset-0/)
    expect(toggle.closest('td')?.className).toMatch(/(^| )relative( |$)/)
  })
})

// A weekend's note counts the cabins with no allocation and links here, so they have to stand out.
describe('LodgingUnitsPanel Allocation column', () => {
  it.each([
    ['family_pool', 'Available to guests'],
    ['staff_default', 'Staff housing'],
    ['', 'Not set'],
  ])('%s reads "%s"', async (inventory_class, words) => {
    listLodgingUnits.mockResolvedValue([fixtureUnit({ inventory_class })])
    await renderPanel()
    const row = within(screen.getByText('Cabin A').closest('tr')!)
    expect(row.getByText(words)).toBeInTheDocument()
  })
})

describe('LodgingUnitsPanel opened from a note on a weekend', () => {
  const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
  const row = (name: string) => screen.getByText(name).closest('tr')
  const looks = () =>
    screen.getAllByTestId('unit-name').map((cell) => cell.closest('tr')?.className)

  beforeEach(() => {
    scrolled.mockClear()
    listLodgingUnits.mockResolvedValue([
      fixtureUnit({ id: 'u1', name: 'Cabin A', code: 'cabin-a' }),
      fixtureUnit({ id: 'u2', name: 'Cabin B', code: 'cabin-b' }),
      fixtureUnit({ id: 'u3', name: 'Cabin C', code: 'cabin-c' }),
      fixtureUnit({ id: 'u4', name: 'Cabin D', code: 'cabin-d' }),
    ])
  })

  const open = async (cabins: string[]) => {
    render(<LodgingUnitsPanel cabinsToMeasure={cabins} />, { wrapper })
    await screen.findByText('North Zone')
    await screen.findByText('Cabin A')
  }

  it('brings the first of its cabins into view', async () => {
    await open(['cabin-c', 'cabin-b'])
    expect(scrolled).toHaveBeenCalledOnce()
    expect(scrolled.mock.contexts[0]).toBe(row('Cabin B'))
    expect(scrolled).toHaveBeenCalledWith({ block: 'center' })
  })

  it('draws its cabins like every other row', async () => {
    await open(['cabin-b'])
    const [first, ...others] = looks()
    expect(others).toEqual([first, first, first])
  })

  it('passes over a cabin that has its number by now', async () => {
    listLodgingUnits.mockResolvedValue([
      fixtureUnit({ id: 'u1', name: 'Cabin A', code: 'cabin-a', sleeps: 4 }),
      fixtureUnit({ id: 'u2', name: 'Cabin B', code: 'cabin-b' }),
    ])
    await open(['cabin-a', 'cabin-b'])
    expect(scrolled.mock.contexts).toEqual([row('Cabin B')])
  })

  it('leaves the list where it is when the list is read again', async () => {
    await open(['cabin-b'])
    await act(() => client.invalidateQueries())
    expect(listLodgingUnits).toHaveBeenCalledTimes(2)
    expect(scrolled).toHaveBeenCalledOnce()
  })

  it('leaves the list where it is when a read fails and the next one works', async () => {
    await open(['cabin-b'])
    listLodgingUnits.mockRejectedValueOnce(new Error('offline'))
    const status = () =>
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.state.status)
    await act(() => client.invalidateQueries())
    await waitFor(() => expect(status()).toContain('error'))
    await act(() => client.invalidateQueries())
    await waitFor(() => expect(status()).not.toContain('error'))
    expect(screen.getByText('Cabin B')).toBeInTheDocument()
    expect(scrolled).toHaveBeenCalledOnce()
  })

  it('waits for the areas, which decide where each row stands', async () => {
    let areas: (rows: typeof AREAS) => void = () => {}
    listLodgingAreas.mockReturnValue(new Promise((resolve) => (areas = resolve)))
    render(<LodgingUnitsPanel cabinsToMeasure={['cabin-b']} />, { wrapper })
    await screen.findByText('Cabin B')
    expect(scrolled).not.toHaveBeenCalled()
    await act(async () => areas(AREAS))
    await waitFor(() => expect(scrolled).toHaveBeenCalledOnce())
  })

  it('moves nothing when opened by its tab', async () => {
    await open([])
    expect(scrolled).not.toHaveBeenCalled()
  })
})

describe('LodgingUnitsPanel', () => {
  it('asks for the current season only', async () => {
    // Units are year-scoped since 1500000141: an unfiltered read would show
    // every season's rows stacked in one table, since `code` is unique only
    // per (code, year).
    await renderPanel()

    expect(listLodgingUnits).toHaveBeenCalledWith(2026)
    expect(listLodgingAreas).toHaveBeenCalledWith(2026)
  })

  it('does not fetch until the year resolves', () => {
    render(<LodgingUnitsPanel />, { wrapper: zeroYearWrapper })
    expect(listLodgingUnits).not.toHaveBeenCalled()
    expect(listLodgingAreas).not.toHaveBeenCalled()
  })

  // Gating the FETCH is only half of it, and the half that does not fix the
  // symptom the gate exists for. A disabled TanStack query reports
  // `isLoading === false` (it is pending but idle, so nothing is fetching) with
  // `data === undefined`, which lands in QueryGuard's `!data` branch -- the
  // empty state. So the cold load still says "no lodging units", exactly as it
  // did ungated, just without the request.
  it('says it is still loading, not that the season is empty, before the year resolves', () => {
    render(<LodgingUnitsPanel />, { wrapper: zeroYearWrapper })
    expect(screen.queryByText(/No lodging units/i)).not.toBeInTheDocument()
    expect(screen.getByText(/Loading lodging units/i)).toBeInTheDocument()
  })

  it('groups units under their area, ordered by the area sort_order', async () => {
    await renderPanel()
    const headings = screen.getAllByRole('button', { name: /Zone/ }).map((el) => el.textContent)
    expect(headings[0]).toContain('North Zone')
    expect(headings[1]).toContain('South Zone')
  })

  it('renders unknown capacity as an em dash', async () => {
    await renderPanel()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })

  it('labels container rows as buildings', async () => {
    await renderPanel()
    expect(screen.getByText('Building')).toBeInTheDocument()
  })

  it('flags an unconfirmed unit, because the roster cannot judge fit against it', async () => {
    await renderPanel()
    expect(screen.getAllByText('Unconfirmed')).toHaveLength(2)
  })

  // This used to pin a flat, whole-area sort. #2082 replaced that with
  // TREE order: rows render under their parent regardless of which column
  // is active, and the chosen column only ranks a sibling set — a building's
  // own rooms among themselves, and the area's roots among themselves.
  // Shipping indent-plus-unchanged-flat-sort was ruled out because it is the
  // one option that can display a FALSE PARENT: a child whose own sort key
  // outranks another root's row would read as indented under that root.
  it('sorts a sibling set by the chosen column, indented under its own parent — not the whole area flat', async () => {
    // Cabin B Loft is a CHILD of Cabin B (parent_unit: 'u3'), not a sibling
    // of Cabin A/Cabin B at the area's root. Its sleeps value (2) is lower
    // than both roots', so a flat area-wide sort by Sleeps would rank it
    // FIRST — exactly the false-parent-producing case #2082 rules out.
    listLodgingUnits.mockResolvedValueOnce([
      fixtureUnit({ id: 'u1', name: 'Cabin A', code: 'cabin-a', area: 'area_1', sleeps: 0 }),
      fixtureUnit({
        id: 'u3',
        name: 'Cabin B',
        code: 'cabin-b',
        area: 'area_1',
        sleeps: 4,
        is_container: true,
      }),
      fixtureUnit({
        id: 'u4',
        name: 'Cabin B Loft',
        code: 'cabin-b-loft',
        area: 'area_1',
        parent_unit: 'u3',
        sleeps: 2,
      }),
    ])
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Sleeps' }))

    const north = screen.getByTestId('area-group-area_1')
    const rows = within(north).getAllByTestId('unit-name')
    // Cabin B (4) ranks ahead of Cabin A (unknown, always last regardless of
    // direction) at the root. Cabin B Loft (2) stays directly under Cabin B
    // — it never jumps ahead of Cabin B, and it is never compared against
    // Cabin A at all, despite having the lowest sleeps value of the three.
    expect(rows.map((el) => el.textContent)).toEqual(['Cabin B', 'Cabin B Loft', 'Cabin A'])
    // The indent itself: Cabin B Loft is the only row under a parent.
    expect(rows[0]).not.toHaveStyle({ paddingLeft: '20px' })
    expect(rows[1]).toHaveStyle({ paddingLeft: '20px' })
    expect(rows[2]).not.toHaveStyle({ paddingLeft: '20px' })
  })

  it('marks the active column with aria-sort', async () => {
    const user = userEvent.setup()
    await renderPanel()

    const header = screen.getByRole('columnheader', { name: /Sleeps/ })
    expect(header).not.toHaveAttribute('aria-sort')
    await user.click(screen.getByRole('button', { name: 'Sleeps' }))
    expect(header).toHaveAttribute('aria-sort', 'ascending')
    await user.click(screen.getByRole('button', { name: 'Sleeps' }))
    expect(header).toHaveAttribute('aria-sort', 'descending')
  })

  it('confirms a single unit in one click, with no form round-trip', async () => {
    confirmLodgingUnits.mockResolvedValue(1)
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Confirm Cabin A' }))

    await waitFor(() => {
      expect(confirmLodgingUnits).toHaveBeenCalledWith(['u1'])
    })
  })

  it('offers no confirm action on an already-confirmed unit', async () => {
    await renderPanel()
    expect(screen.queryByRole('button', { name: 'Confirm North Lodge' })).not.toBeInTheDocument()
  })

  it('bulk-confirms a selection', async () => {
    confirmLodgingUnits.mockResolvedValue(2)
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('checkbox', { name: 'Select Cabin A' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select Cabin B' }))
    await user.click(screen.getByRole('button', { name: /Confirm 2 selected/ }))

    await waitFor(() => {
      expect(confirmLodgingUnits).toHaveBeenCalledWith(['u1', 'u3'])
    })
  })

  it('keeps the room under the last row once a row was ticked, so unticking moves nothing', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const room = () => document.querySelector('.pb-20')
    const box = screen.getByRole('checkbox', { name: 'Select Cabin A' })
    expect(room()).toBeNull()

    await user.click(box)
    expect(room()).not.toBeNull()
    await user.click(box)
    expect(box).not.toBeChecked()
    expect(room()).not.toBeNull()
  })

  it('hides the bulk bar when nothing is selected', async () => {
    await renderPanel()
    expect(screen.queryByRole('button', { name: /Confirm \d+ selected/ })).not.toBeInTheDocument()
  })

  it('offers deactivate, never delete', async () => {
    const user = userEvent.setup()
    await renderPanel()

    expect(screen.queryByRole('button', { name: /^delete/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Deactivate Cabin A' }))
    await waitFor(() => {
      expect(deactivateLodgingUnit).toHaveBeenCalledWith('u1')
    })
  })

  it('draws Deactivate as a red link beside a green Edit', async () => {
    await renderPanel()

    expect(screen.getByRole('button', { name: 'Deactivate Cabin A' }).className).toBe(
      KIT_LINK_SM_DANGER
    )
    expect(screen.getByRole('button', { name: 'Edit Cabin A' })).toHaveClass(
      ...KIT_LINK_SM.split(' ')
    )
  })

  it('collapses an area group', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: /North Zone/ }))
    expect(screen.queryByText('Cabin A')).not.toBeInTheDocument()
    // The other area is unaffected.
    expect(screen.getByText('North Lodge')).toBeInTheDocument()
  })

  it('reports the group toggle state to assistive tech, not just the chevron', async () => {
    // The chevron is aria-hidden, so without aria-expanded a screen-reader
    // user gets no signal that the zone collapsed and its rows left the table.
    const user = userEvent.setup()
    await renderPanel()

    const toggle = screen.getByRole('button', { name: /North Zone/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    await user.click(toggle)
    expect(screen.getByRole('button', { name: /North Zone/ })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
  })

  it('drops units from the selection when their area collapses', async () => {
    // Otherwise the bulk bar offers "Confirm 2 selected" over rows the user
    // can no longer see — a bulk mutation with no visible subject.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('checkbox', { name: 'Select Cabin A' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select Cabin B' }))
    expect(screen.getByRole('button', { name: /Confirm 2 selected/ })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /North Zone/ }))
    expect(screen.queryByRole('button', { name: /Confirm \d+ selected/ })).not.toBeInTheDocument()
  })

  it('keeps a selection in an area that stays open', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('checkbox', { name: 'Select Cabin A' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select North Lodge' }))
    await user.click(screen.getByRole('button', { name: /North Zone/ }))

    expect(screen.getByRole('button', { name: /Confirm 1 selected/ })).toBeInTheDocument()
  })

  it('does not re-select a group when it expands again', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('checkbox', { name: 'Select Cabin A' }))
    await user.click(screen.getByRole('button', { name: /North Zone/ }))
    await user.click(screen.getByRole('button', { name: /North Zone/ }))

    expect(screen.getByRole('checkbox', { name: 'Select Cabin A' })).not.toBeChecked()
    expect(screen.queryByRole('button', { name: /Confirm \d+ selected/ })).not.toBeInTheDocument()
  })
})

describe('LodgingUnitsPanel — edit form does not leak between records', () => {
  it('does not leak a previous edit into a freshly opened create form', async () => {
    // Regression for the silent-corruption bug: editing Cabin A, ticking
    // "confirmed", and then opening "New unit" without a `key` on the form
    // left React reusing the same component instance — a create would have
    // silently submitted `is_confirmed: true`, switching the roster's fit
    // check on for a cabin nobody has verified.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    expect(screen.getByLabelText('Name')).toHaveValue('Cabin A')
    await user.click(screen.getByLabelText('Amenities confirmed by staff'))
    expect(screen.getByLabelText('Amenities confirmed by staff')).toBeChecked()

    await user.click(screen.getByRole('button', { name: 'New unit' }))
    expect(screen.getByLabelText('Name')).toHaveValue('')
    expect(screen.getByLabelText('Amenities confirmed by staff')).not.toBeChecked()
  })

  it('does not leak one edited unit into the next when switching records directly', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    expect(screen.getByLabelText('Name')).toHaveValue('Cabin A')

    await user.click(screen.getByRole('button', { name: 'Edit North Lodge' }))
    expect(screen.getByLabelText('Name')).toHaveValue('North Lodge')
  })

  it('moves focus into the form when the editor opens', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'New unit' }))
    expect(screen.getByLabelText('Name')).toHaveFocus()
  })
})

describe('LodgingUnitsPanel — areas query state', () => {
  // groupUnitsByArea handles a missing area gracefully BY DESIGN, bucketing
  // orphans under "No area" so a unit whose area was deleted stays visible.
  // That is exactly what makes a failed areas fetch dangerous: every unit
  // collapses into one unnamed group and it reads as data loss, not as a
  // fetch that failed.
  it('surfaces a failed areas fetch instead of silently ungrouping every unit', async () => {
    listLodgingAreas.mockRejectedValue(new Error('network'))
    render(<LodgingUnitsPanel />, { wrapper })

    await waitFor(() => {
      expect(screen.getByText(/areas could not be loaded/i)).toBeInTheDocument()
    })
    // The units themselves still render — the roster is readable, only the
    // grouping is untrustworthy, and hiding the rows would be the worse call.
    expect(screen.getByText('Cabin A')).toBeInTheDocument()
  })

  it('still moves focus into the form when the areas resolve after the editor opened', async () => {
    // The form is gated on `areasQuery.isSuccess`, so a staffer who clicks
    // "New unit" during a slow areas fetch opens a dialog whose only content
    // is the "Loading areas…" placeholder — nothing focusable. The focus
    // effect fires once on that empty dialog and, keyed on `[editing]` alone,
    // never re-runs when the real form finally mounts: focus is left on the
    // trigger behind the backdrop, and a keyboard user is stranded outside an
    // open aria-modal dialog.
    let resolveAreas: (areas: typeof AREAS) => void = () => undefined
    listLodgingAreas.mockReturnValue(
      new Promise<typeof AREAS>((resolve) => {
        resolveAreas = resolve
      })
    )
    const user = userEvent.setup()
    render(<LodgingUnitsPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('Cabin A')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New unit' }))
    // The dialog is open but the form has not mounted yet — this is the
    // window the bug lives in, so assert it rather than assuming it.
    expect(screen.getByText(/Loading areas/i)).toBeInTheDocument()
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()

    resolveAreas(AREAS)

    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveFocus()
    })
  })

  it('keeps what is typed in the open form when a later read of the areas fails', async () => {
    const user = userEvent.setup()
    render(<LodgingUnitsPanel />, { wrapper })
    await user.click(await screen.findByRole('button', { name: 'New unit' }))
    await user.type(await screen.findByLabelText('Name'), 'Far Barn')
    const notes = screen.getByLabelText('Notes')
    await user.click(notes)

    listLodgingAreas.mockRejectedValueOnce(new Error('network'))
    const readAreas = () =>
      act(() => client.refetchQueries({ queryKey: queryKeys.lodgingAreas(2026) }))
    await readAreas()
    expect(await screen.findByText(/last refresh failed/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('Far Barn')
    expect(screen.queryByText(/areas could not be loaded/i)).not.toBeInTheDocument()

    // The next read works: the cursor stays where it was, not back in the first box.
    await readAreas()
    await waitFor(() => expect(screen.queryByText(/last refresh failed/i)).not.toBeInTheDocument())
    expect(notes).toHaveFocus()
  })

  it('does not open the editor when there are no areas to assign a unit to', async () => {
    // The Area select is a required relation with no blank option. Opening the
    // form against an empty list offers a create whose only outcome is a
    // server rejection the staffer reads as their own mistake.
    listLodgingAreas.mockRejectedValue(new Error('network'))
    const user = userEvent.setup()
    render(<LodgingUnitsPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('Cabin A')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /New unit/ }))

    expect(screen.queryByRole('button', { name: 'Create unit' })).not.toBeInTheDocument()
  })
})

describe('LodgingUnitsPanel — the editor opens in a modal', () => {
  it('opens the editor as a dialog rather than a panel above the table', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Cabin A')
  })

  it('names the unit being edited in the dialog header', async () => {
    // Opened from a 93-row table, "which unit is this?" is the first question
    // the staffer has, and the row it came from is now behind a backdrop.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Cabin A' })).toBeInTheDocument()
    // The area, since the row it came from is behind the backdrop now. Scoped
    // to the heading's own block: the Area picker shows the same name, so it
    // appears more than once inside the dialog.
    expect(
      within(dialog).getByRole('heading', { name: 'Cabin A' }).parentElement
    ).toHaveTextContent('North Zone')
  })

  it('heads a create differently, since there is no unit to name yet', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'New unit' }))

    expect(screen.getByRole('heading', { name: 'Add a unit' })).toBeInTheDocument()
  })

  it('leaves the list where it was instead of scrolling the staffer to the editor', async () => {
    // THE POINT OF THE CHANGE. The old editor mounted ABOVE a 93-row table, so
    // it had to scroll there to be noticed at all — taking the staffer away
    // from the row they were working and losing their place in the list. A
    // dialog is unmissable without moving anything.
    const user = userEvent.setup()
    await renderPanel()
    vi.mocked(Element.prototype.scrollIntoView).mockClear()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
  })

  it('closes on Cancel, returning to the list', async () => {
    // REWRITE for kindred#2529, not an adaptation: this test used to assert
    // the dialog was gone synchronously, which pinned the pre-#2530 vanish.
    // The dialog now outlives the close by Modal's leave transition, so gone
    // is an eventually — the linger itself is pinned by the exit-fade test
    // below.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('Cabin A')).toBeInTheDocument()
  })

  it('keeps the editor painted through the exit fade after Cancel (kindred#2529)', async () => {
    // The exit-fade pin. `{editing !== null && <Modal>}` used to unmount the
    // dialog in the same frame Cancel fired; `editing` is now a retained
    // snapshot and a separate flag drives isOpen, so the DOM must outlive
    // the close, then go.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    expect(screen.getByLabelText('Name')).toHaveValue('Cabin A')

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    // Still painted on the frame the close fires...
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // ...and gone once the leave completes.
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('reopening WITHIN the exit fade shows a fresh form, not the abandoned draft (kindred#2529)', async () => {
    // The #2539 scan's blocking finding: an interrupted leave never unmounts
    // the form, and with an unchanged key React reuses the instance — so a
    // Cancel followed by a fast reopen surfaced the abandoned draft, and the
    // next Save would have written it. That is the exact stale-write hazard
    // this dialog's own docstring says it exists to close. The form's key is
    // now a nonce bumped on every open, so every open remounts fresh.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    const name = screen.getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'STALE DRAFT')

    const dialogBefore = screen.getByRole('dialog')
    // Synchronous `fireEvent`, NOT `await user.click()` — and the two calls
    // must stay adjacent with no `await` between them (kindred#2553).
    //
    // Modal's leave does not last 150ms under jsdom. Headless UI ends a leave
    // when `getAnimations()` reports no running CSSTransition, and setup.ts
    // stubs that method to return `[]`. So `duration-150` is never
    // honoured here: the leave completes after three queued animation frames
    // — `nextFrame` is a double rAF, plus one more before the check.
    // `await user.click()` yields to the macrotask queue, which lets those
    // frames run, so whether the leave was still in flight at reopen was
    // decided by event-loop scheduling — i.e. by machine load. It held on an
    // idle box and lost roughly 1 run in 5 under CPU saturation.
    // Both `fireEvent` calls run in one synchronous stack, so the rAF
    // callbacks provably cannot interleave and the leave is always in flight.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    // Same element = the leave really was interrupted, which is the case
    // this test exists for. Without this, a timing change that let the
    // leave complete would unmount + freshly remount the subtree and the
    // value assertion below would pass vacuously (#2539 scan round 2).
    expect(screen.getByRole('dialog')).toBe(dialogBefore)
    expect(screen.getByLabelText('Name')).toHaveValue('Cabin A')
  })

  it('moves focus back into the form when switching records while the editor is open (kindred#2529)', async () => {
    // Pins editorNonce in the focus effect's deps. A record switch while the
    // dialog is already open flips no open state, so Modal's beforeEnter
    // never re-fires — the nonce bump is the only thing that pulls focus off
    // the just-clicked Edit button and back into the remounted form.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Edit North Lodge' }))
    expect(screen.getByLabelText('Name')).toHaveValue('North Lodge')
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
  })

  it('closes on Escape', async () => {
    // REWRITE for kindred#2529 — same synchronous-gone assertion as Cancel
    // above; see that test's comment. The open-precondition below is what
    // keeps the final waitFor from passing vacuously against a dialog that
    // never opened (#2539 scan finding 3).
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('LodgingUnitsPanel — the dialog is named for assistive tech', () => {
  it('gives the dialog the unit name as its accessible name', async () => {
    // Modal falls back to its own `modal-title` id only in SIMPLE TITLE mode.
    // With a custom header and no ariaLabelledBy, aria-labelledby and
    // aria-label both come out undefined, and the dialog is announced as an
    // unnamed one — a screen-reader user is told a dialog opened but not which
    // unit it is for.
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'Edit Cabin A' }))

    expect(screen.getByRole('dialog', { name: 'Cabin A' })).toBeInTheDocument()
  })

  it('names the create dialog too', async () => {
    const user = userEvent.setup()
    await renderPanel()

    await user.click(screen.getByRole('button', { name: 'New unit' }))

    expect(screen.getByRole('dialog', { name: 'Add a unit' })).toBeInTheDocument()
  })
})

describe('a season with no units yet (#3511)', () => {
  it('links to Season under Weekend › Setup, keeping the season in the address', async () => {
    listLodgingUnits.mockResolvedValueOnce([])
    render(
      <MemoryRouter initialEntries={['/weekend/setup/units?year=2026']}>
        <LodgingUnitsPanel />
      </MemoryRouter>,
      { wrapper }
    )
    expect(await screen.findByRole('link', { name: 'Season' })).toHaveAttribute(
      'href',
      '/weekend/setup/season?year=2026'
    )
  })
})

describe('another season picked in the header', () => {
  const NEXT = [
    { id: 'n1', name: 'Cabin A', code: 'cabin-a', area: 'area_1' },
    { id: 'n3', name: 'Cabin B', code: 'cabin-b', area: 'area_1' },
  ]
  const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }))
  const bar = () => screen.queryByRole('button', { name: /Confirm \d+ selected/ })

  /** The panel on 2026, and the way to another season, which waits for that one's cabins. */
  async function open2026() {
    listLodgingUnits.mockImplementation((year: number) =>
      Promise.resolve((year === 2026 ? UNITS : NEXT).map((u) => fixtureUnit(u)))
    )
    const page = (currentYear: number) => (
      <QueryClientProvider client={client}>
        <CurrentYearContext.Provider value={{ ...YEAR_CONTEXT, currentYear }}>
          <LodgingUnitsPanel />
        </CurrentYearContext.Provider>
      </QueryClientProvider>
    )
    const { rerender } = render(page(2026))
    await screen.findByText('North Lodge')
    return async (year: number) => {
      rerender(page(year))
      await screen.findByText('Cabin A')
      await waitFor(() =>
        expect(screen.queryAllByText('North Lodge')).toHaveLength(year === 2026 ? 1 : 0)
      )
    }
  }

  /** A confirm on its way: it answers when `finish` is called. */
  function holdConfirm() {
    let finish = (_count: number) => {}
    confirmLodgingUnits.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          finish = resolve
        })
    )
    return (count: number) => act(async () => finish(count))
  }

  it('unticks the cabins of the season left, so Confirm only ever covers what is on screen', async () => {
    const show = await open2026()
    tick('Select Cabin A')
    tick('Select Cabin B')
    expect(bar()).toHaveTextContent('Confirm 2 selected')

    await show(2027)
    expect(bar()).not.toBeInTheDocument()
    expect(document.querySelector('.pb-20'), 'room for a bar nobody opened').toBeNull()

    tick('Select Cabin B')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm 1 selected' }))
    expect(confirmLodgingUnits.mock.calls).toEqual([[['n3']]])
  })

  it('a confirm that ends then leaves the ticks made there', async () => {
    const finish = holdConfirm()
    const show = await open2026()
    tick('Select Cabin A')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm 1 selected' }))

    await show(2027)
    tick('Select Cabin B')
    await finish(1)

    expect(bar()).toHaveTextContent('Confirm 1 selected')
  })

  it('a confirm that ends leaves a cabin opened since open, with what was typed', async () => {
    const finish = holdConfirm()
    const show = await open2026()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Cabin A' }))

    await show(2027)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Cabin B' }))
    fireEvent.change(await screen.findByDisplayValue('Cabin B'), { target: { value: 'Cabin Bee' } })
    await finish(1)
    // Long enough for a closing dialog to be gone.
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)))

    expect(screen.getByDisplayValue('Cabin Bee')).toBeInTheDocument()
  })
})
