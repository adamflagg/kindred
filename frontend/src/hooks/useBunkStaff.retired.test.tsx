/**
 * PERSON-RETIRE in Staff Analysis (owner ruling OD-08 = a, "the mix"). The staff rows are a past season's history,
 * joined client-side: a counselor CampMinder no longer returns keeps the row (no count moves) and
 * carries the stamp, so the table and the cell tooltip wear the kit's mark. Fictional names only.
 */
import { render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BunkCellTooltip } from '../components/metrics/BunkStaffTooltip'
import { createWrapper } from '../test/testUtils'

const fetchWithAuth = vi.fn()
vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthLoading: false }),
}))

import { useBunkStaff, type BunkStaffInfo } from './useBunkStaff'
import { buildStaffRetentionData } from './useStaffRetentionData'

const STAMP = '2026-11-03 18:00:00.000Z'
const WORDS = 'Not in CM since Nov 3, 2026'

beforeEach(() => {
  fetchWithAuth.mockReset()
  fetchWithAuth.mockResolvedValue(
    Response.json({
      year: 2025,
      cabins: [
        {
          session: 'Session 2',
          bunk: 'B-3',
          staff: [
            { person_id: 2000001, name: 'Emma Johnson', status: 'dismissed' },
            { person_id: 2000002, name: 'Liam Garcia', retired_at: STAMP },
          ],
        },
      ],
    })
  )
})

describe('useBunkStaff', () => {
  const read = (year = 2025) =>
    renderHook(() => useBunkStaff(year), { wrapper: createWrapper() }).result

  it('asks the server for the season, which answers a holder of Staff retention too', async () => {
    const result = read()
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(fetchWithAuth).toHaveBeenCalledExactlyOnceWith('/api/metrics/bunk-staff?year=2025')
  })

  it('keeps the counselor and carries the stamp; a live counselor carries none', async () => {
    const result = read()
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.get('Session 2|B-3')).toEqual([
      { personId: '2000001', name: 'Emma Johnson', status: 'dismissed' },
      { personId: '2000002', name: 'Liam Garcia', retiredAt: STAMP },
    ])
  })

  it('says why a refused read failed', async () => {
    fetchWithAuth.mockResolvedValue(Response.json({ detail: 'Not yours' }, { status: 403 }))
    const result = read()
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error?.message).toBe('Not yours')
  })

  it('asks nothing without a season', () => {
    read(0)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})

describe('a counselor CampMinder no longer returns (OD-08)', () => {
  it('carries the stamp onto the staff row, and the row still counts', () => {
    const bunkStaff = new Map<string, BunkStaffInfo[]>([
      ['Session 2|B-3', [{ name: 'Liam Garcia', personId: '2000002', retiredAt: STAMP }]],
    ])
    const { staffRows } = buildStaffRetentionData(bunkStaff, [
      { session: 'Session 2', bunk: 'B-3', base_count: 10, returned_count: 6, retention_rate: 0.6 },
    ] as Parameters<typeof buildStaffRetentionData>[1])
    expect(staffRows).toHaveLength(1)
    expect(staffRows[0]?.retiredAt).toBe(STAMP)
    expect(staffRows[0]?.totalBaseCount).toBe(10)
  })

  it('marks the counselor in the cell tooltip’s staff list', () => {
    render(
      <BunkCellTooltip
        bunkName="B-3"
        retention={{ returnedCount: 6, baseCount: 10, rate: 0.6 }}
        staff={[
          { name: 'Emma Johnson', personId: '2000001' },
          { name: 'Liam Garcia', personId: '2000002', retiredAt: STAMP },
        ]}
        isVisible
        position={{ x: 0, y: 0 }}
      />
    )
    const mark = screen.getByTestId('retired-mark')
    expect(mark).toHaveTextContent(WORDS)
    expect(within(mark.closest('li') as HTMLElement).getByText('Liam Garcia')).toBeInTheDocument()
  })
})
