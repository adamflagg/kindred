// Capture proof for family `button` (12b, commit A): the bespoke filled faces of the login page, the
// error fallbacks and the solver column picker, drawn from the UNMIGRATED code.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ErrorBoundary } from '../../components/ErrorBoundary'
import { ManageLayout } from '../../components/ManageLayout'
import LoginPage from '../../pages/LoginPage'
import CamperPopout from '../../pages/CamperPopout'
import { SolverFiltersBar } from '../../pages/summer/SolverDebugPage/SolverFiltersBar'
import { DEFAULT_VISIBLE_COLUMNS } from '../../pages/summer/SolverDebugPage/solverColumns'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, login: vi.fn() }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {},
  getAuthMethods: () =>
    Promise.resolve({
      oauth2: {
        providers: [
          { name: 'oidc', displayName: 'Camp SSO' },
          { name: 'google', displayName: 'Google' },
        ],
      },
    }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => {
    throw new Error('Management failed to load')
  },
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../../components/impossibility/LazyCamperDetailsPanel', () => ({
  LazyCamperDetailsPanel: () => {
    throw new Error('Details failed to load')
  },
}))

function Boom({ message }: { message: string }): never {
  throw new Error(message)
}

const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))

describe('button capture 12b: chrome faces', () => {
  const original = console.error
  beforeEach(() => {
    console.error = vi.fn()
    window.reportError = vi.fn()
  })
  afterEach(() => {
    console.error = original
  })

  it('pages/LoginPage.tsx:208 provider sign-in (loginHero)', async () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    )
    await waitFor(() => expect(q('button').length).toBeGreaterThan(0), CAPTURE_WAIT)
    expectFixture('button', 'login-page-208', snip(q('button.shadow-lodge-md')))
  })

  it('components/ErrorBoundary.tsx:84 reload (blueMdIcon)', () => {
    render(
      <ErrorBoundary>
        <Boom message="Failed to fetch dynamically imported module" />
      </ErrorBoundary>
    )
    expectFixture('button', 'error-boundary-84', snip([screen.getByText('Reload Page')]))
  })

  it('components/ErrorBoundary.tsx:111 try again (redMdRounded)', () => {
    render(
      <ErrorBoundary>
        <Boom message="Something broke" />
      </ErrorBoundary>
    )
    expectFixture('button', 'error-boundary-111', snip([screen.getByText('Try again')]))
  })

  it('components/ManageLayout.tsx:75 try again (redMd)', () => {
    render(
      <MemoryRouter>
        <ManageLayout />
      </MemoryRouter>
    )
    expectFixture('button', 'manage-layout-75', snip([screen.getByText('Try Again')]))
  })

  it('pages/CamperPopout/index.tsx:84 retry (retryRed)', async () => {
    render(
      <MemoryRouter initialEntries={['/camper/1001/popout?session=1000001']}>
        <Routes>
          <Route path="/camper/:camperId/popout" element={<CamperPopout />} />
        </Routes>
      </MemoryRouter>
    )
    expectFixture(
      'button',
      'camper-popout-84',
      snip([await screen.findByText('Retry', undefined, CAPTURE_WAIT)])
    )
  })

  it('pages/summer/SolverDebugPage/SolverFiltersBar.tsx:227 default columns (forestXs)', () => {
    render(
      <SolverFiltersBar
        filters={{}}
        onFiltersChange={vi.fn()}
        visibleColumns={DEFAULT_VISIBLE_COLUMNS}
        onColumnsChange={vi.fn()}
        sessions={[{ cm_id: 1000001, name: 'Session 1', year: 2026 }]}
        onExport={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /columns/i }))
    expectFixture('button', 'solver-filters-bar-227', snip([screen.getByText('Default')]))
  })
})
