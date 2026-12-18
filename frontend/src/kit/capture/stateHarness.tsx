// Shared harness for the state-family capture tests (07a). Test-only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'

import { AuthContext } from '../../contexts/AuthContext'
import { createMockAuthContext, createMockUser } from '../../test/test-helpers'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'

export const YEAR_CONTEXT: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: () => {},
  availableYears: [2026, 2025],
  isTransitioning: false,
  isYearReady: true,
}

const AUTH = createMockAuthContext({ user: createMockUser({ is_admin: true }) })

export function makeClient(queryFn?: () => Promise<unknown>): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, ...(queryFn ? { queryFn } : {}) },
    },
  })
}

/** A client whose default queryFn never resolves: every query stays loading. */
export function pendingClient(): QueryClient {
  return makeClient(() => new Promise<unknown>(() => {}))
}

/** A client whose default queryFn rejects. */
export function failingClient(message: string): QueryClient {
  return makeClient(() => Promise.reject(new Error(message)))
}

export function renderCapture(
  ui: ReactElement,
  options: {
    route?: string
    client?: QueryClient
    auth?: Partial<ReturnType<typeof createMockAuthContext>>
  } = {}
): RenderResult {
  const client = options.client ?? makeClient()
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={options.auth ? { ...AUTH, ...options.auth } : AUTH}>
        <CurrentYearContext.Provider value={YEAR_CONTEXT}>
          <MemoryRouter initialEntries={[options.route ?? '/']}>{ui}</MemoryRouter>
        </CurrentYearContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>
  )
}
