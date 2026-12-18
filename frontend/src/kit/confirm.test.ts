import { afterEach, describe, expect, it, vi } from 'vitest'

import { askConfirm } from './confirm'

describe('askConfirm', () => {
  afterEach(() => vi.restoreAllMocks())

  it("returns window.confirm's answer and passes the message", () => {
    const spy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    expect(askConfirm('Clear all assignments?')).toBe(true)
    expect(spy).toHaveBeenCalledWith('Clear all assignments?')
    spy.mockReturnValue(false)
    expect(askConfirm('Again?')).toBe(false)
  })
})
