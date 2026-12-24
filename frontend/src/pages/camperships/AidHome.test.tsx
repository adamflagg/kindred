import { render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AidHome from './AidHome'

let granted: string[] = []
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const REGISTRAR = ['financial_aid.view', 'financial_aid.casework']

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{pathname + search}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/aid"
          element={
            <>
              <Outlet />
              <Where />
            </>
          }
        >
          <Route index element={<AidHome />} />
          <Route path="today" element={<div>Today</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  granted = REGISTRAR
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-01T18:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('AidHome', () => {
  it('lands a view holder on Today, keeping the season', () => {
    renderAt('/aid?year=2027')
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/today?year=2027')
  })

  it('lands a summary-only user on Today', () => {
    granted = ['financial_aid.summary']
    renderAt('/aid')
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/today')
  })

  it('keeps the season but drops the as-of when it lands on Today, which is live only (D20)', () => {
    granted = ['financial_aid.summary']
    renderAt('/aid?year=2027&as_of=2026-04-01&as_of_axis=recorded')
    const where = screen.getByTestId('where')
    expect(where).toHaveTextContent('/aid/today?year=2027')
    expect(where.textContent).not.toMatch(/as_of/)
  })
})
