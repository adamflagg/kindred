/** Pre-Check and Check Bunking: a check that fails is told to the header, which says so under its band. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const service = vi.hoisted(() => ({ preValidateRequests: vi.fn(), validateBunking: vi.fn() }))
vi.mock('../services/solver', () => ({ solverService: service }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../hooks/useSessionList', () => ({ useSessionList: () => ({ data: [] }) }))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))

import { ApiError } from '../services/apiError'
import PreValidateRequestsButton from './PreValidateRequestsButton'
import ValidateBunkingButton from './ValidateBunkingButton'

// What is asked for in the window; how it looks is PostValidationResultsModal's own test.
vi.mock('./PostValidationResultsModal', () => ({
  default: ({
    results,
    onRecheck,
  }: {
    results: { validated_at: string }
    onRecheck: () => void
  }) => <button onClick={onRecheck}>checked {results.validated_at}</button>,
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe.each([
  ['Pre-Check', PreValidateRequestsButton, service.preValidateRequests, 'bg-accent'],
  ['Check Bunking', ValidateBunkingButton, service.validateBunking, 'bg-sky-200'],
] as const)('%s', (name, Button, call, colour) => {
  const draw = (onFailed: (words: string | null) => void) =>
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <Button sessionCmId={1000001} year={2026} onFailed={onFailed} />
        </QueryClientProvider>
      </MemoryRouter>
    )
  const button = () => screen.getByRole('button', { name: new RegExp(name) })

  it('is a step of the strip, in its colour', () => {
    draw(vi.fn())
    expect(button().parentElement).toHaveClass(colour)
  })

  const api = (status: number, detail: string) =>
    new ApiError(`Validation API error: ${JSON.stringify({ detail })}`, status)

  it.each([
    ['a server fault', api(500, 'Internal server error'), "couldn't run. Try again in a minute."],
    [
      'a restart',
      new ApiError('<html>Bad Gateway</html>', 502),
      "couldn't run. Try again in a minute.",
    ],
    [
      'the database refusing the server',
      api(403, 'Forbidden'),
      "couldn't run. Try again in a minute.",
    ],
    [
      'a dropped connection',
      new TypeError('Failed to fetch'),
      "couldn't run: the server did not answer. Check your connection and try again.",
    ],
    [
      'an ended sign-in',
      api(401, 'Authentication required'),
      "couldn't run: you are signed out. Sign in and try again.",
    ],
    [
      'a permission taken away',
      api(403, 'Permission required: bunking.manage'),
      "couldn't run: you don't have permission to run it. Ask an admin.",
    ],
    [
      'a session that is gone',
      api(404, 'This session was not found for year 2026.'),
      "couldn't run: this session is no longer in the 2026 data. Pick another session.",
    ],
    [
      'a session that was cancelled',
      api(404, "This session was cancelled, so its board can't be changed."),
      "couldn't run: this session is no longer in the 2026 data. Pick another session.",
    ],
  ])('says in plain words, with its name, why it failed: %s', async (_why, error, words) => {
    call.mockRejectedValue(error)
    const onFailed = vi.fn()
    draw(onFailed)
    await userEvent.click(button())
    await waitFor(() => expect(onFailed).toHaveBeenLastCalledWith(`${name} ${words}`))
    // What the server really said is for the console.
    expect(console.error).toHaveBeenCalledWith(expect.any(String), error)
  })

  it('clears it on the next try, and draws no box between the buttons', async () => {
    call.mockRejectedValue(new Error('The server is down'))
    const onFailed = vi.fn()
    const { container } = draw(onFailed)
    await userEvent.click(button())
    await waitFor(() => expect(onFailed).toHaveBeenLastCalledWith(expect.any(String)))
    expect(container).not.toHaveTextContent("couldn't run")
    expect(button()).toBeEnabled()

    call.mockReturnValue(new Promise(() => undefined))
    await userEvent.click(button())
    expect(onFailed).toHaveBeenLastCalledWith(null)
    expect(screen.getByRole('button')).toBeDisabled()
    expect(screen.getByRole('button')).toHaveTextContent('Checking...')
  })
})

it('checks again when the window of Check Bunking asks to', async () => {
  service.preValidateRequests.mockResolvedValue({})
  service.validateBunking
    .mockResolvedValueOnce({ validated_at: 'first' })
    .mockResolvedValue({ validated_at: 'second' })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ValidateBunkingButton sessionCmId={1000001} year={2026} onFailed={vi.fn()} />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: /Check Bunking/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'checked first' }))
  expect(await screen.findByRole('button', { name: 'checked second' })).toBeInTheDocument()
})
