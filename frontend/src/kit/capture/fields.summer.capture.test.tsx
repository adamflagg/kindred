// Kit capture 09b (field): Summer and shared fields. Harnesses follow each component's own test
// (CreateRequestModal, EditableRequestTarget, FeedbackModal, NewScenarioModal, ScenarioEditModal,
// GraphFilterTree, SubjectNoteEditor). The list and request-panel searches are ToolbarSearch
// (captured by plan 06); RequestForm.tsx is deleted.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import CreateRequestModal from '../../components/CreateRequestModal'
import EditableRequestTarget from '../../components/EditableRequestTarget'
import { FeedbackModal } from '../../components/FeedbackModal'
import GraphFilterTree from '../../components/graph/filter/GraphFilterTree'
import NewScenarioModal from '../../components/NewScenarioModal'
import { SubjectNoteEditor } from '../../components/notes/SubjectNoteEditor'
import type { EditorTarget } from '../../components/notes/subjectNotesContext'
import { useSubjectNoteEditor } from '../../components/notes/useSubjectNoteEditor'
import ScenarioEditModal from '../../components/ScenarioEditModal'
import { HOUSEHOLD, noteRow, scopeValue } from '../../test/notesScope'
import { fieldSites } from './fieldSites'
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

function target(overrides: Partial<EditorTarget> = {}): EditorTarget {
  return {
    subject: HOUSEHOLD,
    label: 'Johnson',
    surface: 'popover',
    anchorEl: null,
    scenarioId: '',
    ...overrides,
  }
}

function NoteHarness({
  rows,
  editorTarget,
}: {
  rows: Array<ReturnType<typeof noteRow>>
  editorTarget: EditorTarget
}) {
  const scope = scopeValue(rows, { scenarioName: 'Draft A', scenarioId: editorTarget.scenarioId })
  const model = useSubjectNoteEditor(scope, editorTarget)
  return <SubjectNoteEditor model={model} framed />
}

describe('field capture: summer and shared', () => {
  it('CreateRequestModal.open', () => {
    withClient(<CreateRequestModal sessionId={1000001} year={2026} onClose={vi.fn()} isOpen />)
    expectFixture(
      'field',
      'create-request-modal-open',
      fieldSites(document.body, { withParent: true })
    )
  })

  it('EditableRequestTarget.editing', () => {
    withClient(
      <EditableRequestTarget
        requestType="bunk_with"
        sessionId={1000001}
        year={2025}
        requesterCmId={99999}
        onChange={vi.fn()}
        requestedPersonName="Emma Johnson"
      />
    )
    fireEvent.click(screen.getByRole('button'))
    expectFixture('field', 'editable-request-target-editing', fieldSites(document.body))
  })

  it('FeedbackModal.open', () => {
    withClient(<FeedbackModal isOpen onClose={vi.fn()} />)
    expectFixture('field', 'feedback-modal-open', fieldSites(document.body))
  })

  it('GraphFilterTree.default', () => {
    const { container } = render(
      <GraphFilterTree
        selectedUnits={[]}
        selectedBunks={[]}
        allBunks={[
          { cmId: 1, name: 'B-3' },
          { cmId: 2, name: 'G-3' },
        ]}
        onAddUnit={vi.fn()}
        onRemoveUnit={vi.fn()}
        onAddBunk={vi.fn()}
        onRemoveBunk={vi.fn()}
        onClear={vi.fn()}
      />
    )
    expectFixture('field', 'graph-filter-tree-default', fieldSites(container))
  })

  it('NewScenarioModal.open', () => {
    render(<NewScenarioModal sessionId={1000001} onClose={vi.fn()} onScenarioCreated={vi.fn()} />)
    expectFixture('field', 'new-scenario-modal-open', fieldSites(document.body))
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
    expectFixture('field', 'scenario-edit-modal-open', fieldSites(document.body))
  })

  it('SubjectNoteEditor.saved', () => {
    const { container } = render(<NoteHarness rows={[]} editorTarget={target()} />)
    expectFixture('field', 'subject-note-editor-saved', fieldSites(container))
  })

  it('SubjectNoteEditor.plan', () => {
    const { container } = render(
      <NoteHarness
        rows={[noteRow(HOUSEHOLD, 'Same'), noteRow(HOUSEHOLD, 'Try Pine', 'scnA')]}
        editorTarget={target({ scenarioId: 'scnA' })}
      />
    )
    expectFixture('field', 'subject-note-editor-plan', fieldSites(container))
  })
})
