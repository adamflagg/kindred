import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useRegistrationMetrics } from './useMetrics'
import { useWaitingForApproval } from './useWaitingForApproval'

vi.mock('./useMetrics', () => ({ useRegistrationMetrics: vi.fn() }))
const read = vi.mocked(useRegistrationMetrics)

const serve = (count: number | undefined, isPlaceholderData = false) =>
  read.mockReturnValue({
    data: count === undefined ? undefined : { total_enrolled: count },
    isPlaceholderData,
  } as unknown as ReturnType<typeof useRegistrationMetrics>)

const waiting = (live: boolean) =>
  renderHook(() => useWaitingForApproval(2027, { sessionTypes: 'main' }, live)).result.current

describe('useWaitingForApproval', () => {
  beforeEach(() => read.mockReset())

  it('counts the campers who applied, in the scope it is given', () => {
    serve(26)
    expect(waiting(true)).toBe(26)
    expect(read).toHaveBeenCalledWith(2027, { sessionTypes: 'main', statuses: 'applied' })
  })

  it('says nothing for 25 or fewer, which is an ordinary day', () => {
    serve(25)
    expect(waiting(true)).toBeNull()
  })

  it('asks nothing of a season that is over', () => {
    serve(400)
    expect(waiting(false)).toBeNull()
    expect(read).toHaveBeenCalledWith(0, expect.anything())
  })

  it('waits for this scope instead of showing the last one', () => {
    serve(400, true)
    expect(waiting(true)).toBeNull()
    serve(undefined)
    expect(waiting(true)).toBeNull()
  })
})
