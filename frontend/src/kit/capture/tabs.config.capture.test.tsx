// Commit A for plan 01, admin dialogs group: the config category tabs, the New Trace input tabs and the feedback
// category switch, pinned on the unmigrated code. Mocks follow ConfigTab.test.tsx, NewTraceModal.test.tsx and
// FeedbackModal.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { ConfigTab } from '../../components/admin/ConfigTab'
import { FeedbackModal } from '../../components/FeedbackModal'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useSolverConfig', () => ({
  useSolverConfig: vi.fn(() => ({
    data: {
      sections: [
        {
          id: 'test-section',
          name: 'Test Section',
          description: 'Test',
          configs: [
            {
              id: 'cfg_test_key',
              config_key: 'test_key',
              value: '10',
              description: 'A test config',
              metadata: {
                friendly_name: 'Test Setting',
                business_category: 'solver',
                component_type: 'number',
              },
            },
          ],
        },
        {
          id: 'processing-section',
          name: 'Processing Section',
          description: 'Processing',
          configs: [
            {
              id: 'cfg_proc_key',
              config_key: 'proc_key',
              value: '5',
              description: 'A processing config',
              metadata: {
                friendly_name: 'Processing Setting',
                business_category: 'processing',
                component_type: 'number',
              },
            },
          ],
        },
      ],
    },
    isLoading: false,
    error: null,
  })),
}))
vi.mock('../../hooks/useSolverConfigMutation', () => ({
  useUpdateSolverConfig: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useResetSolverConfig: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}))
vi.mock('../../hooks/useSearchPersons', () => ({
  useSearchPersons: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useOriginalRequestsByCamper', () => ({
  useOriginalRequestsByCamper: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: {
      record: { id: 'user-1', name: 'Emma Johnson', email: 'emma@example.com' },
    },
    send: vi.fn(),
  },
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

function client() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
}

describe('plan 01 capture: admin dialogs', () => {
  it('page-tabs: the config category strip and sidebar', () => {
    const view = render(
      <QueryClientProvider client={client()}>
        <MemoryRouter initialEntries={['/manage/config/solver']}>
          <Routes>
            <Route path="/manage/config/:category" element={<ConfigTab />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const strip = view.container.querySelector('.lg\\:hidden > div')
    const side = view.container.querySelector('.lg\\:block > div')
    expect(strip).not.toBeNull()
    expect(side).not.toBeNull()
    expectFixture('page-tabs', 'config-strip', normalisedOuterHtml(strip!))
    expectFixture('page-tabs', 'config-side', normalisedOuterHtml(side!))
  })

  it('page-tabs: the New Trace input tabs', () => {
    render(
      <QueryClientProvider client={client()}>
        <NewTraceModal
          isOpen
          onClose={vi.fn()}
          onRunTrace={vi.fn()}
          isRunning={false}
          year={2025}
        />
      </QueryClientProvider>
    )
    const first = screen.getByText(/search by name/i, { selector: 'button' })
    expectFixture('page-tabs', 'new-trace-tabs', normalisedOuterHtml(first.parentElement!))
  })

  it('switch: the feedback category grid', () => {
    render(
      <QueryClientProvider client={client()}>
        <FeedbackModal isOpen onClose={vi.fn()} />
      </QueryClientProvider>
    )
    const group = document.body.querySelector('[aria-labelledby="feedback-category-label"]')
    expect(group).not.toBeNull()
    fireEvent.click(group!.querySelector('button')!)
    expectFixture('switch', 'feedback-category', normalisedOuterHtml(group!))
  })
})
