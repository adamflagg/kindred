import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { ParseAnalysisTab } from './ParseAnalysisTab'

const CAMPER = {
  requester_cm_id: 1000001,
  requester_name: 'Emma Johnson',
  fields: [
    {
      original_request_id: 'o1',
      source_field: 'share_bunk_with',
      original_text: 'Liam please',
      has_debug_result: false,
      has_production_result: false,
    },
  ],
}
const fetchWithAuth = (url: string) =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        url.includes('requests-grouped')
          ? { items: [CAMPER], total: 1 }
          : url.includes('parse-results-batch')
            ? [null]
            : {}
      )
    )
  )
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

/** The link opens a new tab, which would start on the person's own saved season. */
it('opens a camper in the season on screen', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ParseAnalysisTab />
    </QueryClientProvider>
  )
  fireEvent.click(await screen.findByText('Emma Johnson'))
  expect(await screen.findByRole('link', { name: 'Emma Johnson' })).toHaveAttribute(
    'href',
    '/camper/1000001?year=2025'
  )
})
