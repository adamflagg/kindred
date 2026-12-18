/**
 * Row 14 (#3208): a ?session=<cm_id> that the viewed year doesn't have is
 * mapped to that year's session through the session lineage map (or dropped),
 * never left reading zeros, and never matched by name.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useSearchParams } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MetricsSessionProvider } from './MetricsSessionContext'
import { CurrentYearContext, type CurrentYearContextType } from '../hooks/useCurrentYear'
import { useMetricsSession } from '../hooks/useMetricsSession'
import { lineageMap, loadedLineages } from '../test/lineageFixtures'

const sessionsState = vi.hoisted(() => ({
  value: { data: [] as unknown[], isLoading: false, isPlaceholderData: false },
}))
vi.mock('../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => sessionsState.value,
}))

const lineagesState = vi.hoisted((): { value: unknown } => ({ value: null }))
vi.mock('../hooks/useSessionLineages', () => ({
  useSessionLineages: () => lineagesState.value,
}))

const mk = (cm_id: number, name: string, session_type = 'embedded') => ({
  cm_id,
  name,
  session_type,
  start_date: '2026-06-15',
  end_date: '2026-06-20',
})

// 2025's 9100001 was renamed into 2026's 9100002 (one lineage row); 9100010 ran
// only in 2025; 9100003 kept its id into 2026.
const MAP = lineageMap([
  { year: 2025, cm_id: 9100001, key: 'L:a' },
  { year: 2026, cm_id: 9100002, key: 'L:a' },
  { year: 2025, cm_id: 9100010, type: 'embedded' },
  { year: 2025, cm_id: 9100003, type: 'embedded' },
  { year: 2026, cm_id: 9100003, type: 'embedded' },
])

function UrlViewer() {
  const [p] = useSearchParams()
  const { sessionTypesParam } = useMetricsSession()
  return (
    <>
      <span data-testid="url-session">{p.get('session') ?? 'none'}</span>
      <span data-testid="url-view">{p.get('view') ?? 'none'}</span>
      <span data-testid="url-teen">{p.get('teen') ?? 'none'}</span>
      <span data-testid="url-compare">{p.get('compare') ?? 'none'}</span>
      <span data-testid="active-types">{sessionTypesParam}</span>
    </>
  )
}

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const year: CurrentYearContextType = {
    currentYear: 2026,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025],
    isTransitioning: false,
    isYearReady: true,
  }
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <CurrentYearContext value={year}>
          <MetricsSessionProvider>
            <UrlViewer />
          </MetricsSessionProvider>
        </CurrentYearContext>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(tree())
  return { ...view, rerenderTree: () => view.rerender(tree()) }
}

const settle = () => new Promise((r) => setTimeout(r, 20))

describe('MetricsSessionProvider stale ?session=', () => {
  beforeEach(() => {
    sessionsState.value = {
      data: [mk(9100002, 'Session B'), mk(9100003, 'Session C')],
      isLoading: false,
      isPlaceholderData: false,
    }
    lineagesState.value = loadedLineages(MAP)
  })

  it('rewrites the id to the viewed year when the session was renamed', async () => {
    renderAt('/analytics/registration?session=9100001')
    await waitFor(() => expect(screen.getByTestId('url-session')).toHaveTextContent('9100002'))
  })

  it('removes the param when nothing in the year matches', async () => {
    renderAt('/analytics/registration?session=9100010')
    await waitFor(() => expect(screen.getByTestId('url-session')).toHaveTextContent('none'))
  })

  it('removes the param when the id is unknown everywhere', async () => {
    renderAt('/analytics/registration?session=9100099')
    await waitFor(() => expect(screen.getByTestId('url-session')).toHaveTextContent('none'))
  })

  it('leaves an id the year has alone', async () => {
    renderAt('/analytics/registration?session=9100003')
    await settle()
    expect(screen.getByTestId('url-session')).toHaveTextContent('9100003')
  })

  it('waits while the sessions are the previous year placeholder', async () => {
    sessionsState.value = {
      data: [mk(9100001, 'Session A')],
      isLoading: false,
      isPlaceholderData: true,
    }
    renderAt('/analytics/registration?session=9100099')
    await settle()
    expect(screen.getByTestId('url-session')).toHaveTextContent('9100099')
  })

  it('waits while the lineage map loads, then maps the id', async () => {
    lineagesState.value = { data: undefined, isLoading: true, error: null, refetch: vi.fn() }
    const view = renderAt('/analytics/registration?session=9100001')
    await settle()
    expect(screen.getByTestId('url-session')).toHaveTextContent('9100001')

    lineagesState.value = loadedLineages(MAP)
    view.rerenderTree()
    await waitFor(() => expect(screen.getByTestId('url-session')).toHaveTextContent('9100002'))
  })

  it('removes the param when the lineage map fails to load', async () => {
    lineagesState.value = {
      data: undefined,
      isLoading: false,
      error: new Error('boom'),
      refetch: vi.fn(),
    }
    renderAt('/analytics/registration?session=9100001')
    await waitFor(() => expect(screen.getByTestId('url-session')).toHaveTextContent('none'))
  })

  it('does nothing without a session param', async () => {
    renderAt('/analytics/registration?view=quests')
    await settle()
    expect(screen.getByTestId('url-view')).toHaveTextContent('quests')
  })
})

// A teen program (scit/tli) is chosen with ?view=teens&teen=<type>, never with ?session=: a picked
// session forces the summer camp types, which would filter every teen row out and read 0 vs 0.
// 2025's teen route 9100021 carries on as 2026's 9100020 (one lineage row); 9100030 is a camp
// session renamed into 9100031.
const TEEN_MAP = lineageMap([
  { year: 2025, cm_id: 9100021, key: 'L:teen', type: 'tli' },
  { year: 2026, cm_id: 9100020, key: 'L:teen', type: 'tli' },
  { year: 2025, cm_id: 9100030, key: 'L:camp' },
  { year: 2026, cm_id: 9100031, key: 'L:camp' },
])

describe('MetricsSessionProvider ?session= naming a teen program', () => {
  beforeEach(() => {
    sessionsState.value = {
      data: [mk(9100020, 'Teen Route', 'tli'), mk(9100031, 'Session D'), mk(9100003, 'Session C')],
      isLoading: false,
      isPlaceholderData: false,
    }
    lineagesState.value = loadedLineages(TEEN_MAP)
  })

  const expectTeenView = async () => {
    await waitFor(() => expect(screen.getByTestId('url-teen')).toHaveTextContent('tli'))
    expect(screen.getByTestId('url-session')).toHaveTextContent('none')
    expect(screen.getByTestId('url-view')).toHaveTextContent('teens')
    expect(screen.getByTestId('active-types')).toHaveTextContent('tli')
    expect(screen.getByTestId('active-types')).not.toHaveTextContent('main')
  }

  it("opens the teen view for last season's teen session, never a single-session pick", async () => {
    renderAt('/analytics/registration?year=2026&view=teens&teen=tli&session=9100021&compare=2025')
    await expectTeenView()
    expect(screen.getByTestId('url-compare')).toHaveTextContent('2025')
  })

  it("opens the teen view for last season's teen session with no view param", async () => {
    renderAt('/analytics/registration?session=9100021&compare=2025')
    await expectTeenView()
  })

  it('turns a this-season teen session in ?session= into the teen view', async () => {
    renderAt('/analytics/registration?session=9100020')
    await expectTeenView()
  })

  it('still maps a stale camp session onto its renamed session', async () => {
    renderAt('/analytics/registration?session=9100030&compare=2025')
    await waitFor(() => expect(screen.getByTestId('url-session')).toHaveTextContent('9100031'))
    expect(screen.getByTestId('url-teen')).toHaveTextContent('none')
    expect(screen.getByTestId('active-types')).not.toHaveTextContent('tli')
  })

  it('still drops a stale teen session when the lineage map fails to load', async () => {
    lineagesState.value = {
      data: undefined,
      isLoading: false,
      error: new Error('boom'),
      refetch: vi.fn(),
    }
    renderAt('/analytics/registration?session=9100021')
    await waitFor(() => expect(screen.getByTestId('url-session')).toHaveTextContent('none'))
    expect(screen.getByTestId('url-teen')).toHaveTextContent('none')
  })
})
