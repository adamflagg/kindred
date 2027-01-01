/** Reparse All reads the answers in the list and no others: each one costs an AI call. No AI here, the server is a fake. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { ParseAnalysisTab } from './ParseAnalysisTab'

const camper = (requester_cm_id: number, requester_name: string, answers: string[]) => ({
  requester_cm_id,
  requester_name,
  fields: answers.map((original_request_id) => ({
    original_request_id,
    source_field: 'bunk_with',
    original_text: 'With a friend please',
    has_debug_result: false,
    has_production_result: false,
  })),
})
const CAMPERS = [
  camper(1000001, 'Pilar Birdsong', ['pilar1', 'pilar2']),
  camper(1000002, 'Tariq Castellanos', ['tariq1']),
  camper(1000003, 'Quiana Voss', ['quiana1', 'quiana2', 'quiana3']),
]
const reparsed = vi.hoisted(() => vi.fn())
const fetchWithAuth = (url: string, options?: RequestInit) => {
  if (options?.method === 'POST' && url.includes('parse-phase1-only')) {
    reparsed(JSON.parse(String(options.body)))
    return Promise.resolve(new Response(JSON.stringify({ results: [], total: 0 })))
  }
  const body = url.includes('requests-grouped') ? { items: CAMPERS, total: 3 } : { items: [] }
  return Promise.resolve(new Response(JSON.stringify(body)))
}
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

beforeEach(() => reparsed.mockClear())

async function openAndType(name: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ParseAnalysisTab />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await screen.findByText('Pilar Birdsong')
  fireEvent.change(screen.getByPlaceholderText('Search requester...'), { target: { value: name } })
}

it.each([
  ['birdsong', 2, ['pilar1', 'pilar2']],
  [' Pilar Birdsong ', 2, ['pilar1', 'pilar2']],
  ['', 6, ['pilar1', 'pilar2', 'tariq1', 'quiana1', 'quiana2', 'quiana3']],
])('with "%s" typed it counts %i answers and reads exactly those', async (name, count, ids) => {
  await openAndType(name)
  fireEvent.click(screen.getByRole('button', { name: `Reparse All (${count})` }))
  await waitFor(() => expect(reparsed).toHaveBeenCalledTimes(1))
  expect(reparsed.mock.calls[0]?.[0]).toEqual({ original_request_ids: ids, force_reparse: true })
})

it('with a name nobody has it has nothing to read', async () => {
  await openAndType('Wickersham')
  expect(screen.getByText('No results found')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reparse All (0)' })).toBeDisabled()
})
