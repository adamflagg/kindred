import { describe, expect, it, vi } from 'vitest'
import { failedReads } from './failedReads'

const down = new Error('down')
const read = (over: { data?: unknown; error?: Error | null } = {}) => ({
  data: 'data' in over ? over.data : {},
  error: over.error ?? null,
  refetch: vi.fn(),
})

describe('failedReads', () => {
  it('has nothing to say while every read is well', () => {
    const failed = failedReads({ main: read(), compare: read(), compareName: 2025 })
    expect(failed).toMatchObject({ error: null, words: undefined, compareUnread: false })
  })

  it('keeps the default words for a later refresh, whichever read it was', () => {
    for (const reads of [
      { main: read({ error: down }), compare: read() },
      { main: read(), compare: read({ error: down }) },
      { main: read(), compare: read(), pairing: [read({ error: down })] },
    ]) {
      const failed = failedReads({ ...reads, compareName: 2025 })
      expect(failed).toMatchObject({ error: down, words: undefined, compareUnread: false })
    }
  })

  it('says the other year was never read, so nothing is compared', () => {
    const failed = failedReads({
      main: read(),
      compare: read({ data: undefined, error: down }),
      compareName: 2025,
    })
    expect(failed).toMatchObject({ error: down, compareUnread: true })
    expect(failed.words).toBe("Couldn't load 2025, so nothing is compared.")
  })

  it("says both when this season's own refresh failed too", () => {
    const failed = failedReads({
      main: read({ error: new Error('timeout') }),
      compare: read({ data: undefined, error: down }),
      compareName: 2025,
    })
    expect(failed.words).toBe(
      "Couldn't load 2025, so nothing is compared. The last refresh failed, so this may be out of date."
    )
  })

  it('names the error of this season when it was never read itself', () => {
    const gone = new Error('gone')
    const failed = failedReads({
      main: read({ data: undefined, error: gone }),
      compare: read({ data: undefined, error: down }),
      compareName: 2025,
    })
    expect(failed.error).toBe(gone)
  })

  it('asks again only for what failed', () => {
    const main = read()
    const compare = read({ data: undefined, error: down })
    const map = read({ data: undefined, error: down })
    const lists = read()
    failedReads({ main, compare, compareName: 2025, pairing: [map, lists] }).retry()
    expect(compare.refetch).toHaveBeenCalledOnce()
    expect(map.refetch).toHaveBeenCalledOnce()
    expect(main.refetch).not.toHaveBeenCalled()
    expect(lists.refetch).not.toHaveBeenCalled()
  })

  it('has no other year to speak of with none picked', () => {
    const failed = failedReads({ main: read(), compare: null, compareName: null })
    expect(failed).toMatchObject({ error: null, words: undefined, compareUnread: false })
  })
})
