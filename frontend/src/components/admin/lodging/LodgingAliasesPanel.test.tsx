/**
 * Aliases are temporal. A wrong year window silently misfiles history into the
 * wrong building — two areas can each have carried the same building name on
 * either side of a rename, so the window is what tells them apart.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AskedWindow } from '../../../test/AskedWindow'
import { CurrentYearContext, type CurrentYearContextType } from '../../../hooks/useCurrentYear'

const deleteLodgingAlias = vi.fn()
const listLodgingUnits = vi.fn()

const ALIAS_ROWS = [
  {
    id: 'a1',
    alias_string: 'North Lodge - Whole',
    member_units: ['u1', 'u2'],
    valid_from_year: 2025,
    valid_to_year: 0,
    source_field: 'Family Camp Cabin',
    notes: '',
    expand: {
      member_units: [
        { id: 'u1', name: 'North Lodge Front', code: 'north-lodge-front' },
        { id: 'u2', name: 'North Lodge Back', code: 'north-lodge-back' },
      ],
    },
  },
  {
    id: 'a2',
    // Deliberately unlike its member unit's name: an alias exists precisely
    // because the source string and the unit name differ.
    alias_string: 'CabinA (legacy label)',
    member_units: ['u3'],
    valid_from_year: 0,
    valid_to_year: 0,
    source_field: '',
    notes: '',
    expand: { member_units: [{ id: 'u3', name: 'Cabin A', code: 'cabin-a' }] },
  },
  {
    id: 'a3',
    alias_string: 'Old Hall',
    member_units: ['u4'],
    valid_from_year: 0,
    valid_to_year: 2024,
    source_field: '',
    notes: '',
    expand: { member_units: [{ id: 'u4', name: 'Old Hall', code: 'old-hall' }] },
  },
]
const listLodgingAliases = vi.fn()

vi.mock('../../../services/lodgingCrud', () => ({
  listLodgingAliases: (...args: unknown[]) => listLodgingAliases(...args),
  listLodgingUnits: (...args: unknown[]) => listLodgingUnits(...args),
  createLodgingAlias: vi.fn(),
  updateLodgingAlias: vi.fn(),
  deleteLodgingAlias: (...args: unknown[]) => deleteLodgingAlias(...args),
}))

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

// jsdom has no layout engine and does not implement scrollIntoView; the
// editor's open effect calls it, so it needs a stand-in rather than an
// assertion on what it does.
Element.prototype.scrollIntoView = vi.fn()

import { KIT_LINK_SM, KIT_LINK_SM_DANGER } from '../../../kit/tokens'
import { LodgingAliasesPanel } from './LodgingAliasesPanel'
import { expectOneRow } from '../../../test/listRow'

// One client per TEST, built outside the render path. Constructing it inside
// the wrapper body rebuilds it on every render of the wrapper, discarding the
// cache and starting a fresh loading pass underneath assertions that already
// resolved. (A `useState` initialiser would also fix that, but the hooks lint
// rule rejects a hook in a helper this rule cannot see as a component.)
let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  deleteLodgingAlias.mockReset().mockResolvedValue(undefined)
  listLodgingUnits.mockReset().mockResolvedValue([])
  listLodgingAliases.mockReset().mockResolvedValue(ALIAS_ROWS)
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
      <AskedWindow />
    </QueryClientProvider>
  )
}

// `CurrentYearContext` returns the literal 0 until the backend supplies the
// configured year (`useCurrentYear.ts`). The units picker query must not
// fire against `year = 0` in that window — PocketBase answers with a
// successful `200 []`, not an error, so an ungated query silently offers no
// units to map an alias to. `listLodgingAliases` itself is year-free by
// design and unaffected.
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

describe('LodgingAliasesPanel', () => {
  it('does not fetch the units picker while the editor is closed', async () => {
    // kindred#2154: the aliases table's own content comes from a separate
    // query (listLodgingAliases); the unit list is only needed by the
    // member-unit picker inside the editor, which is not rendered here.
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })
    expect(listLodgingUnits).not.toHaveBeenCalled()
  })

  it('asks the units picker for the current season once the editor opens', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })
    expect(listLodgingUnits).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    await waitFor(() => {
      expect(listLodgingUnits).toHaveBeenCalledWith(2026)
    })
  })

  it('does not fetch the units picker until the year resolves, even with the editor open', async () => {
    // With the editor closed alone sufficient to gate the fetch, this test
    // must open the editor to still exercise the YEAR gate specifically.
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper: zeroYearWrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(await screen.findByRole('button', { name: /new alias/i }))
    expect(listLodgingUnits).not.toHaveBeenCalled()
  })

  // The units query is gated on the year, and the editor's own guard reads
  // `unitsQuery.isLoading` -- which a DISABLED query reports as false. So the
  // guard whose comment calls an unloaded picker "not a degraded editor but a
  // destructive one" does not fire on a cold load. The stored members survive
  // (LodgingAliasForm seeds them off the alias record, not off `units`), so
  // this is not the destructive case any more -- but a NEW alias opens with an
  // empty fieldset and a permanently disabled Save, which reads as broken.
  it('shows the picker loading, not an empty fieldset, before the year resolves', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper: zeroYearWrapper })
    await user.click(await screen.findByRole('button', { name: /new alias/i }))
    expect(screen.getByText(/Loading units/i)).toBeInTheDocument()
  })

  it('labels a multi-member alias as a merge', async () => {
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })
    expect(screen.getByText('Merge of 2 units')).toBeInTheDocument()
  })

  it('shows a single-member alias as an atomic room', async () => {
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('CabinA (legacy label)')).toBeInTheDocument()
    })
    // Two of the three fixtures map to exactly one unit.
    expect(screen.getAllByText('Single unit')).toHaveLength(2)
  })

  it('renders an open-ended year window as "2025 onwards", not "2025–0"', async () => {
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('2025 onwards')).toBeInTheDocument()
    })
    expect(screen.queryByText('2025–0')).not.toBeInTheDocument()
  })

  it('renders an unbounded window as "All years"', async () => {
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('All years')).toBeInTheDocument()
    })
  })

  it('renders a close-ended window as "Up to 2024", never "0–2024"', async () => {
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('Up to 2024')).toBeInTheDocument()
    })
    expect(screen.queryByText('0–2024')).not.toBeInTheDocument()
  })
})

describe('LodgingAliasesPanel — editing', () => {
  it('opens an editor for an existing alias', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Edit North Lodge - Whole' }))
    expect(screen.getByDisplayValue('North Lodge - Whole')).toBeInTheDocument()
  })

  it('keeps the year window behind a disclosure when the alias has none', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('CabinA (legacy label)')).toBeInTheDocument()
    })

    // a2 carries no window (valid_from_year: 0, valid_to_year: 0) — the
    // 94-of-100 case, where the field would just be noise on every edit.
    await user.click(screen.getByRole('button', { name: 'Edit CabinA (legacy label)' }))
    expect(screen.queryByLabelText('Valid from year')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /year window/i }))
    expect(screen.getByLabelText('Valid from year')).toBeInTheDocument()
  })

  it('opens the year window already expanded when the alias has one, so staff can see it is year-scoped', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Edit North Lodge - Whole' }))
    expect(screen.getByLabelText('Valid from year')).toHaveValue(2025)
  })

  it('offers a create action', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    expect(screen.getByLabelText('Cabin string')).toHaveValue('')
  })

  it('does not leak a previous edit into a freshly opened create form', async () => {
    // Regression for the silent-corruption bug: editing a1 (which has a
    // year window) and then opening "New alias" without a `key` on the form
    // left React reusing the same component instance, so a2's create would
    // have submitted a1's member_units and valid_from_year.
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Edit North Lodge - Whole' }))
    expect(screen.getByLabelText('Valid from year')).toHaveValue(2025)

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    expect(screen.getByLabelText('Cabin string')).toHaveValue('')
    expect(screen.queryByLabelText('Valid from year')).not.toBeInTheDocument()
  })

  it('moves focus into the form when the editor opens', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    expect(screen.getByLabelText('Cabin string')).toHaveFocus()
  })
})

describe('LodgingAliasesPanel — deleting an alias', () => {
  // Deleting an alias is not a display change: it un-resolves whatever cabin
  // strings it covered, and this panel's own copy says a wrong mapping
  // "silently misfiles a family's history into the wrong building".
  it('asks before deleting', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Delete Old Hall' })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Delete Old Hall' }))

    expect(screen.getByRole('dialog', { name: 'Delete the alias “Old Hall”?' })).toHaveTextContent(
      'Any cabin name it resolved returns to the unresolved queue.'
    )
    expect(deleteLodgingAlias).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Delete Alias' }))
    await waitFor(() => {
      expect(deleteLodgingAlias).toHaveBeenCalledWith('a3')
    })
  })

  it('is a red link beside a green Edit', async () => {
    render(<LodgingAliasesPanel />, { wrapper })
    const remove = await screen.findByRole('button', { name: 'Delete Old Hall' })

    expect(remove.className).toBe(KIT_LINK_SM_DANGER)
    expect(screen.getByRole('button', { name: 'Edit Old Hall' })).toHaveClass(
      ...KIT_LINK_SM.split(' ')
    )
  })

  it('deletes nothing when the staffer cancels', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Delete Old Hall' })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Delete Old Hall' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(deleteLodgingAlias).not.toHaveBeenCalled()
  })
})

describe('LodgingAliasesPanel — units query state', () => {
  // The editor's member checkboxes come from a SECOND query. Coerced to [],
  // a failed units fetch opens an editor with nothing to pick, and saving
  // then strips the alias of its members.
  it('still moves focus into the form when the units resolve after the editor opened', async () => {
    // The editor body is gated on the units query, so a staffer who clicks
    // "New alias" during a slow fetch gets the "Loading units…" placeholder
    // and nothing focusable. The focus effect fires once against that
    // placeholder and, keyed on `[editing]` alone, never re-runs when the
    // real form mounts — focus is left on the button, and the member-unit
    // fieldset that IS this form's payload is never reached by keyboard.
    let resolveUnits: (units: unknown[]) => void = () => undefined
    listLodgingUnits.mockReturnValue(
      new Promise<unknown[]>((resolve) => {
        resolveUnits = resolve
      })
    )
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    // The editor is open but the form has not mounted yet — this is the
    // window the bug lives in, so assert it rather than assuming it.
    expect(screen.getByText(/Loading units/i)).toBeInTheDocument()
    expect(screen.queryByLabelText('Cabin string')).not.toBeInTheDocument()

    resolveUnits([{ id: 'u1', name: 'North Lodge Front', code: 'north-lodge-front' }])

    await waitFor(() => {
      expect(screen.getByLabelText('Cabin string')).toHaveFocus()
    })
  })

  it('says so rather than opening an editor with no units to choose', async () => {
    listLodgingUnits.mockRejectedValue(new Error('network'))
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Edit Old Hall' })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Edit Old Hall' }))

    await waitFor(() => {
      expect(screen.getByText(/units could not be loaded/i)).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: 'Save alias' })).not.toBeInTheDocument()
  })
})

describe('LodgingAliasesPanel — finding an alias', () => {
  it('is one row: how many, then the small search at the right', async () => {
    render(<LodgingAliasesPanel />, { wrapper })
    const search = await screen.findByRole('searchbox', { name: 'Filter aliases' })
    expectOneRow(screen.getByText('3 of 3'), search)
    expect(search).toHaveClass('h-[26px]')
  })

  // ~190 rows: the filter is how staff check a name before creating it.
  it('filters the table by cabin string or unit name', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.type(screen.getByRole('searchbox', { name: 'Filter aliases' }), 'legacy')
    expect(screen.getByText('CabinA (legacy label)')).toBeInTheDocument()
    expect(screen.queryByText('North Lodge - Whole')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 3')).toBeInTheDocument()

    await user.clear(screen.getByRole('searchbox', { name: 'Filter aliases' }))
    // A unit name matches too: the string and the unit often differ.
    await user.type(screen.getByRole('searchbox', { name: 'Filter aliases' }), 'lodge back')
    expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    expect(screen.queryByText('Old Hall')).not.toBeInTheDocument()
  })

  it('opens the alias a new one clashes with', async () => {
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => {
      expect(screen.getByText('North Lodge - Whole')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    await user.type(screen.getByLabelText('Cabin string'), 'old hall')
    expect(screen.getByText(/already has an alias for these years/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Edit that alias' }))
    expect(screen.getByLabelText('Cabin string')).toHaveValue('Old Hall')
    expect(screen.getByRole('button', { name: 'Save alias' })).toBeInTheDocument()
  })
})

describe('LodgingAliasesPanel — the editor needs the alias list', () => {
  // The duplicate check reads the alias list. Opened against an unloaded or
  // failed list it would see no clash and leave Save enabled, and the only
  // warning would be the server's 400 after the click.
  it('waits for the alias list before opening the editor', async () => {
    listLodgingAliases.mockReturnValue(new Promise(() => undefined))
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    expect(screen.queryByLabelText('Cabin string')).not.toBeInTheDocument()
    expect(screen.getAllByText(/Loading/i).length).toBeGreaterThan(0)
  })

  it('says the alias list failed rather than opening an editor that cannot check duplicates', async () => {
    listLodgingAliases.mockRejectedValue(new Error('network'))
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper })

    await user.click(screen.getByRole('button', { name: 'New alias' }))
    await waitFor(() => {
      expect(
        screen.getByText(/cabin-name aliases could not be loaded, so an alias cannot be edited/i)
      ).toBeInTheDocument()
    })
    expect(screen.queryByLabelText('Cabin string')).not.toBeInTheDocument()
  })
})
