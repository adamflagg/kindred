/**
 * PERSON-RETIRE in Staff Analysis (owner ruling OD-08 = a, "the mix"). The staff rows are a past season's history,
 * built client-side from PocketBase: a counselor CampMinder no longer returns keeps the row (no count moves) and
 * carries the stamp, so the table and the cell tooltip wear the kit's mark. Fictional names only.
 */
import { render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BunkCellTooltip } from '../components/metrics/BunkStaffTooltip'
import { createWrapper } from '../test/testUtils'

const lists: Record<string, unknown[]> = {}
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () => Promise.resolve(lists[name] ?? []),
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))

import { useBunkStaff, type BunkStaffInfo } from './useBunkStaff'
import { buildStaffRetentionData } from './useStaffRetentionData'

const STAMP = '2026-11-03 18:00:00.000Z'
const WORDS = 'No longer in CampMinder since Nov 3, 2026'

const person = (id: string, cmId: number, first: string, last: string, retired = '') => ({
  id,
  cm_id: cmId,
  first_name: first,
  last_name: last,
  preferred_name: '',
  retired_at: retired,
})

beforeEach(() => {
  lists['staff'] = [
    {
      person: 'p1',
      status: 'active',
      expand: { person: person('p1', 2000001, 'Emma', 'Johnson') },
    },
    {
      person: 'p2',
      status: 'active',
      expand: { person: person('p2', 2000002, 'Liam', 'Garcia', STAMP) },
    },
  ]
  lists['camp_sessions'] = []
  lists['bunk_assignments'] = ['p1', 'p2'].map((p) => ({
    person: p,
    expand: { session: { name: 'Session 2', session_type: 'main' }, bunk: { name: 'B-3' } },
  }))
})

describe('useBunkStaff: a counselor CampMinder no longer returns (OD-08)', () => {
  it('keeps the counselor and carries the stamp; a live counselor carries none', async () => {
    const { result } = renderHook(() => useBunkStaff(2025), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const staff = result.current.data?.get('Session 2|B-3') ?? []
    expect(staff.map((s) => s.name)).toEqual(['Emma Johnson', 'Liam Garcia'])
    expect(staff.find((s) => s.name === 'Liam Garcia')?.retiredAt).toBe(STAMP)
    expect(staff.find((s) => s.name === 'Emma Johnson')).not.toHaveProperty('retiredAt')
  })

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
