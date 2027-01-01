/** Reparse All asks first, then reads the answers in the list and no others: each one costs an AI call. No AI here, the server is a fake. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { ConfirmWindow } from '../../kit/ConfirmWindow'
import { chooseAid } from '../../test/aidPicker'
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
const SESSIONS = [
  { id: 's1', cm_id: 1000011, name: 'Session 2', session_type: 'main' },
  { id: 's2', cm_id: 1000012, name: 'AG 2', session_type: 'ag', parent_id: 1000011 },
]
let listed = CAMPERS
const reparsed = vi.hoisted(() => vi.fn())
const fetchWithAuth = (url: string, options?: RequestInit) => {
  if (options?.method === 'POST' && url.includes('parse-phase1-only')) {
    reparsed(JSON.parse(String(options.body)))
    return Promise.resolve(new Response(JSON.stringify({ results: [], total: 0 })))
  }
  const body = url.includes('requests-grouped')
    ? { items: listed, total: listed.length }
    : { items: url.includes('camp_sessions') ? SESSIONS : [] }
  return Promise.resolve(new Response(JSON.stringify(body)))
}
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

beforeEach(() => {
  reparsed.mockClear()
  listed = CAMPERS
})

async function openAndType(name: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ParseAnalysisTab />
        <ConfirmWindow />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await screen.findByText('Pilar Birdsong')
  fireEvent.change(screen.getByPlaceholderText('Search requester...'), { target: { value: name } })
}

const ask = (count: number) =>
  fireEvent.click(screen.getByRole('button', { name: `Reparse All (${count})` }))
const press = (name: string) =>
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

it.each([
  ['birdsong', 2, ['pilar1', 'pilar2']],
  [' Pilar Birdsong ', 2, ['pilar1', 'pilar2']],
  ['', 6, ['pilar1', 'pilar2', 'tariq1', 'quiana1', 'quiana2', 'quiana3']],
])('with "%s" typed it asks about %i answers and reads exactly those', async (name, count, ids) => {
  await openAndType(name)
  ask(count)
  await act(() => Promise.resolve())
  expect(reparsed).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog', { name: `Reparse ${count} answers?` })).toBeInTheDocument()
  press('Reparse Answers')
  await waitFor(() => expect(reparsed).toHaveBeenCalledTimes(1))
  expect(reparsed.mock.calls[0]?.[0]).toEqual({ original_request_ids: ids, force_reparse: true })
})

it('reads nothing on Cancel', async () => {
  await openAndType('')
  ask(6)
  press('Cancel')
  await act(() => Promise.resolve())
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(reparsed).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Reparse All (6)' })).toBeEnabled()
})

it('says it is for the whole season when nothing is picked', async () => {
  await openAndType(' ')
  ask(6)
  expect(screen.getByRole('dialog')).toHaveTextContent(
    'For 2026: All Sessions, All Fields. The AI reads each answer again, one AI call per answer.'
  )
  press('Cancel')
})

it('says the session, the field and the search as picked', async () => {
  await openAndType(' Castellanos ')
  await chooseAid('Session', 'Session 2')
  await chooseAid('Field', 'Bunk With')
  await screen.findByText('Tariq Castellanos')
  ask(1)
  expect(screen.getByRole('dialog', { name: 'Reparse 1 answer?' })).toHaveTextContent(
    'For 2026: Session 2, Bunk With, search “Castellanos”. The AI reads each answer again, one AI call per answer.'
  )
  press('Cancel')
})

it('counts and sends an answer once when the list holds it twice', async () => {
  listed = [camper(1000001, 'Pilar Birdsong', ['pilar1', 'pilar2', 'pilar1'])]
  await openAndType('')
  ask(2)
  press('Reparse Answers')
  await waitFor(() => expect(reparsed).toHaveBeenCalledTimes(1))
  expect(reparsed.mock.calls[0]?.[0]).toMatchObject({ original_request_ids: ['pilar1', 'pilar2'] })
})

it('with a name nobody has it has nothing to read', async () => {
  await openAndType('Wickersham')
  expect(screen.getByText('No results found')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reparse All (0)' })).toBeDisabled()
})
