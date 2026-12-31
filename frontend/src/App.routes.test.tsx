/**
 * Route-wiring test for the /manage block and /summer/setup in App.tsx.
 *
 * App.tsx wraps its routes in a heavy provider stack (theme, query client,
 * auth, program, year, scenario, lock-group) and hardcodes BrowserRouter, so
 * rendering the real tree isn't practical here. Per the plan, this instead
 * reconstructs the route subtree with MemoryRouter, using the real guard
 * components (RequirePermission, AdminRoute) so the *pattern* — per-route
 * guards after the layout's blanket check was removed — is genuinely
 * exercised. Task 4 (manageTabs.guard.test.ts) closes the gap this leaves:
 * it source-greps App.tsx itself to prove the real route table actually
 * matches this pattern.
 *
 * The /admin block is gone entirely — see the retirement test at the bottom.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { MemoryRouter, Routes, Route } from 'react-router'
import { Permission } from './constants/permissions'
import { RequirePermission } from './components/RequirePermission'
import { AdminRoute } from './components/AdminRoute'

const mockHasPermission = vi.fn()
let mockIsAdmin = false

vi.mock('./hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: mockHasPermission,
    hasAnyPermission: (...perms: string[]) => perms.some(mockHasPermission),
    isAdmin: mockIsAdmin,
    permissions: [],
  }),
}))

vi.mock('./contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false }),
}))

function RoutesUnderTest() {
  return (
    <Routes>
      <Route
        path="/manage/geo"
        element={
          <RequirePermission permission={Permission.METRICS_GEO}>
            <div>Geo Content</div>
          </RequirePermission>
        }
      />
      <Route
        path="/manage/sync"
        element={
          <AdminRoute>
            <div>Sync Content</div>
          </AdminRoute>
        }
      />
      <Route
        path="/summer/setup/:tab"
        element={
          <AdminRoute>
            <div>Setup Content</div>
          </AdminRoute>
        }
      />
      <Route path="/manage" element={<div>Manage Redirect Landed</div>} />
    </Routes>
  )
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RoutesUnderTest />
    </MemoryRouter>
  )
}

describe('/manage route wiring', () => {
  beforeEach(() => {
    mockHasPermission.mockReset()
    mockIsAdmin = false
  })

  it('renders geo content for a user with metrics.geo', () => {
    mockHasPermission.mockImplementation((p: string) => p === Permission.METRICS_GEO)
    renderAt('/manage/geo')
    expect(screen.getByText('Geo Content')).toBeInTheDocument()
  })

  it('denies /manage/sync to a non-admin, even with other permissions', () => {
    // This is the case that proves §2 landed: a blanket isAdmin check on the
    // layout would have been bypassed by nothing here, but a per-route
    // AdminRoute correctly locks out someone who only holds metrics.geo.
    mockHasPermission.mockImplementation((p: string) => p === Permission.METRICS_GEO)
    renderAt('/manage/sync')
    expect(screen.queryByText('Sync Content')).not.toBeInTheDocument()
    expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument()
  })

  it('denies /summer/setup/optimizer to a non-admin', () => {
    mockHasPermission.mockImplementation((p: string) => p === Permission.METRICS_GEO)
    renderAt('/summer/setup/optimizer')
    expect(screen.queryByText('Setup Content')).not.toBeInTheDocument()
    expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument()
  })

  it('renders sync content for an admin', () => {
    mockIsAdmin = true
    renderAt('/manage/sync')
    expect(screen.getByText('Sync Content')).toBeInTheDocument()
  })

  it('renders /summer/setup/optimizer for an admin', () => {
    mockIsAdmin = true
    renderAt('/summer/setup/optimizer')
    expect(screen.getByText('Setup Content')).toBeInTheDocument()
  })
})

/**
 * /admin/* was retired outright rather than kept as redirects.
 *
 * Source-grep rather than a render test, for the same reason as
 * manageTabs.guard.test.ts — this asserts against the *real* route table, not
 * a reconstruction, so a reintroduced /admin route can't slip past.
 */
describe('/admin route retirement', () => {
  const appSource = readFileSync(resolve(__dirname, './App.tsx'), 'utf-8')

  it('declares no /admin route path anywhere in App.tsx', () => {
    // Covers both the absolute form (path="/admin...") and the nested form
    // (path="admin") that /summer/admin used.
    expect(appSource).not.toMatch(/path="\/admin/)
    expect(appSource).not.toMatch(/path="admin"/)
  })

  it('keeps no redirect helper for the retired /admin/config/:category path', () => {
    expect(appSource).not.toContain('AdminConfigCategoryRedirect')
  })
})

/** AppLayout holds every page's body until the season is known; the two bare windows have no AppLayout. */
describe('the popout windows wait for the season', () => {
  const appSource = readFileSync(resolve(__dirname, './App.tsx'), 'utf-8')

  it.each(['PostCheckPopout', 'CamperPopout'])('%s renders inside SeasonGate', (page) => {
    expect(appSource).toMatch(
      new RegExp(
        `<SeasonGate>\\s*<Suspense[^>]*/>}>\\s*<${page} />\\s*</Suspense>\\s*</SeasonGate>`
      )
    )
  })
})

/** /summer/debug and its old address open a tab in the season the address names, as /manage and /summer/setup do. */
describe('the Debug redirects keep the season', () => {
  const appSource = readFileSync(resolve(__dirname, './App.tsx'), 'utf-8')

  it.each(['pipeline', 'parse-analysis'])('to %s', (tab) => {
    expect(appSource).toContain(`<SeasonRedirect to="/summer/debug/${tab}" />`)
    expect(appSource).not.toContain(`<Navigate to="/summer/debug/${tab}"`)
  })
})

/** The old addresses of Users and My Account, under each program, open them in the season they name. */
describe('the old /user and /users addresses keep the season', () => {
  const appSource = readFileSync(resolve(__dirname, './App.tsx'), 'utf-8')

  it.each(['user', 'users'])('/%s', (page) => {
    expect(appSource).toContain(
      `<Route path="${page}" element={<SeasonRedirect to="/${page}" />} />`
    )
    expect(appSource).not.toContain(`<Navigate to="/${page}"`)
  })
})

it('an address that no longer exists goes home in the season it names', () => {
  const appSource = readFileSync(resolve(__dirname, './App.tsx'), 'utf-8')
  expect(appSource).toContain('<Route path="*" element={<SeasonRedirect to="/" />} />')
})

it('mounts the window askConfirm asks in, inside the router, or every question would wait for ever', () => {
  const appSource = readFileSync(resolve(__dirname, './App.tsx'), 'utf-8')
  const at = appSource.indexOf('<ConfirmWindow />')
  expect(at).toBeGreaterThan(appSource.indexOf('<BrowserRouter>'))
  expect(at).toBeLessThan(appSource.indexOf('</BrowserRouter>'))
})
