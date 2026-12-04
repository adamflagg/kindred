import { QueryClient } from '@tanstack/react-query'
import { vi } from 'vitest'
import type { RecordModel } from 'pocketbase'

// Create a custom query client for tests
export const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        staleTime: 0,
      },
    },
  })

/** Creates a mock AuthContext value for testing auth-dependent components. */
export function createMockAuthContext(overrides: {
  user?: RecordModel | null
  isBypassMode?: boolean
}) {
  return {
    pb: {} as never,
    user: overrides.user ?? null,
    isLoading: false,
    isAuthenticated: overrides.user != null,
    isBypassMode: overrides.isBypassMode ?? false,
    login: vi.fn(),
    logout: vi.fn(),
    error: null,
    checkAuth: vi.fn(),
  }
}

/** Creates a mock PocketBase user record with RBAC fields. */
export function createMockUser(
  overrides: {
    is_admin?: boolean
    cached_permissions?: string[]
    last_login?: string
    name?: string
    email?: string
  } = {}
): RecordModel {
  return {
    id: 'user-1',
    collectionId: 'users',
    collectionName: 'users',
    created: '',
    updated: '',
    is_admin: overrides.is_admin ?? false,
    cached_permissions: overrides.cached_permissions ?? [],
    last_login: overrides.last_login ?? '',
    name: overrides.name ?? 'Emma Johnson',
    email: overrides.email ?? 'emma@example.com',
  }
}

/**
 * True when a serialised CSS value (an inline `box-shadow`, `border`, …) uses
 * `color`, in whichever spelling jsdom chose for it.
 *
 * jsdom's serialisation of a colour inside a shorthand is version-dependent:
 * jsdom 30 keeps the authored hex in `box-shadow` (`0 0 0 2px #fbbf24`), while
 * jsdom 31's CSS engine rewrites it to `rgb(251, 191, 36) 0px 0px 0px 2px`.
 * Running the token through a probe element's `color` gives the `rgb()` form
 * the same engine produces, so the check stays an honest "same token" match
 * rather than a hard-coded `rgb()` guess.
 */
export function cssValueUsesColor(value: string | undefined, color: string): boolean {
  if (!value) return false
  const probe = document.createElement('div')
  probe.style.color = color
  return value.includes(color) || (probe.style.color !== '' && value.includes(probe.style.color))
}

/**
 * Replaces `window.reportError` with a mock for one test; call the returned
 * `restore` in `afterEach`.
 *
 * `ErrorBoundary.componentDidCatch` reports through `window.reportError` when
 * the environment has one, and falls back to `console.error` otherwise. jsdom
 * 30 had no `reportError`, so tests silently took the fallback; jsdom 31 does,
 * and its real implementation dispatches a window `error` event that Vitest
 * counts as an unhandled error and fails the run on. Restoring by descriptor
 * works whether the property was an own property, inherited from
 * `Window.prototype`, or absent.
 */
export function stubWindowReportError() {
  const own = Object.getOwnPropertyDescriptor(window, 'reportError')
  const mock = vi.fn()
  Object.defineProperty(window, 'reportError', { value: mock, configurable: true, writable: true })
  return {
    mock,
    restore() {
      if (own) Object.defineProperty(window, 'reportError', own)
      else delete (window as { reportError?: unknown }).reportError
    },
  }
}
