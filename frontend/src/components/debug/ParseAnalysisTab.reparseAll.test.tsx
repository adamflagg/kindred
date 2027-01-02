/** Reparse All asks first, then reads the answers in the list and no others: each one costs an AI call. No AI here, the server is a fake. */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfirmWindow } from '../../kit/ConfirmWindow'
import { chooseAid } from '../../test/aidPicker'
import { ParseAnalysisTab } from './ParseAnalysisTab'

const FIELDS = ['bunk_request_form', 'staff_not_bunk_with', 'bunking_notes', 'internal_notes']
const camper = (requester_cm_id: number, requester_name: string, answers: string[]) => ({
  requester_cm_id,
  requester_name,
  fields: answers.map((original_request_id, i) => ({
    original_request_id,
    source_field: FIELDS[i % FIELDS.length],
    original_text: 'With a friend please',
    has_debug_result: true,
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
/** The answers the server says it is reading now; null when it can't be asked. */
let serverReads: string[] | null = []
/** One answer to that the test gives when it likes. */
let serverAnswer: Promise<Response> | undefined
/** The same for a Clear. */
let clearAnswer: Promise<Response> | undefined
const reparsed = vi.hoisted(() => vi.fn())
const asked = vi.hoisted(() => vi.fn())
const cleared = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('../../kit/toast', () => ({ default: toast, toast }))
const fetchWithAuth = (url: string, options?: RequestInit) => {
  asked(url)
  if (options?.method === 'POST' && url.includes('parse-phase1-only')) {
    const body = JSON.parse(String(options.body)) as { original_request_ids: string[] }
    reparsed(body)
    return answerReparse(body.original_request_ids)
  }
  if (options?.method === 'DELETE') {
    cleared(url)
    if (clearAnswer) return clearAnswer
  }
  if (url.includes('parse-phase1-only')) {
    if (serverAnswer) return serverAnswer
    return serverReads === null
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(new Response(JSON.stringify({ original_request_ids: serverReads })))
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
  cleared.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  answerReparse = allRead
  serverReads = []
  serverAnswer = undefined
  clearAnswer = undefined
  listed = CAMPERS
})

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
async function openAndType(name: string, client = newClient()) {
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
  ['', 6, 5, 'error', 'Reparsed 5 requests, 1 failed:\nQuiana Voss: Bunking Notes'],
  [
    'Birdsong',
    2,
    1,
    'error',
    'Reparsed 1 request, 1 failed:\nPilar Birdsong: Do NOT Share Bunk With',
  ],
  [
    '',
    6,
    4,
    'error',
    'Reparsed 4 requests, 2 failed:\nQuiana Voss: Do NOT Share Bunk With\nQuiana Voss: Bunking Notes',
  ],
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
    await waitFor(() => expect(toast[kind]).toHaveBeenCalled())
    expect(toast[kind].mock.calls[0]?.[0]).toBe(words)
    expect(toast.success.mock.calls.length + toast.error.mock.calls.length).toBe(1)
  }
)

it('counts an answer the server never got to as failed', async () => {
  answerReparse = () => Promise.resolve(new Response(JSON.stringify({ results: [] })))
  await openAndType('')
  ask(6)
  press('Reparse Answers')
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(toast.error.mock.calls[0]?.[0]).toMatch(/^Reparsed 0 requests, 6 failed:\n/)
})

it.each([
  [10, 10, undefined],
  [13, 10, 'and 3 more'],
])('of %i failed answers it names %i', async (failed, named, more) => {
  answerReparse = () => Promise.resolve(new Response(JSON.stringify({ results: [] })))
  listed = Array.from({ length: failed }, (_, i) =>
    camper(1000001 + i, i === 0 ? 'Pilar Birdsong' : `Tariq Castellanos ${i}`, [`answer${i}`])
  )
  await openAndType('')
  ask(failed)
  press('Reparse Answers')
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  const [words, options] = toast.error.mock.calls[0] ?? []
  const lines = String(words).split('\n')
  expect(lines[1]).toBe('Pilar Birdsong: Bunk Request Form')
  expect(lines.slice(1).filter((line) => line.endsWith(': Bunk Request Form'))).toHaveLength(named)
  expect(lines[named + 1]).toBe(more)
  // A list takes longer to read than a toast stays
  expect(options).toMatchObject({ duration: Infinity, style: { whiteSpace: 'pre-line' } })
})

it("says the same for one camper's own reparse", async () => {
  answerReparse = (ids) =>
    Promise.resolve(
      new Response(JSON.stringify({ results: ids.map((id, i) => result(id, i > 0)) }))
    )
  await openAndType('Birdsong')
  fireEvent.click(screen.getByTitle('Reparse visible fields'))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(toast.error.mock.calls[0]?.[0]).toBe(
    'Reparsed 1 field, 1 failed:\nPilar Birdsong: Bunk Request Form'
  )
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
  const startLongRun = async (client = newClient()) => {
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

  it('keeps Clear All off until it ends, so it can not delete what was just saved', async () => {
    await startLongRun()
    expect(await screen.findByRole('button', { name: 'Reparsing...' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Clear All' })).toBeDisabled()

    finish()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clear All' })).toBeEnabled())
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
    const client = newClient()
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

describe('when the connection breaks', () => {
  const STILL =
    'The server is still reading 2 answers. Reparse All and Clear All are off until it is done.'
  const UNKNOWN =
    "The server can't be reached, so this page can't tell whether it is still reading answers. Reparse and Clear are off until it can."
  const isOff = (title: string, name: string) => {
    const row = screen.getByText(name).closest('div')?.parentElement as HTMLElement
    return within(row).getByTitle<HTMLButtonElement>(title).disabled
  }
  const all = (name: string) => screen.getByRole('button', { name })
  /** The browser loses the connection; the server goes on with (or can't be asked about) these. */
  const breakOff = async (then: string[] | null) => {
    answerReparse = () => {
      serverReads = then
      return Promise.reject(new TypeError('Failed to fetch'))
    }
    await openAndType('')
    ask(6)
    press('Reparse Answers')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
  }
  const lists = () =>
    asked.mock.calls.filter(([url]) => String(url).includes('requests-grouped')).length

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    onlineManager.setOnline(true)
  })

  it('stays off until the server is done, then reads the list again', async () => {
    await breakOff(['pilar1', 'pilar2'])
    expect(toast.error).toHaveBeenCalledWith(
      'The connection broke before the server was done reading'
    )
    expect(screen.getByText(STILL)).toBeInTheDocument()
    expect(all('Reparsing...')).toBeDisabled()
    expect(all('Clear All')).toBeDisabled()
    expect(isOff('Reparse visible fields', 'Pilar Birdsong')).toBe(true)
    expect(isOff('Clear debug results', 'Pilar Birdsong')).toBe(true)
    expect(isOff('Reparse visible fields', 'Tariq Castellanos')).toBe(false)

    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(all('Reparsing...')).toBeDisabled()
    const before = lists()
    serverReads = []
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(await screen.findByRole('button', { name: 'Reparse All (6)' })).toBeEnabled()
    expect(all('Clear All')).toBeEnabled()
    expect(screen.queryByText(STILL)).toBeNull()
    await waitFor(() => expect(lists()).toBe(before + 1))
  })

  it('says so when it can not know, and keeps everything off', async () => {
    await breakOff(null)
    expect(toast.error).toHaveBeenCalledWith(
      'The connection broke before the server was done reading'
    )
    expect(screen.getByText(UNKNOWN, { exact: false })).toBeInTheDocument()
    for (const name of ['Reparse All (6)', 'Clear All']) expect(all(name)).toBeDisabled()
    for (const title of ['Reparse visible fields', 'Clear debug results'])
      expect(isOff(title, 'Tariq Castellanos')).toBe(true)

    // It asks again by itself
    serverReads = []
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    await waitFor(() => expect(all('Reparse All (6)')).toBeEnabled())
    expect(screen.queryByText(UNKNOWN, { exact: false })).toBeNull()
  })

  it('can not know either when this computer is offline', async () => {
    answerReparse = () => {
      serverReads = null
      onlineManager.setOnline(false)
      return Promise.reject(new TypeError('Failed to fetch'))
    }
    await openAndType('')
    ask(6)
    press('Reparse Answers')
    expect(await screen.findByText(UNKNOWN, { exact: false })).toBeInTheDocument()
    expect(all('Reparse All (6)')).toBeDisabled()
  })

  it('is on again at once when the server had already stopped', async () => {
    await breakOff([])
    expect(toast.error).toHaveBeenCalledWith('Failed to reparse requests')
    await waitFor(() => expect(all('Reparse All (6)')).toBeEnabled())
  })

  it('says the same when the page was left long before', async () => {
    let drop: (error: Error) => void = () => {}
    answerReparse = () =>
      new Promise((_, reject) => {
        drop = reject
      })
    const page = await openAndType('')
    ask(6)
    press('Reparse Answers')
    await waitFor(() => expect(reparsed).toHaveBeenCalled())
    page.unmount()
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000))
    serverReads = ['quiana3']
    drop(new TypeError('Failed to fetch'))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'The connection broke before the server was done reading'
      )
    )
  })

  // The page opened while nothing ran, so it has no reason to ask again by itself
  it.each([
    ['Clear All', 'Clear Results', 'nothing was cleared'],
    ['Reparse All (6)', 'Reparse Answers', 'nothing was sent'],
  ])(
    'does nothing on %s when somebody else started a run since the page opened',
    async (button, yes, nothing) => {
      await openAndType('')
      await waitFor(() => expect(all(button)).toBeEnabled())
      fireEvent.click(all(button))
      serverReads = ['pilar1']
      press(yes)
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          `The server may still be reading answers, so ${nothing}`
        )
      )
      expect(await screen.findByText(/^The server is still reading 1 answer\./)).toBeInTheDocument()
      expect(reparsed).not.toHaveBeenCalled()
      expect(cleared).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['Clear debug results', 'nothing was cleared'],
    ['Reparse visible fields', 'nothing was sent'],
  ])('does nothing on a camper\'s own "%s" then either', async (title, nothing) => {
    await openAndType('Birdsong')
    await waitFor(() => expect(isOff(title, 'Pilar Birdsong')).toBe(false))
    serverReads = ['pilar1']
    fireEvent.click(screen.getByTitle(title))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        `The server may still be reading answers, so ${nothing}`
      )
    )
    expect(reparsed).not.toHaveBeenCalled()
    expect(cleared).not.toHaveBeenCalled()
  })

  it('is off until the server has said for the first time whether it reads', async () => {
    let say: (answer: Response) => void = () => {}
    serverAnswer = new Promise((resolve) => {
      say = resolve
    })
    await openAndType('')
    for (const name of ['Reparse All (6)', 'Clear All']) expect(all(name)).toBeDisabled()
    for (const title of ['Reparse visible fields', 'Clear debug results'])
      expect(isOff(title, 'Tariq Castellanos')).toBe(true)
    expect(screen.queryByText(UNKNOWN, { exact: false })).toBeNull()

    say(new Response(JSON.stringify({ original_request_ids: [] })))
    await waitFor(() => expect(all('Reparse All (6)')).toBeEnabled())
    expect(all('Clear All')).toBeEnabled()
  })

  it('is off on a page opened while the server still reads', async () => {
    serverReads = ['pilar1', 'pilar2']
    await openAndType('')
    expect(await screen.findByText(STILL)).toBeInTheDocument()
    expect(all('Reparsing...')).toBeDisabled()
    expect(all('Clear All')).toBeDisabled()
  })
})

it('keeps every Reparse off while Clear All runs, which would delete what it saves', async () => {
  let done: (answer: Response) => void = () => {}
  clearAnswer = new Promise((resolve) => {
    done = resolve
  })
  await openAndType('Birdsong')
  const clearAll = screen.getByRole('button', { name: 'Clear All' })
  await waitFor(() => expect(clearAll).toBeEnabled())
  fireEvent.click(clearAll)
  press('Clear Results')
  await waitFor(() => expect(cleared).toHaveBeenCalled())
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Reparse All (2)' })).toBeDisabled()
  )
  expect(screen.getByTitle('Reparse visible fields')).toBeDisabled()

  done(new Response(JSON.stringify({ deleted_count: 2 })))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Reparse All (2)' })).toBeEnabled())
  expect(screen.getByTitle('Reparse visible fields')).toBeEnabled()
})
