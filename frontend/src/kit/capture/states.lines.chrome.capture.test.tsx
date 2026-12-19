// Capture proof for family `state` (07b, commit A): error boundary, manage layout and login. Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { stubWindowReportError } from '../../test/test-helpers'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'

const perm = vi.hoisted(() => ({ throws: true }))
const authMethods = vi.hoisted(() => ({ empty: false }))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => {
    if (perm.throws) throw new Error('Permissions unavailable')
    return { hasPermission: () => true, hasAnyPermission: () => true, isAdmin: true }
  },
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { isValid: false, token: '', model: null, onChange: vi.fn() },
    files: { getURL: vi.fn().mockReturnValue('') },
    send: () => new Promise(() => {}),
  },
  getAuthMethods: () =>
    authMethods.empty
      ? Promise.resolve({ oauth2: { providers: [] } })
      : Promise.reject(new Error('Boom')),
}))
vi.mock('../../hooks/useDeployedVersions', () => ({
  useDeployedVersions: () => ({ frontend: 'v1.0.0', newest: 'v1.0.0' }),
}))

import { ErrorBoundary } from '../../components/ErrorBoundary'
import { ManageLayout } from '../../components/ManageLayout'
import LoginPage from '../../pages/LoginPage'
import { CAPTURE_WAIT } from './wait'

beforeEach(() => {
  perm.throws = true
  authMethods.empty = false
})

function Bomb({ message }: { message: string }): never {
  throw new Error(message)
}

let reportError: ReturnType<typeof stubWindowReportError>
beforeEach(() => {
  reportError = stubWindowReportError()
})
afterEach(() => {
  reportError.restore()
})

describe('state capture: boundary and layout', () => {
  it('ErrorBoundary default', () => {
    const { container } = render(
      <ErrorBoundary>
        <Bomb message="Something broke" />
      </ErrorBoundary>
    )
    expectFixture(
      'state',
      'error-boundary-default',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })
  it('ErrorBoundary chunk update', () => {
    const { container } = render(
      <ErrorBoundary>
        <Bomb message="Loading chunk 7 failed" />
      </ErrorBoundary>
    )
    expectFixture(
      'state',
      'error-boundary-chunk-update',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })
  it('ManageLayout fallback', () => {
    const { container } = render(
      <MemoryRouter>
        <ManageLayout />
      </MemoryRouter>
    )
    expectFixture(
      'state',
      'manage-layout-fallback',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })
  it('LoginPage failed', async () => {
    renderCapture(<LoginPage />, { auth: { user: null } })
    const el = await screen.findByText('Authentication Error', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'login-page-failed',
      normalisedOuterHtml(el.closest('.rounded-xl') as Element)
    )
  })
  it('LoginPage no providers', async () => {
    authMethods.empty = true
    renderCapture(<LoginPage />, { auth: { user: null } })
    const el = await screen.findByText(
      'No authentication providers configured.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture(
      'state',
      'login-page-no-providers',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
})
