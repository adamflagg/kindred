/** Pre-Check and Check Bunking: a check that fails is told to the header, which says so under its band. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const service = vi.hoisted(() => ({ preValidateRequests: vi.fn(), validateBunking: vi.fn() }))
vi.mock('../services/solver', () => ({ solverService: service }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../hooks/useSessionList', () => ({ useSessionList: () => ({ data: [] }) }))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))

import PreValidateRequestsButton from './PreValidateRequestsButton'
import ValidateBunkingButton from './ValidateBunkingButton'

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
      <QueryClientProvider client={new QueryClient()}>
        <Button sessionCmId={1000001} year={2026} onFailed={onFailed} />
      </QueryClientProvider>
    )
  const button = () => screen.getByRole('button', { name: new RegExp(name) })

  it('is a step of the strip, in its colour', () => {
    draw(vi.fn())
    expect(button().parentElement).toHaveClass(colour)
  })

  it('tells what failed, clears it on the next try, and draws no box between the buttons', async () => {
    call.mockRejectedValue(new Error('The server is down'))
    const onFailed = vi.fn()
    const { container } = draw(onFailed)
    await userEvent.click(button())
    await waitFor(() => expect(onFailed).toHaveBeenLastCalledWith('The server is down'))
    expect(container).not.toHaveTextContent('The server is down')
    expect(button()).toBeEnabled()

    call.mockReturnValue(new Promise(() => undefined))
    await userEvent.click(button())
    expect(onFailed).toHaveBeenLastCalledWith(null)
    expect(screen.getByRole('button')).toBeDisabled()
    expect(screen.getByRole('button')).toHaveTextContent('Checking...')
  })
})
