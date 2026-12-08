/**
 * OD-52 (owner ruling 2026-12-08): an Adult Reg adult on their family's card
 * whose CampMinder cabin is not the family's cabin at that weekend. Staff see
 * it here and dismiss it once sorted out in CampMinder. The only action is a
 * dismissal: nothing here writes a placement.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../../hooks/useCurrentYear'
import { queryKeys } from '../../../utils/queryKeys'

const listCabinConflicts = vi.fn()
const dismissCabinConflict = vi.fn()

vi.mock('../../../services/lodgingCrud', () => ({
  listCabinConflicts: (...args: unknown[]) => listCabinConflicts(...args),
  dismissCabinConflict: (...args: unknown[]) => dismissCabinConflict(...args),
}))

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

import { CabinConflictQueue } from './CabinConflictQueue'

const ROW = {
  id: 'c1',
  rawValue: 'Cabin B',
  personCmId: 1000002,
  adultName: 'Samuel Johnson',
  weekends: [{ sessionCmId: 1000101, name: 'Family Camp 3', sessionType: 'family' }],
}

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  listCabinConflicts.mockReset().mockResolvedValue([ROW])
  dismissCabinConflict.mockReset().mockResolvedValue({ id: 'c1' })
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

describe('CabinConflictQueue', () => {
  it('says plainly which adult and which weekend, with their CampMinder cabin', async () => {
    render(<CabinConflictQueue />, { wrapper })

    expect(
      await screen.findByText(
        'CampMinder has a different cabin for Samuel Johnson than for their family at Family Camp 3.'
      )
    ).toBeInTheDocument()
    expect(screen.getByText('Cabin B')).toBeInTheDocument()
    expect(listCabinConflicts).toHaveBeenCalledWith(2026)
  })

  it('names a weekend list and falls back when a name is missing', async () => {
    listCabinConflicts.mockResolvedValue([
      {
        ...ROW,
        adultName: '',
        weekends: [
          { sessionCmId: 1000101, name: 'Family Camp 1', sessionType: 'family' },
          { sessionCmId: 1000103, name: '', sessionType: '' },
        ],
      },
    ])
    render(<CabinConflictQueue />, { wrapper })

    expect(
      await screen.findByText(
        'CampMinder has a different cabin for person 1000002 than for their family at Family Camp 1 and session 1000103.'
      )
    ).toBeInTheDocument()
  })

  it('dismisses a row and refreshes the queue', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    render(<CabinConflictQueue />, { wrapper })

    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))

    await waitFor(() => {
      expect(dismissCabinConflict).toHaveBeenCalledWith('c1')
    })
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: queryKeys.lodgingIngestIssuesPrefix(),
      })
    })
  })

  it('says so when nothing is waiting', async () => {
    listCabinConflicts.mockResolvedValue([])
    render(<CabinConflictQueue />, { wrapper })

    expect(await screen.findByText('No cabin conflicts.')).toBeInTheDocument()
  })
})
