import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProtectedRoute } from '../components/ProtectedRoute'
import LoginPage from './LoginPage'

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: auth.user, isLoading: false, isBypassMode: false, login: vi.fn() }),
}))
vi.mock('../lib/pocketbase', () => ({
  getAuthMethods: () => Promise.resolve({ oauth2: { providers: [] } }),
}))

function Where() {
  const { pathname, search, hash } = useLocation()
  return <p data-testid="where">{pathname + search + hash}</p>
}

const app = (start: string) => (
  <MemoryRouter initialEntries={[start]}>
    <Where />
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route path="*" element={<p>the page</p>} />
      </Route>
    </Routes>
  </MemoryRouter>
)

/** Open `start` signed out, sign in, and say where that leaves you. */
async function landingAfterSignIn(start: string): Promise<string | null> {
  const view = render(app(start))
  expect(screen.getByTestId('where').textContent).toMatch(/^\/login/)
  auth.user = { id: 'user-123' }
  view.rerender(app(start))
  await waitFor(() => screen.getByText('the page'))
  return screen.getByTestId('where').textContent
}

describe('LoginPage return address', () => {
  beforeEach(() => {
    auth.user = null
  })

  it('returns to the season and scenario the link named', async () => {
    const link = '/summer/session/2/board?year=2026&scenario=x#c4'
    expect(await landingAfterSignIn(link)).toBe(link)
  })

  it('returns to the season and scenario an expired tab was on', async () => {
    const tab = '/summer/session/2/board?year=2026&scenario=x'
    expect(await landingAfterSignIn(`/login?from=${encodeURIComponent(tab)}`)).toBe(tab)
  })

  it.each(['//evil.example', '/\\evil.example', 'https://evil.example/'])(
    'goes home instead of following %s',
    async (from) => {
      expect(await landingAfterSignIn(`/login?from=${encodeURIComponent(from)}`)).toBe('/')
    }
  )
})
