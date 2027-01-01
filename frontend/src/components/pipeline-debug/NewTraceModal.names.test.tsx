/** New trace finds a camper by nickname, so its list says the nickname. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { NewTraceModal } from './NewTraceModal'

const camper = (
  cm_id: number,
  first_name: string,
  preferred_name: string | null,
  grade: number
) => ({
  cm_id,
  first_name,
  last_name: 'Winterbourne',
  preferred_name,
  grade,
  sessions: [1000001],
})
const FOUND = [
  camper(1000001, 'Theodore', 'Teddy', 5),
  camper(1000002, 'Emma', null, 0),
  camper(1000003, 'Liam', 'Liam', 7),
]
const fetchWithAuth = (url: string) =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        url.includes('search-persons') ? { items: FOUND, total: 3 } : { items: [], total: 0 }
      )
    )
  )
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))

async function search() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NewTraceModal isOpen onClose={vi.fn()} onRunTrace={vi.fn()} isRunning={false} year={2026} />
    </QueryClientProvider>
  )
  fireEvent.change(screen.getByPlaceholderText('Search camper name...'), {
    target: { value: 'Winterbourne' },
  })
  return screen.findByRole('button', { name: /^Theodore/ })
}

it('lists a camper with the nickname, and keeps it once he is picked', async () => {
  const teddy = await search()
  expect(teddy).toHaveTextContent('Theodore "Teddy" Winterbourne')
  expect(screen.getByRole('button', { name: /^Liam Winterbourne/ })).toBeInTheDocument()

  fireEvent.click(teddy)
  expect(await screen.findByText('Theodore "Teddy" Winterbourne')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Theodore/ })).not.toBeInTheDocument()
})

it('says no grade for a camper without one', async () => {
  const teddy = await search()
  expect(teddy).toHaveTextContent('grade 5, CM ID: 1000001')
  expect(screen.getByRole('button', { name: /^Emma/ })).not.toHaveTextContent('grade')
})
