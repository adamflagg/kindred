import { describe, expect, it, vi } from 'vitest'

import { retryRead } from '../utils/queryRetry'
import { debugService } from './debug'

const fails = (status: number) =>
  vi.fn(async () => ({ ok: false, status, json: async () => ({ detail: 'x' }) }) as Response)

type Fetch = ReturnType<typeof fails>

/** What `read` rejects with. */
const failure = async (read: Promise<unknown>): Promise<Error> =>
  read.then(
    () => Promise.reject(new Error('it did not fail')),
    (error: Error) => error
  )

const READS: Array<[string, (fetch: Fetch) => Promise<unknown>]> = [
  ['the parse list', (f) => debugService.listParseAnalysis({}, f)],
  ['one parse', (f) => debugService.getParseAnalysisDetail('debug1230000000', f)],
  ['the original requests', (f) => debugService.listOriginalRequests({ year: 2026 }, f)],
  [
    'the original requests with their status',
    (f) => debugService.listOriginalRequestsWithStatus({ year: 2026 }, f),
  ],
  ["a request's parse", (f) => debugService.getParseResultWithFallback('origreq45600000', f)],
  ['many parses', (f) => debugService.getParseResultsBatch(['origreq45600000'], f)],
]

describe('a failed read of the debug pages keeps its status, so the app asks once more', () => {
  it.each(READS)('%s', async (_name, read) => {
    expect(retryRead(0, await failure(read(fails(502))))).toBe(true)
    expect(retryRead(0, await failure(read(fails(404))))).toBe(false)
  })
})
