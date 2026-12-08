/**
 * NG-02: the shared enrollment hook skips attendee rows the sync retired; a retired row reads as deleted.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'

const mockPersons = vi.fn()
const mockAttendees = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: name === 'attendees' ? mockAttendees : mockPersons,
    }),
  },
}))
vi.mock('./useCurrentYear', () => ({ useYear: () => 2025 }))

import { useCamperEnrollment } from './useCamperEnrollment'

beforeEach(() => {
  mockPersons.mockReset()
  mockAttendees.mockReset()
  mockPersons.mockResolvedValue([{ id: 'p1', cm_id: 1000001, first_name: 'Olivia' }])
  mockAttendees.mockResolvedValue([])
})

describe('useCamperEnrollment (shared hook)', () => {
  it('skips retired attendee rows', async () => {
    renderHook(() => useCamperEnrollment(1000001), { wrapper: createWrapper() })
    await waitFor(() => expect(mockAttendees).toHaveBeenCalled())
    const arg = mockAttendees.mock.calls[0]?.[0] as { filter: string }
    expect(arg.filter).toContain('&& retired_at = ""')
  })
})
