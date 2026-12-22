import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditRequest } from './lineageIndex'
import { useEditGate } from './useEditGate'

const KEEP: EditRequest = { action: 'keep', year: 2027, cm_id: 9100001 }
const settle = vi.fn<() => Promise<void> | null>(() => null)
let finish: () => void
let fail: (why: Error) => void
const onEdit = vi.fn(
  (_: EditRequest) =>
    new Promise<void>((resolve, reject) => {
      finish = resolve
      fail = reject
    })
)
const mount = (saving = false) =>
  renderHook((p: { saving: boolean }) => useEditGate(onEdit, p.saving, settle), {
    initialProps: { saving },
  })

beforeEach(() => {
  vi.clearAllMocks()
  settle.mockReturnValue(null)
})

describe('useEditGate', () => {
  it('is no gate at all without onEdit', () => {
    const { result } = renderHook(() => useEditGate(undefined, false, settle))
    expect(result.current.edit).toBeUndefined()
  })

  it('lets one edit through at a time, two clicks of one render too', async () => {
    const { result } = mount()
    const { edit } = result.current
    act(() => {
      void edit?.(KEEP)
      void edit?.(KEEP)
    })
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(result.current.busy).toBe(true)
    await act(async () => finish())
    expect(result.current.busy).toBe(false)
    act(() => void result.current.edit?.(KEEP))
    expect(onEdit).toHaveBeenCalledTimes(2)
  })

  it('is shut while the page says a save runs', () => {
    const { result } = mount(true)
    expect(result.current.busy).toBe(true)
    void result.current.edit?.(KEEP)
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('opens again after a failure, and does not hide it', async () => {
    const { result } = mount()
    let saved: Promise<void> | undefined
    act(() => {
      saved = result.current.edit?.(KEEP)
    })
    const told = expect(saved).rejects.toThrow('no luck')
    await act(async () => {
      fail(new Error('no luck'))
      await told
    })
    expect(result.current.busy).toBe(false)
  })

  it('waits for a scroll of the page itself, and is shut meanwhile', async () => {
    let still = () => {}
    settle.mockReturnValue(new Promise((resolve) => (still = resolve)))
    const { result } = mount()
    act(() => void result.current.edit?.(KEEP))
    expect(onEdit).not.toHaveBeenCalled()
    expect(result.current.busy).toBe(true)
    await act(async () => still())
    expect(onEdit).toHaveBeenCalledWith(KEEP)
  })
})
