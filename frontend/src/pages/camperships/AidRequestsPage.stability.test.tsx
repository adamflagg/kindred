import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GRID_ROWS } from '../../components/camperships/requests/gridFixtures'
import type { HouseholdLinks } from '../../components/camperships/requests/RequestsGrid'
import AidRequestsPage from './AidRequestsPage'

let asOf: string | null = null
const seen: Array<{ links: HouseholdLinks; onHighlight: (key: string | null) => void }> = []
vi.mock('../../components/camperships/requests/RequestsGrid', () => ({
  RequestsGrid: (props: { links: HouseholdLinks; onHighlight: (key: string | null) => void }) => {
    seen.push({ links: props.links, onHighlight: props.onHighlight })
    return (
      <button type="button" onClick={() => props.onHighlight('reqliam00000002')}>
        Highlight
      </button>
    )
  },
}))
// The band's Form intake link (PR 3) reads its own count; it plays no part in what this test pins.
vi.mock('../../hooks/camperships/useAidIntake', () => ({
  useAidIntakeSummary: () => ({ data: undefined }),
}))
vi.mock('../../hooks/camperships/useAidSessionNames', () => ({
  useAidSessionRecords: () => undefined,
}))
vi.mock('../../hooks/camperships/useAidGrid', () => ({
  useAidGrid: () => ({
    data: { year: 2027, rules_version: 1, rows: [...GRID_ROWS], as_of: asOf },
    isLoading: false,
    error: null,
  }),
}))
// The page now reads a History operation for `?op=` (Task 32): idle here, no auth provider needed.
vi.mock('../../hooks/camperships/useAidHistory', () => ({
  useAidHistoryOperation: () => ({ data: undefined, error: null, isLoading: false }),
}))
// The page reads a Reports count's requests for `?report=` (slice 4 J): idle here, no auth provider needed.
vi.mock('../../hooks/camperships/useAidReportRequests', () => ({
  useAidReportRequests: () => ({ data: undefined, error: null }),
}))
// The page reads Today for `?today=`: idle here, no auth provider needed.
vi.mock('../../hooks/camperships/useAidToday', () => ({
  useAidToday: () => ({ data: undefined, error: null }),
}))
// The page reads the registry's notes to number its marked headers: stable fixtures, no auth provider needed.
vi.mock('../../hooks/camperships/useAidDefinitions', () => {
  // No registry notes here: the marks on headers have their own tests (RequestsGrid.final.test.tsx).
  const value = { entries: [], notes: [], numberOf: () => null, isPending: false, error: null }
  return { useAidDefinitions: () => value }
})
vi.mock('../../hooks/camperships/useAidRules', () => ({
  useAidApprovedRules: () => ({ data: undefined }),
}))
vi.mock('../../components/camperships/shell/AidDefinitionNotes', () => ({
  AidDefinitionNotes: () => null,
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
let granted: string[] = ['financial_aid.view']
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
// One mutation function for the whole file, as react-query's own is stable.
const mutateAsync = vi.fn()
vi.mock('../../hooks/camperships/useAidWrites', () => ({
  useAidKeyAsk: () => ({ mutateAsync }),
  useAidTickAccepted: () => ({ mutateAsync, isPending: false }),
  useAidTickPosted: () => ({ mutateAsync, isPending: false }),
}))
// The March File's hook reads with auth at the click; this page-shape test draws no March control.
vi.mock('../../components/camperships/requests/useMarchFile', () => ({
  useMarchFile: () => ({
    busy: false,
    said: null,
    error: null,
    download: () => undefined,
    dismiss: () => undefined,
  }),
}))

function Where() {
  const { search } = useLocation()
  return (
    <div>
      <span data-testid="search">{search}</span>
      <span data-testid="nav">{useNavigationType()}</span>
    </div>
  )
}

beforeEach(() => {
  seen.length = 0
  asOf = null
  granted = ['financial_aid.view']
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/aid/requests']}>
      <Routes>
        <Route
          path="/aid/requests"
          element={
            <>
              <AidRequestsPage />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  )
}

describe('AidRequestsPage URL writes', () => {
  it('keeps links and onHighlight stable across a highlight move on a past date, and writes with replace', async () => {
    asOf = '2027-03-01'
    renderPage()
    const first = seen[seen.length - 1]
    await userEvent.click(screen.getByRole('button', { name: 'Highlight' }))
    expect(screen.getByTestId('search')).toHaveTextContent('row=reqliam00000002')
    expect(screen.getByTestId('nav')).toHaveTextContent('REPLACE')
    const last = seen[seen.length - 1]
    expect(seen.length).toBeGreaterThan(1)
    expect(last?.links).toBe(first?.links)
    expect(last?.onHighlight).toBe(first?.onHighlight)
  })

  it('keeps links stable across a highlight move on a live read too (the walk is stable)', async () => {
    renderPage()
    const first = seen[seen.length - 1]
    await userEvent.click(screen.getByRole('button', { name: 'Highlight' }))
    expect(screen.getByTestId('search')).toHaveTextContent('row=reqliam00000002')
    expect(seen[seen.length - 1]?.links).toBe(first?.links)
  })
})
