import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { ApiError } from '../services/apiError'
import { retryRead } from './queryRetry'

/** PocketBase's shape for a request that never got an answer (network down). */
const droppedByPocketBase = Object.assign(new Error('Something went wrong.'), {
  status: 0,
  url: '',
  response: {},
  isAbort: false,
  originalError: new TypeError('Failed to fetch'),
})

describe('retryRead (the one retry rule for every read)', () => {
  it.each([400, 401, 403, 404, 409, 422, 429, 500])(
    'never repeats a read the server answered with %i',
    (status) => {
      expect(retryRead(0, new ApiError('x', status))).toBe(false)
    }
  )

  it.each([502, 503, 504])('repeats a %i once: the server is briefly away', (status) => {
    expect(retryRead(0, new ApiError('x', status))).toBe(true)
    expect(retryRead(1, new ApiError('x', status))).toBe(false)
  })

  it.each([
    ['fetch rejects with a TypeError that has no status', new TypeError('Failed to fetch')],
    ["PocketBase's ClientResponseError carries status 0", droppedByPocketBase],
  ])('repeats a dropped connection once: %s', (_shape, error) => {
    expect(retryRead(0, error)).toBe(true)
    expect(retryRead(1, error)).toBe(false)
  })

  it('never repeats an error our own code raised about an answer it got', () => {
    expect(retryRead(0, new Error('Person not found'))).toBe(false)
  })
})

describe('one rule, one place', () => {
  const SRC = join(import.meta.dirname, '..')
  // Test clients turn retries off for themselves; the app's own client holds the rule.
  const holdsItsOwn = (file: string) =>
    /\.test\.tsx?$/.test(file) || file.startsWith('test/') || file === 'utils/queryClient.ts'

  it('no read sets a retry of its own', () => {
    const own = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !holdsItsOwn(file))
      .filter((file) => {
        const text = readFileSync(join(SRC, file), 'utf8')
        return (
          text.includes("'@tanstack/react-query'") &&
          /^\s*retry: (?:(?:true|false|\d+|\w*[rR]etry),?$|\(\w)/m.test(text)
        )
      })
    expect(own).toEqual([])
  })
})
