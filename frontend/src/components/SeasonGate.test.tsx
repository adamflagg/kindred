/**
 * Every page waits for the season, and the server that knows it is away for a few seconds in each deploy. These run the
 * real provider, the real season read and the app's own retry rule; only the wire is made up.
 */
import { useEffect } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentYearProvider } from '../contexts/CurrentYearContext'
import { useYear } from '../hooks/useCurrentYear'
import { queryKeys } from '../utils/queryKeys'
import { retryRead } from '../utils/queryRetry'
import { SeasonGate } from './SeasonGate'

const send = vi.hoisted(() => vi.fn())
vi.mock('../lib/pocketbase', () => ({
  pb: { send, authStore: { isValid: true, onChange: () => () => undefined } },
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))

const answer = { _configured_year: 2027 }
const refuse = (status: number) => Object.assign(new Error('sync status'), { status })
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

const pageDrawnAfresh = vi.fn()

/** What a page without a season says: a zero that is not the answer. */
function Page() {
  const year = useYear()
  useEffect(() => void pageDrawnAfresh(), [])
  return <p>{year === 0 ? '0 family & adult weekends' : `The ${year} season`}</p>
}

let client: QueryClient
const tree = () => (
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <CurrentYearProvider>
        <SeasonGate>
          <Page />
        </SeasonGate>
      </CurrentYearProvider>
    </MemoryRouter>
  </QueryClientProvider>
)
const open = () => render(tree())
const failed = () => screen.queryByText(/Failed to load season data/)
const tryAgain = () => screen.getByRole('button', { name: 'Try again' })

/** The server is away until `seconds` have passed. */
function awayFor(seconds: number) {
  const back = Date.now() + seconds * 1000
  send.mockImplementation(() =>
    Date.now() < back ? Promise.reject(refuse(502)) : Promise.resolve(answer)
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  send.mockReset()
  pageDrawnAfresh.mockClear()
  client = new QueryClient({
    defaultOptions: { queries: { retry: retryRead, retryDelay: 1000, staleTime: 30 * 60 * 1000 } },
  })
})
afterEach(() => void vi.useRealTimers())

describe('SeasonGate', () => {
  it('shows the page as soon as the season is known', async () => {
    send.mockResolvedValue(answer)
    open()
    await pass(0)
    expect(screen.getByText('The 2027 season')).toBeInTheDocument()
  })

  it('away for 4 seconds: the page fills in by itself, with no error and no zero on the way', async () => {
    awayFor(4)
    open()
    for (let t = 0; t < 6; t += 0.5) {
      expect(screen.queryByText(/0 family/)).toBeNull()
      expect(failed()).toBeNull()
      await pass(500)
    }
    expect(screen.getByText('The 2027 season')).toBeInTheDocument()
  })

  it('away for 12 seconds: one error says the page is still asking, then the page fills in by itself', async () => {
    awayFor(12)
    open()
    await pass(8000)
    expect(screen.queryByText(/0 family/)).toBeNull()
    expect(failed()).toHaveTextContent(/isn't answering.*keeps asking/)
    expect(tryAgain()).toBeInTheDocument()
    await pass(8000)
    expect(screen.getByText('The 2027 season')).toBeInTheDocument()
    expect(failed()).toBeNull()
  })

  it('Try again asks for the season at once', async () => {
    send.mockRejectedValue(refuse(502))
    open()
    await pass(8000) // between two asks
    send.mockReset().mockResolvedValue(answer)
    fireEvent.click(tryAgain())
    await pass(0)
    expect(screen.getByText('The 2027 season')).toBeInTheDocument()
  })

  it('Try again while the server is still away goes back to loading, then says so again', async () => {
    send.mockRejectedValue(refuse(502))
    open()
    await pass(8000)
    fireEvent.click(tryAgain())
    expect(failed()).toBeNull()
    await pass(8000)
    expect(failed()).toBeInTheDocument()
  })

  it('a refused read says so at once, is not asked again by itself, and Try again asks once more', async () => {
    send.mockRejectedValue(refuse(403))
    open()
    await pass(0)
    expect(failed()).toHaveTextContent('season data: the server refused the request.')
    expect(failed()).not.toHaveTextContent(/keeps asking/)
    await pass(60_000)
    expect(send).toHaveBeenCalledTimes(1)
    fireEvent.click(tryAgain())
    await pass(0)
    expect(send).toHaveBeenCalledTimes(2)
    expect(failed()).toBeInTheDocument()
  })

  it('comes good, with no error, when another reader of the same cache entry keeps failing beside it', async () => {
    // The header's CSV indicator reads the season's cache entry through fetchQuery, which never retries, and asks again.
    const reader = () =>
      void client
        .fetchQuery({ queryKey: queryKeys.syncStatus(), queryFn: () => send() })
        .catch(() => undefined)
    awayFor(4)
    reader()
    open()
    for (let t = 0; t < 8; t += 0.5) {
      if (t > 0 && t < 4) reader()
      expect(failed()).toBeNull()
      await pass(500)
    }
    expect(screen.getByText('The 2027 season')).toBeInTheDocument()
  })

  describe('a request that hangs: no answer and no failure either', () => {
    const hang = () => new Promise(() => undefined)

    it('Try again sends a new one', async () => {
      send.mockImplementationOnce(hang)
      open()
      await pass(8000)
      send.mockResolvedValue(answer)
      fireEvent.click(tryAgain())
      await pass(0)
      expect(screen.getByText('The 2027 season')).toBeInTheDocument()
    })

    it('is given up on, and the page fills in by itself', async () => {
      send.mockImplementationOnce(hang).mockImplementationOnce(hang).mockResolvedValue(answer)
      open()
      await pass(15_000)
      expect(failed()).toHaveTextContent(/keeps asking/)
      await pass(10_000)
      expect(screen.getByText('The 2027 season')).toBeInTheDocument()
    })
  })

  it('keeps an open page when Refresh Cache empties the cache and the server is away', async () => {
    send.mockResolvedValue(answer)
    const view = open()
    await pass(0)
    client.clear()
    awayFor(12)
    view.rerender(tree())
    await pass(14_000)
    expect(screen.getByText('The 2027 season')).toBeInTheDocument()
    expect(pageDrawnAfresh).toHaveBeenCalledTimes(1) // so nothing typed or opened on it is lost
    expect(send.mock.calls.length).toBeGreaterThan(3) // it was away, and was asked again
    expect(send.mock.calls.length).toBeLessThan(14)
  })

  it('comes good when the server goes away just after a sign-in', async () => {
    send.mockRejectedValue(refuse(401)) // not signed in yet
    open()
    await pass(0)
    awayFor(8)
    void client.invalidateQueries({ queryKey: queryKeys.syncStatus() }) // what the sign-in does
    await pass(7000)
    expect(failed()).toHaveTextContent(/isn't answering/)
    await pass(5000)
    expect(screen.getByText('The 2027 season')).toBeInTheDocument()
  })
})
