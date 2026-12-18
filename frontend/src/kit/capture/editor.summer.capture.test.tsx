// Kit capture 09c (editor): Summer and shared fields. Harnesses follow each component's own test
// (CreateRequestModal, EditableRequestTarget, FeedbackModal, NewScenarioModal, ScenarioEditModal,
// GraphFilterTree, SubjectNoteEditor). The list and request-panel searches are ToolbarSearch
// (captured by plan 06); RequestForm.tsx is deleted.
// SubjectNoteEditor's root container stays module code (INDEX §5 row, decided here): it is the note
// editor's own frame, not a caption or a field face, and a one-off with a single use (R12.2). Its inline
// face is already the kit Card `flat` surface string and its floated face is a popover frame; whether the
// editor adopts Card and a popover frame is C2's call. The popover family's subject-note fixture pins
// the floated root unchanged.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import CreateRequestModal from '../../components/CreateRequestModal'
import { FeedbackModal } from '../../components/FeedbackModal'
import NewScenarioModal from '../../components/NewScenarioModal'
import ScenarioEditModal from '../../components/ScenarioEditModal'
import { captionSites } from './captionSites'
import { expectFixture } from './fixture'

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({ getFullList: vi.fn(() => Promise.resolve([])) })),
    authStore: {
      isValid: true,
      model: { id: 'test-user' },
      onChange: vi.fn(),
      record: { id: 'user-1', name: 'Emma Johnson', email: 'emma@example.com' },
    },
    send: vi.fn(),
  },
  isAuthenticated: vi.fn(() => true),
  getCurrentUser: vi.fn(() => ({ id: 'test-user', email: 'test@example.com' })),
}))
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
vi.mock('../../hooks/useScenario', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useScenario')>()
  return {
    ...actual,
    useScenario: () => ({
      currentScenario: null,
      isProductionMode: true,
      scenarios: [],
      isLoading: false,
      isMutating: false,
      error: null,
      loadScenarios: vi.fn(),
      createScenario: vi.fn(),
      selectScenario: vi.fn(),
      updateScenario: vi.fn(),
      deleteScenario: vi.fn(),
      clearScenario: vi.fn(),
    }),
  }
})
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))
vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
  default: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('../../hooks/useSessionCamperPersons', () => ({
  useSessionCamperPersons: () => ({
    data: [
      { id: 'p1', cm_id: 1000001, first_name: 'Emma', last_name: 'Johnson' },
      { id: 'p2', cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia' },
    ],
    isLoading: false,
    isError: false,
  }),
}))

function withClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('editor capture: summer and shared', () => {
  it('CreateRequestModal.open', () => {
    withClient(<CreateRequestModal sessionId={1000001} year={2026} onClose={vi.fn()} isOpen />)
    expectFixture('editor', 'create-request-modal-open', captionSites(document.body))
  })

  it('FeedbackModal.open', () => {
    withClient(<FeedbackModal isOpen onClose={vi.fn()} />)
    expectFixture('editor', 'feedback-modal-open', captionSites(document.body))
  })

  it('NewScenarioModal.open', () => {
    render(<NewScenarioModal sessionId={1000001} onClose={vi.fn()} onScenarioCreated={vi.fn()} />)
    expectFixture('editor', 'new-scenario-modal-open', captionSites(document.body))
  })

  it('ScenarioEditModal.open', () => {
    render(
      <ScenarioEditModal
        scenario={{ id: 'scenario-a', name: 'Plan A', description: 'first' }}
        onClose={vi.fn()}
        onSave={vi.fn()}
        isOpen
        nonce={1}
      />
    )
    expectFixture('editor', 'scenario-edit-modal-open', captionSites(document.body))
  })
})
