import { describe, expect, it, vi } from 'vitest'
import { editRunning, oneEdit, onEditRunning } from './oneEdit'

describe('oneEdit', () => {
  it('runs one edit at a time and says when another was turned away', async () => {
    let finish = () => {}
    const first = oneEdit(() => new Promise<void>((resolve) => (finish = resolve)))
    expect(editRunning()).toBe(true)
    const second = vi.fn(() => Promise.resolve())
    expect(await oneEdit(second)).toBe(false)
    expect(second).not.toHaveBeenCalled()
    finish()
    expect(await first).toBe(true)
    expect(editRunning()).toBe(false)
    expect(await oneEdit(second)).toBe(true)
  })

  it('opens again after an edit that threw', async () => {
    await expect(oneEdit(() => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(editRunning()).toBe(false)
  })

  it('tells its listeners when it starts and when it ends', async () => {
    const heard: boolean[] = []
    const stop = onEditRunning(() => heard.push(editRunning()))
    await oneEdit(() => Promise.resolve())
    stop()
    await oneEdit(() => Promise.resolve())
    expect(heard).toEqual([true, false])
  })
})
