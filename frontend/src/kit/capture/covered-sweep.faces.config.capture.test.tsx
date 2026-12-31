// Capture proof for family `button` (12b, commit A): the config tab's floating Save face
// (forestSaveLg), drawn from the UNMIGRATED code. Mocks follow toolbars.config.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { SummerSetupPage } from '../../components/admin/SummerSetupPage'
import { expectFixture } from './fixture'
import { snip } from './snip'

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
              category: 'objective',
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
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { record: { id: 'user-1', name: 'Emma Johnson' } }, send: vi.fn() },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Emma Johnson', email: 'emma@example.com' },
    isAuthenticated: true,
    isLoading: false,
  }),
}))

describe('button capture 12b: config tab', () => {
  it('SummerSetupPage.tsx:254 save all changes (forestSaveLg)', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/summer/setup/optimizer']}>
          <Routes>
            <Route path="/summer/setup/:tab" element={<SummerSetupPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: '11' } })
    const discard = screen.getByTitle('Discard unsaved changes')
    const save = Array.from(discard.parentElement!.querySelectorAll('button')).find((b) =>
      b.className.includes('bg-forest-600')
    )!
    expectFixture('button', 'config-tab-254', snip([save]))
  })
})
