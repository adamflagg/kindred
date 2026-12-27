// Capture proof for family `button`/`csv` (12a, commit A): Summer lists, login and debug screens.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import AllCampersView from '../../components/AllCampersView'
import CampersView from '../../components/CampersView'
import { ParseAnalysisDetail } from '../../components/debug/ParseAnalysisDetail'
import { ParseAnalysisFilters } from '../../components/debug/ParseAnalysisFilters'
import { PromptEditorTab } from '../../components/debug/PromptEditorTab'
import LoginPage from '../../pages/LoginPage'
import { createWrapper } from '../../test/testUtils'
import type { Bunk, Camper, Session } from '../../types/app-types'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const state = vi.hoisted(() => ({
  campers: [] as unknown[],
  sessions: [] as unknown[],
  saved: false,
}))

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve(state.sessions) }) },
  getAuthMethods: () => Promise.reject(new Error('providers unavailable')),
}))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../../utils/transforms', () => ({
  buildCampersFromData: () => state.campers,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, login: vi.fn() }),
}))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))
vi.mock('../../hooks/useParseAnalysis', () => ({
  usePromptsList: () => ({
    data: { prompts: [{ name: 'parse_bunk_with', modified: null }] },
    isLoading: false,
    error: null,
  }),
  usePrompt: () => ({
    data: { content: 'You parse bunk requests.' },
    isLoading: false,
    error: null,
  }),
  useUpdatePrompt: () => ({ isPending: false, mutateAsync: vi.fn().mockResolvedValue({}) }),
}))

const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))

const camper = (id: number, name: string, sessionCmId: number): Camper => {
  const [first, last] = name.split(' ')
  return {
    id: `${id}:${sessionCmId}`,
    name,
    first_name: first ?? '',
    last_name: last ?? '',
    age: 16,
    grade: 11,
    gender: 'M',
    person_cm_id: id,
    session_cm_id: sessionCmId,
    created: '',
    updated: '',
  }
}
const mainSession = {
  id: 'pb-main',
  cm_id: 1000001,
  name: 'Session 2',
  session_type: 'main',
  start_date: '2025-06-01',
  end_date: '2025-06-14',
  year: 2025,
  created: '',
  updated: '',
}

const csvButton = () => q('button').filter((b) => b.textContent === 'Download CSV')

describe('button/csv capture 12a: Summer lists, login and debug', () => {
  it('components/AllCampersView.tsx:578 Download CSV (KIT_BTN_CSV since C2)', async () => {
    state.sessions = [mainSession]
    state.campers = [camper(1, 'Emma Johnson', mainSession.cm_id)]
    render(<AllCampersView />, { wrapper: createWrapper() })
    await waitFor(() => expect(csvButton().length).toBe(1), CAPTURE_WAIT)
    expectFixture('csv', 'all-campers-view-578', snip(csvButton()))
  })

  it('components/CampersView.tsx:320 Download CSV (KIT_BTN_CSV since C2)', () => {
    render(
      <CampersView
        sessionId="1000001"
        session={mainSession as unknown as Session}
        campers={[camper(1, 'Emma Johnson', mainSession.cm_id)]}
        bunks={[] as Bunk[]}
      />,
      { wrapper: createWrapper() }
    )
    expectFixture('csv', 'campers-view-320', snip(csvButton()))
  })

  it('pages/LoginPage.tsx:170 try again (btn-primary text-sm)', async () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    )
    await screen.findByText('Try Again', undefined, CAPTURE_WAIT)
    expectFixture('button', 'login-page-170', snip(q('button.bg-forest-700')))
  })

  it('components/debug/ParseAnalysisFilters.tsx:112 reparse all', () => {
    render(
      <ParseAnalysisFilters
        sessions={[]}
        selectedSessionCmId={null}
        onSessionChange={vi.fn()}
        selectedSourceField={null}
        onSourceFieldChange={vi.fn()}
        searchQuery=""
        onSearchChange={vi.fn()}
        onReparseSelected={vi.fn()}
        onClearAll={vi.fn()}
        isReparsing={false}
        isClearing={false}
        selectedCount={3}
      />
    )
    expectFixture('button', 'parse-analysis-filters-112', snip(q('button.bg-forest-700')))
  })

  it('components/debug/ParseAnalysisDetail.tsx:310 reparse', () => {
    render(
      <ParseAnalysisDetail
        camperName="Emma Johnson"
        camperCmId={1000101}
        fields={[
          {
            original_request_id: 'req-1',
            source_field: 'share_bunk_with',
            original_text: 'Liam Garcia',
            has_debug_result: false,
            has_production_result: false,
          },
        ]}
        parseResults={[null]}
        onReparse={vi.fn()}
        isReparsing={false}
      />
    )
    expectFixture('button', 'parse-analysis-detail-310', snip(q('button.bg-forest-700')))
  })

  it('components/debug/PromptEditorTab.tsx:319 save, idle and saved', async () => {
    const { container } = render(<PromptEditorTab />, { wrapper: createWrapper() })
    const save = () => q('button.bg-forest-700')
    const idle = snip(save())
    const { EditorView } = await import('codemirror')
    const cm = container.querySelector('.cm-editor') as HTMLElement
    const view = EditorView.findFromDOM(cm)!
    act(() => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: 'You parse requests.' },
      })
    })
    await waitFor(() => expect((save()[0] as HTMLButtonElement).disabled).toBe(false), CAPTURE_WAIT)
    fireEvent.click(save()[0]!)
    await waitFor(() => expect(save()[0]!.textContent).toContain('Saved!'), CAPTURE_WAIT)
    expectFixture('button', 'prompt-editor-tab-319', `${idle}\n${snip(save())}`)
  })
})
