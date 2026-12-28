/**
 * The cabin-weekend chip's stats-bar entry point (Home 1, kindred#2648 UI
 * half) — owns the modal's open state, exactly like `PushWriteInsEntry` owns
 * `PushWriteInsModal`'s.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import type { SessionAttributionQueueItem } from '../../hooks/useSessionAttributionQueue'
import type { RosterPartyRow } from '../../types/lodging'

const useSessionAttributionQueue = vi.fn()

vi.mock('../../hooks/useSessionAttributionQueue', () => ({
  // Args FORWARDED, not swallowed: what this entry asks the hook for is part
  // of its contract — see the evidence test at the bottom of this file.
  useSessionAttributionQueue: (...args: unknown[]) => useSessionAttributionQueue(...args),
}))

import { CabinWeekendEntry } from './CabinWeekendEntry'

function itemFixture(over: Partial<SessionAttributionQueueItem> = {}): SessionAttributionQueueItem {
  return {
    id: 'q1',
    rawValue: 'Ridge I',
    sourceField: 'Family Camp Cabin',
    householdCmId: 2000001,
    personCmId: 0,
    occurrences: 3,
    firstSeen: '2026-08-18 00:00:00.000Z',
    lastSeen: '2026-08-23 00:00:00.000Z',
    resolvedUnitNames: [],
    candidates: [{ sessionCmId: 940000010, short: 'FC2', dateRange: '', isSuggested: true }],
    isStale: false,
    ...over,
  }
}

function renderEntry(props: Partial<ComponentProps<typeof CabinWeekendEntry>> = {}) {
  return render(
    <MemoryRouter>
      <CabinWeekendEntry sessionCmId={940000010} weekendLabel="FC2" canManage {...props} />
    </MemoryRouter>
  )
}

describe('CabinWeekendEntry', () => {
  it('renders nothing when no weekend is selected', () => {
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [itemFixture()],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    const { container } = renderEntry({ sessionCmId: 0 })
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing for a user without bunking.manage', () => {
    // The confirm write is gated server-side by the collection's existing
    // bunking.manage rule (kindred#2648's backend contract — no new
    // permission), but the AFFORDANCE follows the same RBAC placement as
    // every other write control on this board (CLAUDE.md §4).
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [itemFixture()],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    const { container } = renderEntry({ canManage: false })
    expect(container).toBeEmptyDOMElement()
  })

  it('counts only rows relevant to the selected weekend', () => {
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [
        itemFixture({
          id: 'q1',
          candidates: [{ sessionCmId: 940000010, short: 'FC2', dateRange: '', isSuggested: true }],
        }),
        itemFixture({
          id: 'q2',
          candidates: [{ sessionCmId: 940000024, short: 'RSC', dateRange: '', isSuggested: true }],
        }),
      ],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    renderEntry()
    expect(screen.getByRole('button', { name: /1 cabin needs a weekend/i })).toBeInTheDocument()
  })

  it('excludes stale rows from the count', () => {
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [itemFixture({ id: 'q1', isStale: true })],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    const { container } = renderEntry()
    expect(container).toBeEmptyDOMElement()
  })

  it('opens the modal when the chip is clicked', async () => {
    const user = userEvent.setup()
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [itemFixture()],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    renderEntry()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /needs? a weekend/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('threads its roster and family-open handler into the modal (kindred#2650)', async () => {
    // The chip itself has no roster data of its own — `WeekendRosterPage`
    // has it in hand and hands it straight through, unchanged, so the modal
    // can resolve a family name and hand the FULL party to `onOpenFamily` on
    // click. `CabinWeekendModal.test.tsx` covers the resolution/click
    // behaviour itself; this only proves the wiring reaches it.
    const onOpenFamily = vi.fn()
    const user = userEvent.setup()
    const party: RosterPartyRow = {
      grain: 'household',
      household_cm_id: 2000001,
      display_name: 'Johnson',
      // The server-derived family name (kindred#3007).
      family_name: 'The Johnson Family',
      children: [
        { person_cm_id: 9001, display_name: 'Riley Johnson', last_name: 'Johnson', age: 8 },
      ],
    }
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [itemFixture()],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    renderEntry({ parties: [party], onOpenFamily })

    await user.click(screen.getByRole('button', { name: /needs? a weekend/i }))
    await user.click(screen.getByRole('button', { name: 'The Johnson Family' }))

    expect(onOpenFamily).toHaveBeenCalledWith(party)
  })

  /**
   * THE CHIP DRAWS A COUNT, NEVER A VERDICT, so it must not pay for the
   * occupancy evidence. That query is deliberately uncached and refetches on
   * every window focus, and this entry is mounted on the board for the whole
   * session — leaving it on would re-read every candidate weekend's board on
   * each alt-tab back for a value nothing here renders. The hook runs before
   * the `canManage` guard too, so a viewer without `bunking.manage` would be
   * spending a guaranteed 403 against a chip they cannot see.
   */
  it('asks for no occupancy evidence — the chip renders a count, not a verdict', () => {
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [itemFixture()],
      items: [itemFixture()],
      confirm: vi.fn(),
      isConfirming: false,
    })
    // ⚠️ THE ENTRY'S OWN CALL, NOT `toHaveBeenCalledWith`. This file uses the
    // real `CabinWeekendModal`, which asks the same hook for
    // `{ evidence: isOpen }` — `false` while shut. A "was it ever called with
    // false" assertion therefore passes on the CHILD's call even when this
    // entry asks for true, which is how it survived its own mutation check.
    // There is no `clearAllMocks` in this file either, so the history spans
    // every test above; clear it here and read the first call, which is the
    // parent's (React renders it before the child).
    useSessionAttributionQueue.mockClear()
    renderEntry()
    expect(useSessionAttributionQueue.mock.calls[0]).toEqual([{ evidence: false }])
  })

  it('asks for none even when the user cannot manage lodging and nothing renders', () => {
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    // Nothing renders at all here, so no child call can mask the entry's own.
    useSessionAttributionQueue.mockClear()
    renderEntry({ canManage: false })
    expect(useSessionAttributionQueue.mock.calls).toEqual([[{ evidence: false }]])
  })
})
