/** The look for a repeat waits on the server, and staff may have moved on before it answers. */
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { BunkRequestsResponse } from '../types/pocketbase-types'
import { useRepeatCheck } from './useRepeatCheck'

const find = vi.hoisted(() => vi.fn())
vi.mock('../utils/requestRepeats', () => ({ findRepeatedRequest: find }))
const toasts = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('../kit/toast', () => ({ toast: toasts }))

const request = { id: 'a', requester_id: 201, session_id: 1, year: 2026 } as BunkRequestsResponse
const existing = { id: 'b' } as BunkRequestsResponse
const updates = { requestee_id: 102 }
const save = vi.fn()

/** One edit whose look is still out, and the way to answer it. */
function pending() {
  let answer!: (found: BunkRequestsResponse | undefined) => void
  find.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const view = renderHook(({ scope }) => useRepeatCheck(save, scope), {
    initialProps: { scope: 'Theodore' },
  })
  void act(() => void view.result.current.update(request, updates))
  return { ...view, answer: (found?: BunkRequestsResponse) => act(async () => answer(found)) }
}

beforeEach(() => {
  save.mockReset()
  toasts.error.mockReset()
})

describe('useRepeatCheck', () => {
  it('holds an edit that repeats another', async () => {
    const { result, answer } = pending()
    await answer(existing)
    expect(result.current.held).toEqual({ request, updates, existing })
    expect(save).not.toHaveBeenCalled()
  })

  it("never asks over the next camper, but says the last one's edit was not saved", async () => {
    const { result, rerender, answer } = pending()
    rerender({ scope: 'Vikram' })
    await answer(existing)
    expect(result.current.held).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(toasts.error).toHaveBeenCalledWith(
      'Not saved: this camper already has the same request.'
    )
  })

  it('says so too when the window is gone', async () => {
    const { unmount, answer } = pending()
    unmount()
    await answer(existing)
    expect(toasts.error).toHaveBeenCalledTimes(1)
  })

  it('still saves an edit that repeats nothing after staff moved on', async () => {
    const { rerender, answer } = pending()
    rerender({ scope: 'Vikram' })
    await answer()
    await waitFor(() => expect(save).toHaveBeenCalledWith({ id: 'a', request, updates }))
    expect(toasts.error).not.toHaveBeenCalled()
  })

  it('drops the question when staff move on without an answer', async () => {
    const { result, rerender, answer } = pending()
    await answer(existing)
    rerender({ scope: 'Vikram' })
    expect(result.current.held).toBeNull()
    rerender({ scope: 'Theodore' })
    expect(result.current.held).toBeNull()
  })
})
