/**
 * Tests for useApiWithAuth - specifically the 401 redirect behavior in fetchWithAuth
 */
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { renderHook } from '@testing-library/react'
import { writeViewAs, VIEW_AS_HEADER } from '../auth/viewAs'
import { takeUnsavedChange } from '../utils/loginRedirect'

// Mock pocketbase module
const mockClear = vi.fn()
const mockAuthStore = { token: 'test-token', clear: mockClear }
vi.mock('../lib/pocketbase', () => ({
  pb: {
    get authStore() {
      return mockAuthStore
    },
  },
}))

// Mock AuthContext — track isLoading for auth guard tests
let mockAuthIsLoading = false
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockAuthIsLoading ? null : { id: '1', email: 'test@example.com' },
    isLoading: mockAuthIsLoading,
  }),
}))

// Save original fetch and location
const originalFetch = globalThis.fetch

describe('fetchWithAuth 401 handling', () => {
  let mockLocation: { pathname: string; search: string; hash: string; href: string }

  beforeEach(() => {
    mockClear.mockClear()
    // Mock window.location
    mockLocation = { pathname: '/analytics/retention', search: '?year=2025', hash: '', href: '' }
    Object.defineProperty(window, 'location', {
      value: mockLocation,
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  async function call(status: number, options?: RequestInit) {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{}', { status }))
    const { useApiWithAuth } = await import('./useApiWithAuth')
    const { result } = renderHook(() => useApiWithAuth())
    return result.current.fetchWithAuth('/api/test', options)
  }

  it('signs out and goes to sign in on a 401, keeping the season in the address', async () => {
    const response = await call(401)

    expect(response.status).toBe(401)
    expect(mockClear).toHaveBeenCalledTimes(1)
    expect(mockLocation.href).toBe(
      `/login?from=${encodeURIComponent('/analytics/retention?year=2025')}`
    )
  })

  it.each([
    [401, 'PATCH', true],
    [401, undefined, false],
    [503, 'PATCH', false],
  ])('on a %i to %s, a change was cut off: %s', async (status, method, unsaved) => {
    window.sessionStorage.clear()
    await call(status, method === undefined ? {} : { method })
    expect(takeUnsavedChange()).toBe(unsaved)
  })

  it('keeps a new sign-in when the answer refuses the one before it', async () => {
    window.sessionStorage.clear()
    globalThis.fetch = vi.fn(() => {
      mockAuthStore.token = 'signed-in-again' // another tab, while this answer was on its way
      return Promise.resolve(new Response('{}', { status: 401 }))
    })
    const { useApiWithAuth } = await import('./useApiWithAuth')
    const { result } = renderHook(() => useApiWithAuth())

    const response = await result.current.fetchWithAuth('/api/test', { method: 'PATCH' })
    mockAuthStore.token = 'test-token'

    expect(response.status).toBe(401)
    expect(mockClear).not.toHaveBeenCalled()
    expect(mockLocation.href).toBe('')
    expect(takeUnsavedChange()).toBe(false)
  })

  it('does not redirect when already on the sign-in page', async () => {
    mockLocation.pathname = '/login'
    await call(401)
    expect(mockLocation.href).toBe('')
  })

  // 503 is what the API answers when it could not check the session: the session stays.
  it.each([200, 403, 500, 503])('stays signed in on a %i', async (status) => {
    const response = await call(status)

    expect(response.status).toBe(status)
    expect(mockClear).not.toHaveBeenCalled()
    expect(mockLocation.href).toBe('')
  })
})

describe('isAuthLoading', () => {
  afterAll(() => {
    mockAuthIsLoading = false
  })

  it('exposes isAuthLoading as false when auth is loaded', async () => {
    mockAuthIsLoading = false
    const { useApiWithAuth } = await import('./useApiWithAuth')
    const { result } = renderHook(() => useApiWithAuth())
    expect(result.current.isAuthLoading).toBe(false)
  })

  it('exposes isAuthLoading as true when auth is loading', async () => {
    mockAuthIsLoading = true
    const { useApiWithAuth } = await import('./useApiWithAuth')
    const { result } = renderHook(() => useApiWithAuth())
    expect(result.current.isAuthLoading).toBe(true)
  })
})

describe('fetchWithAuth view-as header', () => {
  beforeEach(() => window.sessionStorage.clear())
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('attaches the persona header when previewing', async () => {
    writeViewAs({ label: 'Registrar', source: 'role', permissions: ['metrics.geo'] })
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    globalThis.fetch = fetchMock
    const { useApiWithAuth } = await import('./useApiWithAuth')
    const { result } = renderHook(() => useApiWithAuth())

    await result.current.fetchWithAuth('/api/probe')

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(new Headers(init.headers).get(VIEW_AS_HEADER)).toBe('metrics.geo')
  })

  it('omits the header when not previewing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    globalThis.fetch = fetchMock
    const { useApiWithAuth } = await import('./useApiWithAuth')
    const { result } = renderHook(() => useApiWithAuth())

    await result.current.fetchWithAuth('/api/probe')

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(new Headers(init.headers).has(VIEW_AS_HEADER)).toBe(false)
  })
})
