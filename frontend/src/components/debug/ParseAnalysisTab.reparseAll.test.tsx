/** Reparse All asks first, then reads the answers in the list and no others: each one costs an AI call. No AI here, the server is a fake. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
/** What the server answers a reparse with: each answer sent is read, unless a test says otherwise. */
const allRead = (ids: string[]): Promise<Response> =>
  Promise.resolve(new Response(JSON.stringify({ results: ids.map((id) => result(id, true)) })))
const result = (original_request_id: string, is_valid: boolean) => ({
  original_request_id,
  is_valid,
})
let answerReparse = allRead
const reparsed = vi.hoisted(() => vi.fn())
const asked = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('../../kit/toast', () => ({ default: toast, toast }))
const fetchWithAuth = (url: string, options?: RequestInit) => {
  asked(url)
  if (options?.method === 'POST' && url.includes('parse-phase1-only')) {
    const body = JSON.parse(String(options.body)) as { original_request_ids: string[] }
    reparsed(body)
    return answerReparse(body.original_request_ids)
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
  asked.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  answerReparse = allRead
  listed = CAMPERS
})

async function openAndType(name: string, client = new QueryClient()) {
  const page = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ParseAnalysisTab />
        <ConfirmWindow />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await screen.findByText('Pilar Birdsong')
  fireEvent.change(screen.getByPlaceholderText('Search requester...'), { target: { value: name } })
  return page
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

it.each([
  ['Castellanos', 1, 1, 'success', 'Reparsed 1 request'],
  ['Birdsong', 2, 2, 'success', 'Reparsed 2 requests'],
  ['', 6, 5, 'error', 'Reparsed 5 requests, 1 failed'],
  ['Birdsong', 2, 1, 'error', 'Reparsed 1 request, 1 failed'],
  ['', 6, 0, 'error', 'Reparsed 0 requests, 6 failed'],
] as const)(
  'with "%s" typed, %i sent and %i read, the %s message is "%s"',
  async (name, sent, read, kind, words) => {
    answerReparse = (ids) =>
      Promise.resolve(
        new Response(JSON.stringify({ results: ids.map((id, i) => result(id, i < read)) }))
      )
    await openAndType(name)
    ask(sent)
    press('Reparse Answers')
    await waitFor(() => expect(toast[kind]).toHaveBeenCalledWith(words))
    expect(toast.success.mock.calls.length + toast.error.mock.calls.length).toBe(1)
  }
)

it('counts an answer the server never got to as failed', async () => {
  answerReparse = () => Promise.resolve(new Response(JSON.stringify({ results: [] })))
  await openAndType('')
  ask(6)
  press('Reparse Answers')
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Reparsed 0 requests, 6 failed'))
})

it("says the same for one camper's own reparse", async () => {
  answerReparse = (ids) =>
    Promise.resolve(
      new Response(JSON.stringify({ results: ids.map((id, i) => result(id, i > 0)) }))
    )
  await openAndType('Birdsong')
  fireEvent.click(screen.getByTitle('Reparse visible fields'))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Reparsed 1 field, 1 failed'))
})

describe('a long run', () => {
  /** Answers of Pilar Birdsong are read when the test says so, every other one at once. */
  let finish: () => void
  beforeEach(() => {
    const longRun = new Promise<void>((resolve) => {
      finish = resolve
    })
    answerReparse = async (ids) => {
      if (ids.includes('pilar1')) await longRun
      return allRead(ids)
    }
  })
  const startLongRun = async (client = new QueryClient()) => {
    const page = await openAndType('Birdsong', client)
    ask(2)
    press('Reparse Answers')
    await waitFor(() => expect(reparsed).toHaveBeenCalledTimes(1))
    return page
  }
  const type = (name: string) =>
    fireEvent.change(screen.getByPlaceholderText('Search requester...'), {
      target: { value: name },
    })

  it("keeps Reparse All off when one camper's reparse ends first", async () => {
    await startLongRun()
    type('Castellanos')
    fireEvent.click(screen.getByTitle('Reparse visible fields'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Reparsed 1 field'))
    expect(screen.getByRole('button', { name: 'Reparsing...' })).toBeDisabled()

    finish()
    expect(await screen.findByRole('button', { name: 'Reparse All (1)' })).toBeEnabled()
  })

  it("keeps one camper's own reparse off until that one ends", async () => {
    await startLongRun()
    answerReparse = () => new Promise(() => {})
    type('Castellanos')
    fireEvent.click(screen.getByTitle('Reparse visible fields'))
    await waitFor(() => expect(reparsed).toHaveBeenCalledTimes(2))

    finish()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Reparsed 2 requests'))
    await act(() => Promise.resolve())
    expect(screen.getByTitle('Reparse visible fields')).toBeDisabled()
  })

  it('keeps Reparse All off when the page is left and opened again', async () => {
    const client = new QueryClient()
    const page = await startLongRun(client)
    page.unmount()
    await openAndType('', client)
    expect(screen.getByRole('button', { name: 'Reparsing...' })).toBeDisabled()

    finish()
    expect(await screen.findByRole('button', { name: 'Reparse All (6)' })).toBeEnabled()
  })
})

it('reads the list and the open camper again after a failed run', async () => {
  await openAndType('')
  fireEvent.click(screen.getByRole('button', { name: 'Pilar Birdsong' }))
  const details = () => asked.mock.calls.filter(([url]) => String(url).includes('batch')).length
  await waitFor(() => expect(details()).toBe(1))
  answerReparse = () => {
    listed = CAMPERS.slice(0, 2)
    return Promise.resolve(new Response('{}', { status: 500 }))
  }
  ask(6)
  press('Reparse Answers')
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to reparse requests'))
  await waitFor(() => expect(screen.queryByText('Quiana Voss')).toBeNull())
  await waitFor(() => expect(details()).toBe(2))
})
