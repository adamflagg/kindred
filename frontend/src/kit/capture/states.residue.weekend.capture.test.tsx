// Capture proof for family `state` (07b fix wave, commit A2): Family Camp board lines the first
// re-inventory missed (empty registry board, nothing-to-push report and result). Written on the
// unmigrated code. Mocks follow components/weekend/PushWriteInsModal.test.tsx and LodgingBoard.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { LodgingBoard } from '../../components/weekend/LodgingBoard'
import { PushWriteInsModal } from '../../components/weekend/PushWriteInsModal'
import type { PushPreview } from '../../services/lodgingApi'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const api = vi.hoisted(() => ({ fetchWithAuth: vi.fn(), executeWriteInPush: vi.fn() }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: api.fetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../services/lodgingApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/lodgingApi')>()
  return {
    ...actual,
    executeWriteInPush: (...args: unknown[]) => api.executeWriteInPush(...args) as unknown,
  }
})
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../hooks/camper/useCamperJourneyWithCurrentYear', () => ({
  useCamperJourneyWithCurrentYear: () => ({
    history: [],
    counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
    isLoading: false,
    error: null,
  }),
}))

const PREVIEW: PushPreview = {
  year: 2026,
  session_cm_id: 1309001,
  scenario: 'scn_1',
  digest: 'd'.repeat(64),
  buildings: [],
}

function ok(body: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) }
}

function withClient({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/weekend/fc1/housing']}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

function renderModal(preview: PushPreview) {
  api.fetchWithAuth.mockResolvedValue(ok(preview))
  render(
    <PushWriteInsModal
      year={2026}
      sessionCmId={1309001}
      scenario="scn_1"
      isOpen={true}
      onClose={() => undefined}
    />,
    { wrapper: withClient }
  )
}

describe('state capture (07b residue): Family Camp board lines', () => {
  it('LodgingBoard empty registry is unchanged', () => {
    render(<LodgingBoard parties={[]} units={[]} year={2026} />, { wrapper: withClient })
    expectFixture(
      'state',
      'lodging-board-empty-registry',
      normalisedOuterHtml(screen.getByText(/No lodging units in the registry yet/))
    )
  })

  it('PushWriteInsModal nothing to push report is unchanged', async () => {
    renderModal(PREVIEW)
    const el = await screen.findByText(/already match CampMinder/, undefined, CAPTURE_WAIT)
    expectFixture('state', 'push-write-ins-modal-nothing-to-push', normalisedOuterHtml(el))
  })

  it('PushWriteInsModal no-op result is unchanged', async () => {
    const user = userEvent.setup()
    api.executeWriteInPush.mockResolvedValue({
      push_id: '',
      added: 0,
      removed: 0,
      replaced: 0,
      kept: 0,
      matched: 0,
      no_op: true,
    })
    renderModal({
      ...PREVIEW,
      buildings: [
        {
          key: 'yurt-5',
          label: 'Yurt 5',
          cls: 'add',
          live: [],
          draft: [
            {
              unit_id: 'u-yurt-5',
              unit_code: 'yurt-5',
              unit_name: 'yurt-5',
              occupant_name: 'Kitchen crew',
              note: '',
              party_size: null,
              sleeps: null,
            },
          ],
        },
      ],
    })
    await user.click(await screen.findByRole('button', { name: /push 1 write-in/i }, CAPTURE_WAIT))
    const el = await screen.findByText(
      /Nothing to push — every write-in already matches/,
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'push-write-ins-modal-no-op', normalisedOuterHtml(el))
  })
})
