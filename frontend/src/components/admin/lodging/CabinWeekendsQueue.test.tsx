/**
 * The cabin-weekend attribution queue's admin tab — Home 2 in the approved
 * design (kindred#2648 UI half), the always-accessible surface. Stale rows
 * are hidden by default with a toggle to reveal them.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { SessionAttributionQueueItem } from '../../../hooks/useSessionAttributionQueue'

const useSessionAttributionQueue = vi.fn()

vi.mock('../../../hooks/useSessionAttributionQueue', () => ({
  useSessionAttributionQueue: () => useSessionAttributionQueue(),
}))

import { CabinWeekendsQueue } from './CabinWeekendsQueue'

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
    resolvedUnitNames: ['Ridge I'],
    candidates: [
      { sessionCmId: 940000010, short: 'FC2', dateRange: '', isSuggested: true },
      { sessionCmId: 940000012, short: 'FC6', dateRange: '', isSuggested: false },
    ],
    isStale: false,
    ...over,
  }
}

function baseHookResult(items: SessionAttributionQueueItem[]) {
  return {
    isLoading: false,
    error: null,
    data: items,
    items,
    confirm: vi.fn(),
    isConfirming: false,
  }
}

describe('CabinWeekendsQueue', () => {
  it('shows loading state before the queue settles', () => {
    useSessionAttributionQueue.mockReturnValue({
      isLoading: true,
      error: null,
      data: undefined,
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    render(<CabinWeekendsQueue />)
    expect(screen.getByText(/Loading/i)).toBeInTheDocument()
  })

  it('says the queue is clean when nothing is waiting', () => {
    useSessionAttributionQueue.mockReturnValue(baseHookResult([]))
    render(<CabinWeekendsQueue />)
    expect(screen.getByText(/no cabins are waiting/i)).toBeInTheDocument()
  })

  it('renders one row per current (non-stale) item', () => {
    useSessionAttributionQueue.mockReturnValue(
      baseHookResult([
        itemFixture({ id: 'q1', rawValue: 'Ridge I', resolvedUnitNames: [] }),
        itemFixture({ id: 'q2', rawValue: 'River C', resolvedUnitNames: [] }),
      ])
    )
    render(<CabinWeekendsQueue />)
    expect(screen.getByText('Ridge I')).toBeInTheDocument()
    expect(screen.getByText('River C')).toBeInTheDocument()
  })

  it('hides stale rows by default', () => {
    useSessionAttributionQueue.mockReturnValue(
      baseHookResult([
        itemFixture({ id: 'q1', rawValue: 'Ridge I', resolvedUnitNames: [], isStale: false }),
        itemFixture({ id: 'q9', rawValue: 'Tuolumne 2', resolvedUnitNames: [], isStale: true }),
      ])
    )
    render(<CabinWeekendsQueue />)
    expect(screen.getByText('Ridge I')).toBeInTheDocument()
    expect(screen.queryByText('Tuolumne 2')).not.toBeInTheDocument()
  })

  it('reveals stale rows once the toggle is clicked', async () => {
    const user = userEvent.setup()
    useSessionAttributionQueue.mockReturnValue(
      baseHookResult([
        itemFixture({ id: 'q1', rawValue: 'Ridge I', resolvedUnitNames: [], isStale: false }),
        itemFixture({ id: 'q9', rawValue: 'Tuolumne 2', resolvedUnitNames: [], isStale: true }),
      ])
    )
    render(<CabinWeekendsQueue />)

    await user.click(screen.getByRole('button', { name: /show.*outdated/i }))

    expect(screen.getByText('Tuolumne 2')).toBeInTheDocument()
  })

  it('offers no stale toggle at all when nothing is stale', () => {
    useSessionAttributionQueue.mockReturnValue(baseHookResult([itemFixture()]))
    render(<CabinWeekendsQueue />)
    expect(screen.queryByRole('button', { name: /outdated/i })).not.toBeInTheDocument()
  })

  it('confirms the item that owns the clicked button, for the clicked weekend', async () => {
    const confirm = vi.fn()
    const user = userEvent.setup()
    const item = itemFixture()
    useSessionAttributionQueue.mockReturnValue({ ...baseHookResult([item]), confirm })
    render(<CabinWeekendsQueue />)

    await user.click(screen.getByRole('button', { name: /This is FC2/ }))

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith(item, 940000010)
  })

  describe('the family name (kindred#3007)', () => {
    it("shows the item's own family name instead of its raw household id", () => {
      useSessionAttributionQueue.mockReturnValue(
        baseHookResult([itemFixture({ familyName: 'The Johnson Family' })])
      )

      render(<CabinWeekendsQueue />)

      expect(screen.getByText(/The Johnson Family/)).toBeInTheDocument()
      expect(screen.queryByText(/2000001/)).not.toBeInTheDocument()
    })

    it('falls back to the raw household id when the server named nobody', () => {
      useSessionAttributionQueue.mockReturnValue(baseHookResult([itemFixture()]))

      render(<CabinWeekendsQueue />)

      expect(screen.getByText(/2000001/)).toBeInTheDocument()
    })

    it('offers no click target — the admin tab has no roster party to hand FamilyDetailsPanel', () => {
      useSessionAttributionQueue.mockReturnValue(
        baseHookResult([itemFixture({ familyName: 'The Johnson Family' })])
      )

      render(<CabinWeekendsQueue />)

      expect(screen.queryByRole('button', { name: 'The Johnson Family' })).not.toBeInTheDocument()
    })
  })
})
