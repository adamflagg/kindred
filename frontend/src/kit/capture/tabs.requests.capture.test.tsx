// Commit A for plan 01, RequestReviewPanel: the status and type filter chips, pinned on the unmigrated code.
// Mocks follow components/RequestReviewPanel.test.tsx. The "Status:" and "Type:" label rows are plan 06's, so the
// fixtures hold the chips only.
import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import RequestReviewPanel from '../../components/RequestReviewPanel'
import { render } from '../../test/testUtils'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getFullList: vi.fn().mockResolvedValue([]),
      getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
    })),
    authStore: { isValid: true, token: 'mock-token', model: { id: 'admin' } },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user', email: 'test@example.com' }, isLoading: false }),
}))

function chips(row: Element): string {
  const host = document.createElement('div')
  for (const button of Array.from(row.querySelectorAll('button'))) {
    host.appendChild(button.cloneNode(true))
  }
  return normalisedHtml(host)
}

describe('plan 01 capture: RequestReviewPanel', () => {
  it('switch: the status chips and the type chips', async () => {
    render(<RequestReviewPanel sessionId={1001} year={2025} />)
    const pending = await waitFor(
      () => screen.getByRole('button', { name: /pending/ }),
      CAPTURE_WAIT
    )
    const statusRow = pending.parentElement!
    const typeRow = screen.getByText('Type:').parentElement!
    expect(typeRow).not.toBe(statusRow)
    expect(statusRow.querySelectorAll('button')).toHaveLength(3)
    expect(typeRow.querySelectorAll('button').length).toBeGreaterThan(0)
    expectFixture('switch', 'request-status', chips(statusRow))
    expectFixture('switch', 'request-type', chips(typeRow))
  })
})
