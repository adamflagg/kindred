// Commit A for plan 06 (toolbars): the config tab's search box (typed, so the clear button shows) and its
// floating Save/Discard cluster, pinned on the unmigrated code. Mocks follow tabs.config.capture.test.tsx and
// SummerSetupPage.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { SummerSetupPage } from '../../components/admin/SummerSetupPage'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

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

function renderConfig() {
  return render(
    <QueryClientProvider client={client()}>
      <MemoryRouter initialEntries={['/summer/setup/optimizer']}>
        <Routes>
          <Route path="/summer/setup/:tab" element={<SummerSetupPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('plan 06 capture: config tab toolbars', () => {
  it('config-search and config-save', () => {
    renderConfig()
    const search = screen.getByPlaceholderText('Search settings...')
    fireEvent.change(search, { target: { value: 'Test' } })
    expectFixture(
      'toolbar',
      'config-search',
      outer(need(search.closest('[class~="relative"]'), 'config search'))
    )
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: '11' } })
    const discard = screen.getByTitle('Discard unsaved changes')
    expectFixture('toolbar', 'config-save', outer(need(discard.parentElement, 'config save bar')))
  })
})
