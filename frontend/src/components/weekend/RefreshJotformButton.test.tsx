/**
 * `Refresh Jotform` (kindred#3666): the adult weekend's twin of Refresh
 * Housing, in the same header slot. The run detection is `useJotformPull`'s
 * and is tested there; this pins the button's four states around it.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { JOTFORM_SYNC_ID } from '../../hooks/useJotformAdmin'
import { RefreshJotformButton } from './RefreshJotformButton'

const send = vi.fn()
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    send: (...args: unknown[]) => send(...args) as unknown,
    authStore: { token: 'test-jwt', isValid: true, onChange: () => () => {}, clear: vi.fn() },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))

const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  }),
}))

// The season on screen, not the primary: after the October rollover the adult
// weekends belong to the prior season.
let viewedYear = 2026
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => viewedYear }))

let job: { status: string; end_time?: string; error?: string; year?: number }
const POST = '/api/custom/sync/jotform-submissions'
const posts = () => send.mock.calls.filter((call) => String(call[0]).startsWith(POST))

function renderButton() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <RefreshJotformButton />
    </QueryClientProvider>
  )
}

const button = () => screen.getByRole('button', { name: /Refresh Jotform/ })

async function pressAndConfirm() {
  await waitFor(() => expect(send).toHaveBeenCalled())
  fireEvent.click(button())
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Start refresh' }))
    await vi.advanceTimersByTimeAsync(0)
  })
}

async function poll() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3100)
  })
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.clearAllMocks()
  viewedYear = 2026
  job = { status: 'success', end_time: '2026-09-24T08:00:00Z' }
  send.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/api/custom/sync/status'
        ? { [JOTFORM_SYNC_ID]: { ...job }, _configured_year: 2027 }
        : { status: 'started' }
    )
  )
})

afterEach(() => {
  vi.useRealTimers()
})

describe('RefreshJotformButton', () => {
  it('has the look of Refresh Housing: same button, icon, short and full words', () => {
    renderButton()
    expect(button().className).toBe(BUTTON_LOOK.lodgePrimaryNav)
    expect(button().querySelector('svg.lucide-refresh-cw')).not.toBeNull()
    expect(button().querySelector('.nav-text-short')).toHaveTextContent(/^Refresh$/)
    expect(button().querySelector('.nav-text-full')).toHaveTextContent(/^Refresh Jotform$/)
  })

  it('asks first, and says it covers every adult weekend of the season', () => {
    renderButton()
    fireEvent.click(button())
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(/every adult weekend/i)
    expect(dialog).toHaveTextContent(/2026/)
    expect(dialog).toHaveTextContent(/keep working/i)
    expect(posts()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(posts()).toHaveLength(0)
  })

  it('pulls the season on screen, shows it running in place, then says it worked', async () => {
    renderButton()
    await pressAndConfirm()
    await waitFor(() => expect(posts()).toEqual([[`${POST}?year=2026`, { method: 'POST' }]]))
    expect(await screen.findByText('Refreshing Jotform…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Refresh Jotform/ })).toBeNull()
    expect(toastSuccess).not.toHaveBeenCalled()

    job = { status: 'success', end_time: '2026-09-24T09:00:00Z', year: 2026 }
    await poll()
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1))
    expect(toastSuccess.mock.calls[0]?.[0]).toBe(
      'Jotform refreshed for every adult weekend in 2026'
    )
    expect(toastError).not.toHaveBeenCalled()
    expect(button()).toBeInTheDocument()
  })

  it('says so when the run failed', async () => {
    renderButton()
    await pressAndConfirm()
    job = {
      status: 'failed',
      end_time: '2026-09-24T09:00:00Z',
      error: 'jotform form 1: timeout',
      year: 2026,
    }
    await poll()
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(toastError.mock.calls[0]?.[0]).toBe(
      'Jotform refresh failed. Some submissions may be missing.'
    )
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(button()).toBeInTheDocument()
  })

  it('comes back to rest when the server refuses the pull', async () => {
    send.mockImplementation((path: string) =>
      path === '/api/custom/sync/status'
        ? Promise.resolve({ [JOTFORM_SYNC_ID]: { ...job } })
        : Promise.reject(new Error('Sync already in progress'))
    )
    renderButton()
    await pressAndConfirm()
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(button()).toBeInTheDocument()
  })
})
