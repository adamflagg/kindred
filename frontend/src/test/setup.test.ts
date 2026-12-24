import { afterEach, describe, expect, it, vi } from 'vitest'

// setup.ts stubs the browser features jsdom lacks, so a test run's output holds
// real warnings only. jsdom reports a missing feature as a `jsdomError` on the
// window's virtual console, which the console mock in setup.ts cannot catch.
interface VirtualConsole {
  on(event: 'jsdomError', listener: (error: Error) => void): void
  removeListener(event: 'jsdomError', listener: (error: Error) => void): void
}

const { jsdom } = globalThis as unknown as { jsdom?: { virtualConsole: VirtualConsole } }
const virtualConsole = jsdom?.virtualConsole

const reported: string[] = []
const record = (error: Error) => reported.push(error.message)

describe('test setup browser stubs', () => {
  virtualConsole?.on('jsdomError', record)
  afterEach(() => {
    reported.length = 0
  })

  it('can see what jsdom reports as missing', () => {
    expect(virtualConsole).toBeDefined()
    // Deliberately left unstubbed, and prints one line: it proves the listener
    // is live, without which the empty-list assertions below would mean nothing.
    window.print()
    expect(reported.join('\n')).toContain('Not implemented')
  })

  it('gives a canvas no context without reporting it missing', () => {
    expect(document.createElement('canvas').getContext('2d')).toBeNull()
    expect(reported).toEqual([])
  })

  it('reports no running animations on an element', () => {
    expect(document.createElement('div').getAnimations()).toEqual([])
    expect(vi.mocked(console.warn)).not.toHaveBeenCalled()
  })

  it('answers window.confirm with "cancel" without reporting it missing', () => {
    expect(window.confirm('Remove Emma Johnson?')).toBe(false)
    expect(reported).toEqual([])
  })

  it('follows a clicked link nowhere without reporting navigation missing', async () => {
    const link = document.createElement('a')
    link.href = '/summer/sessions'
    document.body.appendChild(link)
    const seen = vi.fn()
    link.addEventListener('click', seen)

    link.click()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(seen).toHaveBeenCalledTimes(1)
    expect(reported).toEqual([])
    link.remove()
  })
})
