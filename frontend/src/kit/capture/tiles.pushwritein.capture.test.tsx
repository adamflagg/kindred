// Kit capture 02a (tiles): PushWriteInsModal's report and result tiles, under the modal test's mocks.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, it, vi } from 'vitest'

import { PushWriteInsModal } from '../../components/weekend/PushWriteInsModal'
import type { PushPreview, PushResult, PushRowPayload } from '../../services/lodgingApi'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

const mockExecuteWriteInPush = vi.fn()
vi.mock('../../services/lodgingApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/lodgingApi')>()
  return {
    ...actual,
    executeWriteInPush: (...args: unknown[]) => mockExecuteWriteInPush(...args) as unknown,
    unpushWriteIns: vi.fn(),
  }
})

function row(unitCode: string, occupantName: string): PushRowPayload {
  return {
    unit_id: `u-${unitCode}`,
    unit_code: unitCode,
    unit_name: unitCode,
    occupant_name: occupantName,
    note: '',
    party_size: null,
    sleeps: null,
  }
}

const PREVIEW: PushPreview = {
  year: 2026,
  session_cm_id: 1309001,
  scenario: 'scn_1',
  digest: 'd'.repeat(64),
  buildings: [
    {
      key: 'yurt-5',
      label: 'Yurt 5',
      cls: 'add',
      live: [],
      draft: [row('yurt-5', 'Kitchen crew')],
    },
    {
      key: 'cedar-9',
      label: 'Cedar 9',
      cls: 'conflict',
      live: [row('cedar-9', 'G. Whitfield')],
      draft: [row('cedar-9', 'H. Osei')],
    },
  ],
}

const PUSH_RESULT: PushResult = {
  push_id: 'push_123',
  added: 3,
  removed: 1,
  replaced: 2,
  kept: 4,
  matched: 5,
  no_op: false,
}

function renderModal(preview: PushPreview) {
  mockFetchWithAuth.mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve(preview),
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <PushWriteInsModal
        year={2026}
        sessionCmId={1309001}
        scenario="scn_1"
        isOpen={true}
        onClose={() => undefined}
      />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  mockFetchWithAuth.mockReset()
  mockExecuteWriteInPush.mockReset()
})

describe('push write-ins capture', () => {
  it('push-report', async () => {
    renderModal(PREVIEW)
    const grid = (await screen.findByText('Will add', undefined, CAPTURE_WAIT)).closest('.grid')
    if (!grid) throw new Error('report tiles not found')
    expectFixture('tile', 'push-report', normalisedOuterHtml(grid))
  })

  it('push-result', async () => {
    mockExecuteWriteInPush.mockResolvedValue(PUSH_RESULT)
    renderModal({ ...PREVIEW, buildings: PREVIEW.buildings.filter((b) => b.cls === 'add') })
    fireEvent.click(await screen.findByRole('button', { name: /push 1 write-in/i }, CAPTURE_WAIT))
    const grid = (await screen.findByText('Added', undefined, CAPTURE_WAIT)).closest('.grid')
    if (!grid) throw new Error('result tiles not found')
    expectFixture('tile', 'push-result', normalisedOuterHtml(grid))
  })
})
