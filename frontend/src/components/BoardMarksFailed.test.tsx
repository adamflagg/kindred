/** What the cards of the bunking board could not be given: the request marks, and last year's cabins. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import { CamperHistoryProvider } from '../providers/CamperHistoryProvider'
import { useBunkRequestContext, useCamperHistoryContext } from '../hooks'
import { emptyCamperSatisfaction } from '../types/satisfaction'
import { queryKeys } from '../utils/queryKeys'
import BoardMarksFailed from './BoardMarksFailed'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))

const EMMA = 1000001
const down = vi.hoisted(() => ({ marks: false, history: false, requests: false }))
const asked = vi.hoisted(() => ({ marks: 0, history: 0 }))
/** While set, a read waits for it before it answers. */
const wait = vi.hoisted(() => ({ until: null as Promise<void> | null }))

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth }) }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: async () => {
        await wait.until
        if (name === 'bunk_requests') {
          return down.requests ? Promise.reject(new Error('server error')) : Promise.resolve([])
        }
        if (name === 'persons') {
          asked.history += 1
          return down.history
            ? Promise.reject(new Error('server error'))
            : Promise.resolve([{ id: 'pemma0000000001', cm_id: EMMA }])
        }
        return Promise.resolve([
          {
            id: 'a1',
            person: 'pemma0000000001',
            year: 2025,
            expand: {
              session: { name: 'Session 2', session_type: 'main', start_date: '', end_date: '' },
              bunk: { name: 'G-4' },
            },
          },
        ])
      },
    }),
  },
}))

function Card() {
  const unmet = useBunkRequestContext().getSatisfiedRequestInfo(EMMA).flags.parent_min_one_violation
  const cabin = useCamperHistoryContext().getLastYearHistory(EMMA)?.bunkName
  return <p>{`Emma ${unmet ? 'unmet' : 'no mark'} ${cabin ?? 'no cabin'}`}</p>
}

function renderBoard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <BunkRequestProvider sessionCmId={1000010}>
        <CamperHistoryProvider sessionCmId={1000010} camperPersonIds={[EMMA]}>
          <BoardMarksFailed />
          <Card />
        </CamperHistoryProvider>
      </BunkRequestProvider>
    </QueryClientProvider>
  )
  return qc
}

beforeEach(() => {
  Object.assign(down, { marks: false, history: false, requests: false })
  Object.assign(asked, { marks: 0, history: 0 })
  wait.until = null
  fetchWithAuth.mockImplementation(async () => {
    asked.marks += 1
    await wait.until
    if (down.marks) return new Response('', { status: 500 })
    const emma = emptyCamperSatisfaction(EMMA)
    emma.flags.parent_min_one_violation = true
    return new Response(JSON.stringify({ campers: { [EMMA]: emma } }))
  })
})

describe('BoardMarksFailed', () => {
  it('says nothing when both reads answered', async () => {
    renderBoard()
    expect(await screen.findByText('Emma unmet G-4')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it.each([
    [{ marks: true }, "Couldn't load the request marks, so the cards don't show them."],
    [{ history: true }, "Couldn't load last year's cabins, so the cards don't show them."],
    [
      { marks: true, history: true },
      "Couldn't load the request marks and last year's cabins, so the cards don't show them.",
    ],
  ])('names what the cards are missing: %o', async (failing, words) => {
    Object.assign(down, failing)
    renderBoard()
    expect(await screen.findByText(words)).toBeInTheDocument()
  })

  it('asks again for what failed only, and goes once it is there', async () => {
    down.marks = true
    renderBoard()
    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(await screen.findByText('Emma no mark G-4')).toBeInTheDocument()

    down.marks = false
    fireEvent.click(again)
    expect(await screen.findByText('Emma unmet G-4')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(asked).toEqual({ marks: 2, history: 1 })
  })

  it("brings last year's cabins back on Try again", async () => {
    down.history = true
    renderBoard()
    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(await screen.findByText('Emma unmet no cabin')).toBeInTheDocument()

    down.history = false
    fireEvent.click(again)
    expect(await screen.findByText('Emma unmet G-4')).toBeInTheDocument()
    expect(asked).toEqual({ marks: 1, history: 2 })
  })

  it.each([
    [{ marks: true }, /Couldn't load the request marks/],
    [{ history: true }, /Couldn't load last year's cabins/],
  ])('stays while it asks again, and goes with the answer: %o', async (failing, words) => {
    Object.assign(down, failing)
    const qc = renderBoard()
    const again = await screen.findByRole('button', { name: 'Try again' })

    let answer = () => {}
    wait.until = new Promise((resolve) => {
      answer = resolve
    })
    fireEvent.click(again)
    await waitFor(() => expect(qc.isFetching()).toBe(1))
    // What the running read changed is drawn by now.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(screen.getByText(words)).toBeInTheDocument()

    Object.assign(down, { marks: false, history: false })
    answer()
    expect(await screen.findByText('Emma unmet G-4')).toBeInTheDocument()
    expect(screen.queryByText(words)).not.toBeInTheDocument()
  })

  it('keeps the marks it had when a later refresh fails, and says they may be old', async () => {
    const qc = renderBoard()
    expect(await screen.findByText('Emma unmet G-4')).toBeInTheDocument()

    down.marks = true
    await act(() => qc.invalidateQueries({ queryKey: queryKeys.satisfactionPrefix() }))
    expect(
      await screen.findByText(
        'The last refresh of the request marks failed, so they may be out of date.'
      )
    ).toBeInTheDocument()
    expect(screen.getByText('Emma unmet G-4')).toBeInTheDocument()
  })

  it('says both when one was never read and the other is old', async () => {
    down.history = true
    const qc = renderBoard()
    expect(await screen.findByText('Emma unmet no cabin')).toBeInTheDocument()

    down.marks = true
    await act(() => qc.invalidateQueries({ queryKey: queryKeys.satisfactionPrefix() }))
    expect(
      await screen.findByText(
        "Couldn't load last year's cabins, so the cards don't show them. The last refresh of the request marks failed, so they may be out of date."
      )
    ).toBeInTheDocument()
  })

  it('says nothing when only the list of requests failed: no card draws anything from it', async () => {
    down.requests = true
    renderBoard()
    expect(await screen.findByText('Emma unmet G-4')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    )
  })
})
