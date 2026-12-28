import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { SendOptions } from 'pocketbase'
import { handlePocketBaseError, pb } from './pocketbase'
import { readViewAs, writeViewAs, VIEW_AS_HEADER } from '../auth/viewAs'
import { goToLogin, takeUnsavedChange } from '../utils/loginRedirect'

// The redirect itself, address and all, is loginRedirect.test.ts's.
vi.mock('../utils/loginRedirect', async (original) => ({
  ...(await original<typeof import('../utils/loginRedirect')>()),
  goToLogin: vi.fn(),
}))

// pb.authStore is a LocalAuthStore, which reads/writes through window.localStorage
// (see pocketbase/dist -- LocalAuthStore.token re-reads storage on every access
// rather than trusting the saved value). The global test setup mocks localStorage
// with non-functional no-op stubs, so authStore.token would always read back as ""
// regardless of what was saved. Same fix as src/tours/tourStorage.test.ts: stub in
// a real in-memory implementation for the duration of this file.
const realLocalStorage = (() => {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => {
      store.clear()
    },
    length: 0,
    key: vi.fn(),
  }
})()

beforeAll(() => {
  vi.stubGlobal('localStorage', realLocalStorage)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

const registrar = { label: 'Registrar', source: 'role' as const, permissions: ['metrics.geo'] }

// pb.beforeSend's declared return type (BeforeSendResult) has `options` as an
// optional index-signature bag, looser than what our own implementation
// actually returns (pocketbase.ts always sets `options`, typed as SendOptions).
// Cast to that narrower, accurate shape so callers don't need index-signature
// bracket access for a property (`headers`) we know is always there.
async function send(options: SendOptions): Promise<{ url: string; options: SendOptions }> {
  if (!pb.beforeSend) throw new Error('pb.beforeSend is not set')
  return pb.beforeSend('http://localhost/api/collections/probe/records', options) as {
    url: string
    options: SendOptions
  }
}

describe('pb.beforeSend view-as header', () => {
  beforeEach(() => window.sessionStorage.clear())

  it('adds the persona header and keeps existing headers', async () => {
    writeViewAs(registrar)
    const result = await send({ headers: { Authorization: 'token-1' } })
    expect(result).toBeDefined()
    expect(result.options.headers).toEqual({
      Authorization: 'token-1',
      [VIEW_AS_HEADER]: 'metrics.geo',
    })
  })

  it('adds nothing when not previewing', async () => {
    const result = await send({ headers: { Authorization: 'token-1' } })
    expect(result.options.headers).toEqual({ Authorization: 'token-1' })
  })
})

describe('sign-out clears the persona', () => {
  beforeEach(() => window.sessionStorage.clear())

  it('clears when the auth store is cleared', () => {
    writeViewAs(registrar)
    pb.authStore.clear()
    expect(readViewAs()).toBeNull()
  })

  it('keeps the persona when a token is saved', () => {
    writeViewAs(registrar)
    pb.authStore.save('token-2', null)
    expect(readViewAs()).toEqual(registrar)
    pb.authStore.clear()
  })
})

/** A token shaped like PocketBase's, unsigned: the browser reads only its expiry. */
function tokenExpiring(secondsFromNow: number): string {
  const part = (value: object) => btoa(JSON.stringify(value))
  const exp = Math.floor(Date.now() / 1000) + secondsFromNow
  return `${part({ alg: 'HS256' })}.${part({ id: 'user-123', exp })}.signature`
}

describe('when the session has ended', () => {
  const originalFetch = globalThis.fetch
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    window.history.replaceState(null, '', '/campers?year=2025')
    window.sessionStorage.clear()
    // A list with nothing in it, so a request that should not have gone out shows as no rows.
    fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ items: [], totalItems: 0 }), { status: 200 }))
    )
    globalThis.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    pb.authStore.clear()
    globalThis.fetch = originalFetch
    window.history.replaceState(null, '', '/')
  })

  it('rejects a read with an expired token instead of returning an empty list', async () => {
    pb.authStore.save(tokenExpiring(-60), null)

    await expect(pb.collection('persons').getFullList()).rejects.toMatchObject({ status: 401 })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(pb.authStore.token).toBe('')
    expect(goToLogin).toHaveBeenCalledTimes(1)
  })

  it('rejects a save with an expired token', async () => {
    pb.authStore.save(tokenExpiring(-60), null)

    await expect(pb.collection('config').update('row', {})).rejects.toMatchObject({ status: 401 })

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends a request with a live token', async () => {
    const token = tokenExpiring(3600)
    pb.authStore.save(token, null)

    await expect(pb.collection('persons').getFullList()).resolves.toEqual([])

    expect(pb.authStore.token).toBe(token)
    expect(goToLogin).not.toHaveBeenCalled()
  })

  it('sends a request with no token at all', async () => {
    await expect(pb.collection('persons').getFullList()).resolves.toEqual([])
    expect(goToLogin).not.toHaveBeenCalled()
  })

  it('leaves the sign-in page alone, where a dead token is normal', async () => {
    window.history.replaceState(null, '', '/login')
    pb.authStore.save(tokenExpiring(-60), null)

    await expect(pb.collection('persons').getFullList()).resolves.toEqual([])

    expect(goToLogin).not.toHaveBeenCalled()
  })

  it.each([
    ['auth-methods', () => pb.collection('users').listAuthMethods()],
    ['auth-refresh', () => pb.collection('users').authRefresh()],
    ['auth-with-password', () => pb.collection('users').authWithPassword('a@example.com', 'x')],
  ])('lets %s through, so signing in still works', async (path, request) => {
    pb.authStore.save(tokenExpiring(-60), null)

    await request().catch(() => undefined)

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(`/api/collections/users/${path}`)
    expect(goToLogin).not.toHaveBeenCalled()
  })

  it('signs out and goes to sign in when PocketBase answers 401', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }))
    pb.authStore.save(tokenExpiring(3600), null)

    await expect(pb.collection('persons').getFullList()).rejects.toMatchObject({ status: 401 })

    expect(pb.authStore.token).toBe('')
    expect(goToLogin).toHaveBeenCalledTimes(1)
  })

  it('keeps a new sign-in when the answer refuses the one before it', async () => {
    const signedInAgain = tokenExpiring(7200)
    globalThis.fetch = () => {
      pb.authStore.save(signedInAgain, null) // another tab, while this answer was on its way
      return Promise.resolve(new Response('{}', { status: 401 }))
    }
    pb.authStore.save(tokenExpiring(3600), null)

    await expect(pb.collection('persons').update('row', {})).rejects.toMatchObject({ status: 401 })

    expect(pb.authStore.token).toBe(signedInAgain)
    expect(goToLogin).not.toHaveBeenCalled()
    // The page is still open and shows the failed save itself: nothing to say at some later sign-in.
    expect(takeUnsavedChange()).toBe(false)
  })

  // What the server answers a sign-in ended early (pocketbase/rbac/dead_token.go).
  describe('says whether a change was cut off', () => {
    const persons = () => pb.collection('persons')

    it.each([
      ['an edit', true, () => persons().update('row', {})],
      ['an addition', true, () => persons().create({})],
      ['a removal', true, () => persons().delete('row')],
      ['a list', false, () => persons().getFullList()],
      ['a refused sign-in', false, () => pb.collection('users').authWithPassword('a', 'x')],
    ])('for %s: %s', async (_what, unsaved, request) => {
      globalThis.fetch = (url) => {
        const refusal = new Response('{}', { status: 401 })
        return Promise.resolve(Object.defineProperty(refusal, 'url', { value: url }))
      }
      pb.authStore.save(tokenExpiring(3600), null)

      await expect(request()).rejects.toMatchObject({ status: 401 })

      expect(takeUnsavedChange()).toBe(unsaved)
    })

    it('for a save stopped here because the sign-in ran out', async () => {
      pb.authStore.save(tokenExpiring(-60), null)

      await expect(persons().update('row', {})).rejects.toMatchObject({ status: 401 })

      expect(takeUnsavedChange()).toBe(true)
    })

    it('not for a save the server refused for another reason', async () => {
      fetchMock.mockResolvedValue(new Response('{}', { status: 403 }))
      pb.authStore.save(tokenExpiring(3600), null)

      await expect(persons().update('row', {})).rejects.toMatchObject({ status: 403 })

      expect(takeUnsavedChange()).toBe(false)
    })
  })

  it('goes to sign in from handlePocketBaseError', () => {
    expect(handlePocketBaseError({ status: 401 })).toBe('Session expired. Please log in again.')
    expect(goToLogin).toHaveBeenCalledTimes(1)
  })
})
