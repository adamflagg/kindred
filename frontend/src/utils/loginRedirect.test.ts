import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  goToLogin,
  noteUnsavedChange,
  returnPath,
  safeReturnPath,
  takeUnsavedChange,
} from './loginRedirect'

describe('returnPath', () => {
  it('keeps the query and the hash', () => {
    expect(
      returnPath({ pathname: '/summer/session/2', search: '?year=2026&scenario=x', hash: '#c4' })
    ).toBe('/summer/session/2?year=2026&scenario=x#c4')
  })
})

describe('safeReturnPath', () => {
  it.each(['/', '/summer/session/2?year=2026&scenario=x#c4', '/a?next=https://example.com//b'])(
    'keeps %s',
    (path) => {
      expect(safeReturnPath(path)).toBe(path)
    }
  )

  it.each([
    ['another host', '//evil.example'],
    ['a backslash the browser reads as a slash', '/\\evil.example'],
    ['a tab the browser drops, leaving //', '/\t/evil.example'],
    ['dots that resolve to //', '/..//evil.example'],
    ['a full URL', 'https://evil.example/'],
    ['a script URL', 'javascript:alert(1)'],
    ['a relative path', 'summer'],
    ['an empty value', ''],
    ['nothing', null],
    ['something that is not text', { pathname: '/a' }],
  ])('sends %s to the home page', (_what, value) => {
    expect(safeReturnPath(value)).toBe('/')
  })
})

describe('goToLogin', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'location')
  let location: { pathname: string; search: string; hash: string; href: string }

  beforeEach(() => {
    location = { pathname: '/analytics/today', search: '?year=2025', hash: '', href: '' }
    Object.defineProperty(window, 'location', { value: location, configurable: true })
  })
  afterEach(() => {
    if (original) Object.defineProperty(window, 'location', original)
  })

  it('carries the whole address, so signing in returns to the same season', () => {
    goToLogin()
    expect(location.href).toBe(`/login?from=${encodeURIComponent('/analytics/today?year=2025')}`)
  })

  it('stays put when already on the sign-in page', () => {
    location.pathname = '/login'
    goToLogin()
    expect(location.href).toBe('')
  })
})

describe('a change cut off by the sign-in ending', () => {
  beforeEach(() => window.sessionStorage.clear())

  it.each(['POST', 'PATCH', 'PUT', 'DELETE', 'patch'])('remembers a %s, once', (method) => {
    noteUnsavedChange(method)
    expect(takeUnsavedChange()).toBe(true)
    expect(takeUnsavedChange()).toBe(false)
  })

  it.each([undefined, 'GET', 'get', 'HEAD'])('forgets a read (%s)', (method) => {
    noteUnsavedChange(method)
    expect(takeUnsavedChange()).toBe(false)
  })
})
