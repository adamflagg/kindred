/** New trace finds a camper by nickname, so its list says the nickname. What it says and keeps of the camper picked. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { aidOptions, aidPicked, chooseAid } from '../../test/aidPicker'
import { everyReadIn } from '../../test/everyReadIn'
import { NewTraceModal } from './NewTraceModal'

const camper = (
  cm_id: number,
  first_name: string,
  preferred_name: string | null,
  grade: number,
  session = 1000001
) => ({
  cm_id,
  first_name,
  last_name: 'Winterbourne',
  preferred_name,
  grade,
  sessions: [session],
})
const FOUND = [
  camper(1000001, 'Theodore', 'Teddy', 5),
  camper(1000002, 'Katya', null, 0),
  camper(1000003, 'Felix', 'Felix', 7),
  camper(1000004, 'Greta', null, 13, 1000002),
]
const fetchWithAuth = (url: string) =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        url.includes('search-persons')
          ? { items: FOUND, total: FOUND.length }
          : { items: [], total: 0 }
      )
    )
  )
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))

function open() {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <NewTraceModal isOpen onClose={vi.fn()} onRunTrace={vi.fn()} isRunning={false} year={2026} />
    </QueryClientProvider>
  )
  return client
}

async function search(client = open()) {
  fireEvent.change(screen.getByPlaceholderText('Search camper name...'), {
    target: { value: 'Winterbourne' },
  })
  // It asks 300 ms after the last letter. This timer starts after that one, so it also ends after it.
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
  await everyReadIn(client)
  return screen.getByRole('button', { name: /^Theodore/ })
}

it('lists a camper with the nickname, and keeps it once he is picked', async () => {
  const teddy = await search()
  expect(teddy).toHaveTextContent('Theodore "Teddy" Winterbourne')
  expect(screen.getByRole('button', { name: /^Felix Winterbourne/ })).toBeInTheDocument()

  fireEvent.click(teddy)
  expect(await screen.findByText('Theodore "Teddy" Winterbourne')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Theodore/ })).not.toBeInTheDocument()
})

it('says no grade for a camper without one', async () => {
  const teddy = await search()
  expect(teddy).toHaveTextContent('grade 5, CM ID: 1000001')
  expect(screen.getByRole('button', { name: /^Katya/ })).not.toHaveTextContent('grade')
})

it('says Graduated for a camper past 12th grade, as the other lists do', async () => {
  await search()
  const greta = screen.getByRole('button', { name: /^Greta/ })
  expect(greta).toHaveTextContent('Graduated, CM ID: 1000004')
  expect(greta).not.toHaveTextContent('13')
})

it('forgets the session picked for one camper when another is picked', async () => {
  const client = open()
  fireEvent.click(await search(client))
  await chooseAid('Session', '1000001')
  expect(aidPicked('Session')).toBe('1000001')

  fireEvent.click(screen.getByRole('button', { name: 'Change' }))
  await search(client)
  fireEvent.click(screen.getByRole('button', { name: /^Greta/ }))
  expect(aidPicked('Session')).toBe('All sessions')
  expect(await aidOptions('Session')).toEqual(['All sessions', '1000002'])
})
