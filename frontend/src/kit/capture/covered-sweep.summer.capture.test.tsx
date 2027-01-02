// Capture proof for family `button` (12a, commit A): Summer dialogs, uploads and pages that draw a
// named button vocabulary (btn-primary / btn-secondary / btn-ghost). Each fixture is the face only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import BunkRequestsUpload from '../../components/BunkRequestsUpload'
import BunkSwapModal from '../../components/BunkSwapModal'
import CreateRequestModal from '../../components/CreateRequestModal'
import { FeedbackModal } from '../../components/FeedbackModal'
import ClearAssignmentsDialog from '../../components/session/ClearAssignmentsDialog'
import PermissionDeniedPage from '../../pages/PermissionDeniedPage'
import type { BunkWithCampers } from '../../types/app-types'
import { expectFixture } from './fixture'
import { snip } from './snip'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getFullList: vi.fn(() => Promise.resolve([])),
      create: vi.fn(() => Promise.resolve({})),
    })),
    authStore: {
      isValid: true,
      model: { id: 'test-user' },
      record: { id: 'user-1', name: 'Emma Johnson', email: 'emma@example.com' },
      onChange: vi.fn(),
    },
    send: vi.fn(),
  },
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../services/sync', () => ({ syncService: { uploadBunkRequestsCSV: vi.fn() } }))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Emma Johnson', email: 'emma@example.com' },
    isAuthenticated: true,
    isLoading: false,
  }),
}))
vi.mock('../../hooks/useDeployedVersions', () => ({
  useDeployedVersions: () => ({ frontend: 'v6.4.0-240-gaaaaaaa', newest: 'v6.4.0-240-gaaaaaaa' }),
}))

const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{ui}</MemoryRouter>
  </QueryClientProvider>
)
const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))
const byText = (text: string, sel = 'button') =>
  q(sel).filter((el) => el.textContent.trim() === text)

function makeBunk(overrides: Partial<BunkWithCampers>): BunkWithCampers {
  return {
    id: 'bunk-x',
    cm_id: 1001,
    name: 'G-9',
    gender: 'F',
    is_active: true,
    sort_order: 0,
    year: 2026,
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    collectionId: 'bunks',
    collectionName: 'bunks',
    campers: [],
    occupancy: 0,
    utilization: 0,
    ...overrides,
  } as BunkWithCampers
}

describe('button capture 12a: Summer dialogs and pages', () => {
  it('components/BunkSwapModal.tsx:53 close icon (btn-ghost p-1)', () => {
    render(
      <BunkSwapModal
        source={makeBunk({ id: 'g9', name: 'G-9' })}
        allBunks={[]}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
    expectFixture('button', 'bunk-swap-modal-53', snip(q('button[aria-label="Close"]')))
  })

  it('components/session/ClearAssignmentsDialog.tsx:24 cancel (btn-ghost px-4 py-2)', () => {
    render(<ClearAssignmentsDialog isOpen onClose={vi.fn()} onConfirm={vi.fn()} />)
    expectFixture('button', 'clear-assignments-dialog-24', snip(byText('Cancel')))
  })

  it('pages/PermissionDeniedPage.tsx:16 go back (btn-primary flex items-center gap-2)', () => {
    render(
      <MemoryRouter>
        <PermissionDeniedPage />
      </MemoryRouter>
    )
    expectFixture('button', 'permission-denied-page-16', snip(byText('Go Back')))
  })

  it('components/CreateRequestModal.tsx:179,:182 cancel and create', () => {
    render(wrap(<CreateRequestModal sessionId={1000001} year={2026} onClose={vi.fn()} />))
    expectFixture(
      'button',
      'create-request-modal-179',
      snip([
        ...byText('Cancel'),
        ...byText('Add a request').filter((el) => el.tagName === 'BUTTON'),
      ])
    )
  })

  it('components/FeedbackModal.tsx:213 submit (btn-primary w-full disabled:*)', () => {
    render(wrap(<FeedbackModal isOpen onClose={vi.fn()} />))
    expectFixture('button', 'feedback-modal-213', snip(q('button.bg-forest-700')))
  })

  it('components/BunkRequestsUpload.tsx:117 trigger, in the season bar and on the kit', () => {
    const { unmount } = render(wrap(<BunkRequestsUpload look="seasonBar" />))
    const seasonBar = snip(q('button[title="Camper report: API Bunking Info"]'))
    unmount()
    render(wrap(<BunkRequestsUpload />))
    expectFixture(
      'button',
      'bunk-requests-upload-117',
      `${seasonBar}\n${snip(q('button[title="Camper report: API Bunking Info"]'))}`
    )
  })

  it('components/BunkRequestsUpload.tsx:184,:197 modal cancel and confirm', () => {
    render(wrap(<BunkRequestsUpload />))
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['name,target\nEmma,Liam'], 'test.csv', { type: 'text/csv' })
    fireEvent.change(input, { target: { files: [file] } })
    expectFixture(
      'button',
      'bunk-requests-upload-184',
      snip([
        ...q('[data-kit-dialog] button.bg-card'),
        ...q('[data-kit-dialog] button.bg-forest-700'),
      ])
    )
  })
})
