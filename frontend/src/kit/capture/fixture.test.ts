import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { expectFixture } from './fixture'

function root(): string {
  return mkdtempSync(join(tmpdir(), 'kit-fixture-'))
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('expectFixture', () => {
  it('writes the fixture under CAPTURE_WRITE=1', () => {
    const r = root()
    vi.stubEnv('CAPTURE_WRITE', '1')
    vi.stubEnv('CI', '')
    expectFixture('chip', 'call-one', '<i>x</i>', r)
    expect(readFileSync(join(r, 'chip', 'call-one.html'), 'utf8')).toBe('<i>x</i>\n')
  })

  it('passes when the html matches the fixture', () => {
    const r = root()
    vi.stubEnv('CAPTURE_WRITE', '1')
    vi.stubEnv('CI', '')
    expectFixture('chip', 'call-one', '<i>x</i>', r)
    vi.stubEnv('CAPTURE_WRITE', '')
    expect(() => expectFixture('chip', 'call-one', '<i>x</i>', r)).not.toThrow()
  })

  it('fails when the html differs', () => {
    const r = root()
    vi.stubEnv('CAPTURE_WRITE', '1')
    vi.stubEnv('CI', '')
    expectFixture('chip', 'call-one', '<i>x</i>', r)
    vi.stubEnv('CAPTURE_WRITE', '')
    expect(() => expectFixture('chip', 'call-one', '<i>y</i>', r)).toThrow()
  })

  it('names the commit-A command when the fixture is missing', () => {
    vi.stubEnv('CAPTURE_WRITE', '')
    expect(() => expectFixture('chip', 'nope', '<i></i>', root())).toThrow(/commit A only/)
  })

  it('refuses to write in CI', () => {
    vi.stubEnv('CAPTURE_WRITE', '1')
    vi.stubEnv('CI', 'true')
    expect(() => expectFixture('chip', 'call-one', '<i></i>', root())).toThrow(
      /CAPTURE_WRITE is refused in CI/
    )
  })

  it('rejects a call-site name that is not kebab-case', () => {
    expect(() => expectFixture('chip', 'Bad_Name', '<i></i>', root())).toThrow(/kebab/)
  })
})
