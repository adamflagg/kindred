/** Saving one lineage edit: what is sent, what is asked first, and the words for every way it can end. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditRequest } from '../../components/lineage/lineageIndex'
import { session, unlinked } from '../../test/explorerSession'
import type { LineagePlanResponse, LineageRowOp } from '../../types/api-generated'

const { toast, showUndoToast, fetchWithAuth } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
  showUndoToast: vi.fn<(t: { message: string; onUndo: () => void; ms?: number }) => void>(),
  fetchWithAuth: vi.fn(),
}))
vi.mock('../../kit/toast', () => ({ default: toast, toast }))
vi.mock('../../kit/undoToast', () => ({ showUndoToast }))
vi.mock('../useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))

import { useLineageExplorer } from './useLineageExplorer'
import { useLineageEdit } from './useLineageEdit'

const EXPLORER = '/api/session-lineages/explorer'
const PLAN = '/api/session-lineages/plan'
const ROWS = '/api/custom/lineage/rows'
const CLEAR = '/api/metrics/cache/invalidate?sync_type=session_lineages'

const LINK: EditRequest = {
  action: 'link',
  year: 2027,
  cm_id: 9100002,
  target: { year: 2026, cm_id: 9100001 },
}
const UNLINK: EditRequest = { action: 'unlink', year: 2027, cm_id: 9100002 }
const BODY = {
  seasons: [2025, 2026, 2027],
  first_season: 2025,
  newest_season: 2027,
  tabs: [{ key: 'summer', label: 'At Camp' }],
  sessions: [session(2026, 9100001), unlinked(2027, 9100002, { name: 'Session B' })],
  untracked: {},
}
const IMAGE = {
  year: 2027,
  session_cm_id: 9100002,
  lineage_key: 'ID:9100001',
  role: 'member',
  lineage_season: null,
  note: '',
  reviewed_name: 'Session B',
}
const ROW: LineageRowOp = { ...IMAGE, op: 'upsert', expect: null }
const plan = (over: Partial<LineagePlanResponse> = {}): LineagePlanResponse => ({
  rows: [ROW],
  revision: '4:v1',
  also_moves: [],
  price_moves: [],
  also_reviewed: [],
  pairs: [[2026, 2027]],
  ...over,
})
const saved = (over: object = {}) => ({
  changes: [
    { year: 2027, session_cm_id: 9100002, before: null, after: { ...IMAGE, updated: 'v2' } },
  ],
  revision: '5:v2',
  cache_cleared: true,
  ...over,
})
const OLDER = plan({ pairs: [[2025, 2026]] })

interface Answer {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}
const answer = (status: number, body: unknown): Answer => ({
  ok: status < 400,
  status,
  json: () => Promise.resolve(body),
})
const notJson = (status: number): Answer => ({
  ok: status < 400,
  status,
  json: () => Promise.reject(new SyntaxError('Unexpected token <')),
})
type Reply = Answer | Error | (() => Promise<Answer>)
let replies: Record<string, Reply>
/** What was sent, in order, apart from the explorer's reads. */
const sent = () =>
  fetchWithAuth.mock.calls
    .filter(([url]) => url !== EXPLORER)
    .map(([url, init]) => ({
      url: url as string,
      body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
    }))
const urls = () => sent().map((s) => s.url)
const reads = () => fetchWithAuth.mock.calls.filter(([url]) => url === EXPLORER).length

let client: QueryClient
async function page() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const view = renderHook(() => ({ query: useLineageExplorer(), ...useLineageEdit() }), { wrapper })
  await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true))
  return view
}
type Page = Awaited<ReturnType<typeof page>>
/** Sends an edit and waits for it to end. */
const send = (view: Page, request: EditRequest = LINK) =>
  act(() => view.result.current.edit(request))
/** Sends an edit that will ask and waits for the question; `run` ends with the edit. */
async function asked(view: Page, request: EditRequest = LINK) {
  let run: Promise<void> = Promise.resolve()
  act(() => {
    run = view.result.current.edit(request)
  })
  await waitFor(() => expect(view.result.current.pending).not.toBeNull())
  return { run }
}
const undo = async () => {
  await act(async () => {
    showUndoToast.mock.lastCall?.[0].onUndo()
    await Promise.resolve()
  })
}
const said = () => toast.error.mock.calls.map(([words]) => words as string)
const everything = () =>
  vi.mocked(client.invalidateQueries).mock.calls.filter(([filter]) => filter === undefined).length

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
  vi.spyOn(client, 'invalidateQueries')
  replies = {
    [EXPLORER]: answer(200, BODY),
    [PLAN]: answer(200, plan()),
    [ROWS]: answer(200, saved()),
    [CLEAR]: answer(200, {}),
  }
  fetchWithAuth.mockImplementation((url: string) => {
    const reply = replies[url]
    if (!reply) throw new Error(`unexpected ${url}`)
    if (reply instanceof Error) return Promise.reject(reply)
    return typeof reply === 'function' ? reply() : Promise.resolve(reply)
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useLineageEdit: a save', () => {
  it('plans, then saves the rows and revision of the plan untouched, with Undo', async () => {
    const view = await page()
    await send(view)
    expect(sent()).toEqual([
      { url: PLAN, body: LINK },
      {
        url: ROWS,
        body: {
          edit: 'link',
          undo: false,
          subject: { year: 2027, cm_id: 9100002 },
          revision: '4:v1',
          rows: [ROW],
        },
      },
    ])
    expect(everything()).toBe(1)
    expect(showUndoToast).toHaveBeenCalledTimes(1)
    expect(showUndoToast.mock.lastCall?.[0].message).toBe(
      'Linked Session B (2027) to Session A (2026).'
    )
    expect(said()).toEqual([])
    expect(view.result.current.saving).toBe(false)
  })

  it('says it only once the page has the new links', async () => {
    const view = await page()
    let read = () => {}
    replies[EXPLORER] = () =>
      new Promise(
        (resolve) => (read = () => resolve(answer(200, { ...BODY, untracked: { a: 1 } })))
      )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = view.result.current.edit(LINK)
    })
    await waitFor(() => expect(everything()).toBe(1))
    expect(view.result.current.saving).toBe(true)
    expect(showUndoToast).not.toHaveBeenCalled()
    read()
    await act(() => run)
    expect(showUndoToast).toHaveBeenCalledTimes(1)
  })

  it('says so when the page could not be refreshed after it', async () => {
    const view = await page()
    replies[EXPLORER] = answer(500, {})
    await send(view)
    expect(showUndoToast.mock.lastCall?.[0].message).toBe(
      'Linked Session B (2027) to Session A (2026). This page could not be refreshed: reload it to see the links as they are.'
    )
  })

  it('does not wait for ever for the page to be refreshed', async () => {
    const view = await page()
    replies[EXPLORER] = () => new Promise(() => {})
    vi.useFakeTimers()
    const run = view.result.current.edit(LINK)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await act(() => run)
    expect(showUndoToast.mock.lastCall?.[0].message).toContain('could not be refreshed')
    expect(view.result.current.saving).toBe(false)
  })

  it('saves nothing when it already is that way, and refetches', async () => {
    replies[PLAN] = answer(200, plan({ rows: [] }))
    const view = await page()
    await send(view)
    expect(urls()).toEqual([PLAN])
    expect(view.result.current.pending).toBeNull()
    expect(showUndoToast).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('Nothing to change: it already is that way.')
    expect(reads()).toBe(2)
  })

  it('sends one edit for two fast clicks', async () => {
    const view = await page()
    await act(async () => {
      await Promise.all([view.result.current.edit(LINK), view.result.current.edit(LINK)])
    })
    expect(urls()).toEqual([PLAN, ROWS])
  })
})

describe('useLineageEdit: the question', () => {
  it.each([
    ['an older pair', OLDER, 'strong'],
    [
      'something else moves',
      plan({ also_moves: [{ id: '2027:9100001', before: [], after: [], joins: [], words: 'W.' }] }),
      'small',
    ],
  ])('waits for a yes on %s', async (_name, reply, confirm) => {
    replies[PLAN] = answer(200, reply)
    const view = await page()
    const { run } = await asked(view)
    expect(view.result.current.pending?.words.confirm).toBe(confirm)
    expect(view.result.current.saving).toBe(true)
    expect(urls()).toEqual([PLAN])
    const { words } = view.result.current.pending!
    view.rerender()
    expect(view.result.current.pending?.words).toBe(words)
    act(() => view.result.current.pending?.confirm())
    await act(() => run)
    expect(urls()).toEqual([PLAN, ROWS])
    expect(view.result.current.pending).toBeNull()
    expect(view.result.current.saving).toBe(false)
  })

  it('never saves after a no', async () => {
    replies[PLAN] = answer(200, OLDER)
    const view = await page()
    const { run } = await asked(view)
    act(() => view.result.current.pending?.cancel())
    await act(() => run)
    expect(urls()).toEqual([PLAN])
    expect(view.result.current.pending).toBeNull()
    expect(view.result.current.saving).toBe(false)
    expect(said()).toEqual([])
  })

  it('counts leaving the page as a no, and says so', async () => {
    replies[PLAN] = answer(200, OLDER)
    const view = await page()
    const { run } = await asked(view)
    view.unmount()
    await run
    expect(urls()).toEqual([PLAN])
    expect(said()).toEqual(['You left before answering, so nothing was saved.'])
    const next = await page()
    expect(next.result.current.saving).toBe(false)
  })

  it('says the same when the page was left before the question could be asked', async () => {
    let reply = () => {}
    replies[PLAN] = () => new Promise((resolve) => (reply = () => resolve(answer(200, OLDER))))
    const view = await page()
    const run = view.result.current.edit(LINK)
    view.unmount()
    reply()
    await run
    expect(urls()).toEqual([PLAN])
    expect(said()).toEqual(['You left before answering, so nothing was saved.'])
  })
})

const REFRESHED = 'the page has been refreshed'
const UNCLEAR =
  'No clear answer came back, so this may or may not have been saved. Check the session before you try again.'

describe('useLineageEdit: a failure says so, saves nothing more and turns the controls on again', () => {
  it.each<[string, Reply, string]>([
    [
      'a refusal',
      answer(422, { detail: 'Session B is a placeholder.' }),
      'Session B is a placeholder.',
    ],
    [
      'no permission',
      answer(403, { detail: 'Insufficient permissions' }),
      'You do not have permission to link sessions, so nothing was saved.',
    ],
    [
      'signed out',
      answer(401, { detail: 'x' }),
      'You are signed out, so nothing was saved. Sign in and try again.',
    ],
    [
      'a request the server cannot read',
      answer(422, { detail: [{ msg: 'Field required' }] }),
      'The server could not check this change, so nothing was saved. Try again in a minute.',
    ],
    [
      'a server error',
      answer(500, { detail: 'boom' }),
      'The server could not check this change, so nothing was saved. Try again in a minute.',
    ],
    [
      'no answer',
      new TypeError('Failed to fetch'),
      'The server did not answer, so nothing was saved. Check your connection and try again.',
    ],
    [
      'a body that is not JSON',
      notJson(200),
      'The server could not check this change, so nothing was saved. Try again in a minute.',
    ],
    [
      'a plan without its parts',
      answer(200, { rows: [ROW] }),
      'The server could not check this change, so nothing was saved. Try again in a minute.',
    ],
  ])('plan: %s', async (_name, reply, words) => {
    replies[PLAN] = reply
    const view = await page()
    await send(view)
    expect(said()).toEqual([words])
    expect(urls()).toEqual([PLAN])
    expect(showUndoToast).not.toHaveBeenCalled()
    expect(view.result.current.saving).toBe(false)
    expect(view.result.current.pending).toBeNull()
    expect(view.result.current.query.data).toEqual(BODY)
    expect(reads()).toBe('status' in reply && reply.status === 422 ? 2 : 1)
  })

  it.each<[string, Reply, string]>([
    [
      'someone else was first',
      answer(409, { error: 'Someone else just changed this session.' }),
      `Someone else just changed this session; ${REFRESHED}.`,
    ],
    [
      'no permission',
      answer(403, { message: 'x' }),
      'You do not have permission to link sessions, so nothing was saved.',
    ],
    [
      'signed out',
      answer(401, { message: 'x' }),
      'You are signed out, so nothing was saved. Sign in and try again.',
    ],
    [
      'a refused row',
      answer(400, { error: 'session 9100002 in 2027 is not a live session' }),
      'This was not saved: session 9100002 in 2027 is not a live session.',
    ],
    [
      'a refusal without words',
      notJson(404),
      'The server refused this change, so nothing was saved.',
    ],
    [
      'a server error the save itself reports',
      answer(500, { error: 'the edit could not be saved' }),
      'The server could not save this change, so nothing was saved. Try again in a minute.',
    ],
    ['a server error from in between', notJson(502), UNCLEAR],
    ['no answer', new TypeError('Failed to fetch'), UNCLEAR],
    ['a reply cut short', notJson(200), UNCLEAR],
    ['a reply that is not a save', answer(200, { ok: true }), UNCLEAR],
  ])('save: %s', async (_name, reply, words) => {
    replies[ROWS] = reply
    const view = await page()
    await send(view)
    expect(said()).toEqual([words])
    expect(urls()).toEqual([PLAN, ROWS])
    expect(showUndoToast).not.toHaveBeenCalled()
    expect(reads()).toBe(2)
    expect(view.result.current.saving).toBe(false)
    expect(view.result.current.query.data).toEqual(BODY)
    // It may have been saved, so every number on every page may be old.
    expect(everything()).toBe(words === UNCLEAR ? 1 : 0)
  })

  it('does not claim a refresh that failed', async () => {
    const view = await page()
    replies[ROWS] = answer(409, { error: 'x' })
    replies[EXPLORER] = answer(500, {})
    await send(view)
    expect(said()).toEqual([
      'Someone else just changed this session. This page could not be refreshed: reload it to see the links as they are.',
    ])
  })

  it('puts a time limit on each request', async () => {
    const view = await page()
    await send(view)
    for (const [url, init] of fetchWithAuth.mock.calls)
      if (url !== EXPLORER) expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('reports a fault of its own too', async () => {
    replies[PLAN] = answer(200, plan({ price_moves: [null as never] }))
    const view = await page()
    await send(view)
    expect(said()).toEqual([
      'Something went wrong here. Reload the page and check the session before you try again.',
    ])
    expect(view.result.current.saving).toBe(false)
  })
})

describe('useLineageEdit: the server cache', () => {
  it('clears it before the browser reads anything again when the save could not', async () => {
    replies[ROWS] = answer(200, saved({ cache_cleared: false }))
    let cleared = () => {}
    replies[CLEAR] = () => new Promise((resolve) => (cleared = () => resolve(answer(200, {}))))
    const view = await page()
    const run = view.result.current.edit(LINK)
    await waitFor(() => expect(urls()).toEqual([PLAN, ROWS, CLEAR]))
    expect(fetchWithAuth.mock.lastCall?.[1]).toMatchObject({ method: 'POST' })
    expect(everything()).toBe(0)
    cleared()
    await act(() => run)
    expect(everything()).toBe(1)
    expect(showUndoToast.mock.lastCall?.[0].message).not.toContain('Other pages')
  })

  it.each<[string, Reply]>([
    ['refused', answer(503, {})],
    ['unanswered', new TypeError('Failed to fetch')],
  ])('says other pages may be behind when that is %s too', async (_name, reply) => {
    replies[ROWS] = answer(200, saved({ cache_cleared: false }))
    replies[CLEAR] = reply
    const view = await page()
    await send(view)
    expect(everything()).toBe(1)
    expect(showUndoToast.mock.lastCall?.[0].message).toBe(
      'Linked Session B (2027) to Session A (2026). Other pages may show the old numbers for up to two hours.'
    )
    expect(showUndoToast.mock.lastCall?.[0].ms).toBe(8000)
  })

  it('keeps a warning about old numbers up as long as a failure, after an Undo too', async () => {
    const view = await page()
    await send(view)
    expect(showUndoToast.mock.lastCall?.[0].ms).toBeUndefined()
    replies[ROWS] = answer(200, saved({ cache_cleared: false }))
    replies[CLEAR] = answer(503, {})
    await undo()
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Undone. It is back as it was. Other pages may show the old numbers for up to two hours.',
        { duration: 8000 }
      )
    )
  })
})

const BY_HAND = 'Check the session and change it back by hand if you still want to.'

describe('useLineageEdit: Undo', () => {
  it('sends the changes turned round with the revision the save returned', async () => {
    const view = await page()
    await send(view)
    await undo()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Undone. It is back as it was.'))
    expect(sent()[2]).toEqual({
      url: ROWS,
      body: {
        edit: 'link',
        undo: true,
        subject: { year: 2027, cm_id: 9100002 },
        revision: '5:v2',
        rows: [{ ...IMAGE, op: 'delete', expect: 'v2' }],
      },
    })
    expect(everything()).toBe(2)
    expect(showUndoToast).toHaveBeenCalledTimes(1)
  })

  it('restores an unlinked row with its season and note', async () => {
    const before = { ...IMAGE, lineage_season: 2026, note: 'Ran in December', updated: 'v1' }
    replies[ROWS] = answer(
      200,
      saved({ changes: [{ year: 2027, session_cm_id: 9100002, before, after: null }] })
    )
    const view = await page()
    await send(view, UNLINK)
    await undo()
    await waitFor(() => expect(sent()).toHaveLength(3))
    expect(sent()[2]?.body).toMatchObject({
      edit: 'unlink',
      undo: true,
      rows: [{ op: 'upsert', lineage_season: 2026, note: 'Ran in December', expect: null }],
    })
  })

  it('turns the controls off while it runs', async () => {
    const view = await page()
    await send(view)
    let reply = () => {}
    replies[ROWS] = () => new Promise((resolve) => (reply = () => resolve(answer(200, saved()))))
    await undo()
    expect(view.result.current.saving).toBe(true)
    await send(view)
    expect(urls()).toEqual([PLAN, ROWS, ROWS])
    reply()
    await waitFor(() => expect(view.result.current.saving).toBe(false))
  })

  it.each<[string, Reply, string]>([
    [
      'someone else changed a link: the server words, whole',
      answer(409, {
        error: `Someone else just changed a link, so this wasn't undone. ${BY_HAND}`,
      }),
      `Someone else just changed a link, so this wasn't undone. ${BY_HAND}`,
    ],
    [
      'the session is gone',
      answer(400, { error: 'session 9100002 in 2027 is not a live session' }),
      "That session is gone from CampMinder, so this can't be undone.",
    ],
    [
      'another refusal',
      answer(400, { error: 'rows[0].role: x' }),
      "This wasn't undone: rows[0].role: x.",
    ],
    [
      'no permission',
      answer(403, {}),
      "You do not have permission to link sessions, so this wasn't undone.",
    ],
    ['signed out', answer(401, {}), "You are signed out, so this wasn't undone."],
    [
      'a server error',
      answer(500, { error: 'the edit could not be saved' }),
      `The server could not undo this. ${BY_HAND}`,
    ],
    ['a refusal without words', notJson(404), `The server refused to undo this. ${BY_HAND}`],
    [
      'no answer',
      new TypeError('Failed to fetch'),
      `No clear answer came back, so this may or may not have been undone. ${BY_HAND}`,
    ],
    [
      'a reply cut short',
      notJson(200),
      `No clear answer came back, so this may or may not have been undone. ${BY_HAND}`,
    ],
  ])('%s', async (_name, reply, words) => {
    const view = await page()
    await send(view)
    const before = reads()
    replies[ROWS] = reply
    await undo()
    await waitFor(() => expect(said()).toEqual([words]))
    expect(reads()).toBe(before + 1)
    expect(toast.success).not.toHaveBeenCalled()
    expect(view.result.current.saving).toBe(false)
  })

  it('still works, and still reports, after the page was left', async () => {
    const view = await page()
    await send(view)
    view.unmount()
    await undo()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Undone. It is back as it was.'))
    replies[ROWS] = answer(500, { error: 'x' })
    await undo()
    await waitFor(() => expect(said()).toEqual([`The server could not undo this. ${BY_HAND}`]))
  })

  it('holds the controls of a page opened again while it runs', async () => {
    const first = await page()
    await send(first)
    first.unmount()
    let reply = () => {}
    replies[ROWS] = () => new Promise((resolve) => (reply = () => resolve(answer(200, saved()))))
    await undo()
    const second = await page()
    expect(second.result.current.saving).toBe(true)
    reply()
    await waitFor(() => expect(second.result.current.saving).toBe(false))
  })

  it('says so when another change is open', async () => {
    const view = await page()
    await send(view)
    replies[PLAN] = answer(200, OLDER)
    const { run } = await asked(view)
    await undo()
    expect(said()).toEqual([`This wasn't undone, because another change is still open. ${BY_HAND}`])
    expect(urls()).toEqual([PLAN, ROWS, PLAN])
    act(() => view.result.current.pending?.cancel())
    await act(() => run)
  })
})
