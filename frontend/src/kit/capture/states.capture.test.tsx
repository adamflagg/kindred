// Capture proof for family `state` (07a, commit A): every spinner and loading composite is
// pinned on UNMIGRATED code. Later commits must leave each fixture byte-equal.
// This file: the guard, props-driven components and the hook-mocked admin sheets tab.
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { beforeEach, describe, it, vi } from 'vitest'

import { MemoryRouter } from 'react-router'
import CacheStatus from '../../components/CacheStatus'
import { AddCoordsPanel } from '../../components/admin/geo/AddCoordsPanel'
import { CampJourneyTimeline } from '../../components/camper/CampJourneyTimeline'
import { SiblingsPanel } from '../../components/camper/SiblingsPanel'
import CsvPipelineIndicator from '../../components/CsvPipelineIndicator'
import SessionUploadChangesModal from '../../components/session/SessionUploadChangesModal'
import YearSelector from '../../components/YearSelector'
import { Busy, LoadError, QueryGuard } from '../QueryGuard'
import { FullPageSpinner } from '../States'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { CardState } from '../../pages/metrics/today/todayParts'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { makeClient, pendingClient, renderCapture } from '../../test/captureStateHarness'

interface WorkbooksState {
  data: unknown
  isLoading: boolean
}
const sheets = vi.hoisted((): { workbooks: WorkbooksState; pending: boolean } => ({
  workbooks: { data: undefined, isLoading: false },
  pending: false,
}))
vi.mock('../../hooks/useSheetsWorkbooks', () => ({
  useSheetsWorkbooks: () => sheets.workbooks,
  useMultiWorkbookExport: () => ({ isPending: sheets.pending, mutate: vi.fn() }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthLoading: false }),
}))
vi.mock('../../services/sessionUploadChanges', () => ({
  fetchSessionUploadChanges: vi.fn(() => new Promise(() => {})),
}))
const csvStatus = vi.hoisted((): { data: unknown } => ({ data: undefined }))
vi.mock('../../hooks/useCsvPipelineStatus', () => ({
  useCsvPipelineStatus: () => ({ data: csvStatus.data, isLoading: false, isError: false }),
}))

import { SheetsTab } from '../../components/admin/SheetsTab'
import { CAPTURE_WAIT } from './wait'

beforeEach(() => {
  sheets.workbooks = { data: undefined, isLoading: false }
  sheets.pending = false
})

const noop = () => {}
const yearCtx = {
  currentYear: 2026,
  setCurrentYear: noop,
  availableYears: [2026, 2025],
  isTransitioning: false,
  isYearReady: true,
}

describe('state capture: guard and shared pieces', () => {
  it('QueryGuard loading', () => {
    const { container } = render(
      <QueryGuard isLoading error={null} data={undefined} label="sessions">
        {() => <div>x</div>}
      </QueryGuard>
    )
    expectFixture('state', 'query-guard-loading', normalisedHtml(container))
  })
  it('QueryGuard error with retry', () => {
    const { container } = render(
      <QueryGuard
        isLoading={false}
        error={new Error('Connection refused')}
        data={undefined}
        label="campers"
        onRetry={noop}
      >
        {() => <div>x</div>}
      </QueryGuard>
    )
    expectFixture('state', 'query-guard-error-with-retry', normalisedHtml(container))
  })
  it('QueryGuard empty', () => {
    const { container } = render(
      <QueryGuard isLoading={false} error={null} data={undefined} label="campers">
        {() => <div>x</div>}
      </QueryGuard>
    )
    expectFixture('state', 'query-guard-empty', normalisedHtml(container))
  })
  it('QueryGuard busy', () => {
    const { container } = render(
      <QueryGuard
        isLoading={false}
        error={null}
        data={{ n: 1 }}
        label="campers"
        isPlaceholderData
        loadingLabel="2025"
      >
        {() => <div>Old numbers</div>}
      </QueryGuard>
    )
    expectFixture('state', 'query-guard-busy', normalisedHtml(container))
  })
  it('LoadError without retry', () => {
    const { container } = render(<LoadError label="season" error={new Error('Boom')} />)
    expectFixture('state', 'load-error-without-retry', normalisedHtml(container))
  })
  it('Busy without a label', () => {
    const { container } = render(
      <Busy busy what={undefined}>
        <span>Body</span>
      </Busy>
    )
    expectFixture('state', 'busy-without-label', normalisedHtml(container))
  })
  it('FullPageSpinner', () => {
    const { container } = render(<FullPageSpinner />)
    expectFixture('state', 'full-page-spinner', normalisedHtml(container))
  })
  it('CardState loading', () => {
    const { container } = render(
      <CardState
        label="today"
        query={{ data: undefined, isLoading: true, error: null }}
        onRetry={noop}
        busyWhat="today"
      >
        {() => <div>x</div>}
      </CardState>
    )
    expectFixture('state', 'today-parts-card-loading', normalisedHtml(container))
  })
  it('CacheStatus floating', async () => {
    const client = pendingClient()
    void client.prefetchQuery({ queryKey: ['capture-cache'] })
    const { container } = renderCapture(<CacheStatus />, { client })
    await screen.findByText('Loading...', undefined, CAPTURE_WAIT)
    expectFixture('state', 'cache-status-floating', normalisedHtml(container))
  })
})

/** `PageSkeleton` renders only inside the whole app (router, auth), so it is pinned by
 *  its whitespace-collapsed source: a verbatim move is render-identical by construction. */
function pageSkeletonSource(file: string): string {
  const text = readFileSync(file, 'utf8')
  const start = text.indexOf('function PageSkeleton()')
  if (start < 0) throw new Error(`no PageSkeleton in ${file}`)
  const end = text.indexOf('\n}\n', start)
  return text
    .slice(start, end + 3)
    .replace(/\s+/g, ' ')
    .trim()
}

describe('state capture: route skeleton', () => {
  it('PageSkeleton source is unchanged', () => {
    const app = join(dirname(fileURLToPath(import.meta.url)), '..', 'States.tsx')
    expectFixture('state', 'app-page-skeleton', pageSkeletonSource(app))
  })
})

describe('state capture: components with props', () => {
  it('YearSelector not ready', () => {
    const { container } = render(
      createElement(
        CurrentYearContext.Provider,
        {
          value: {
            currentYear: 0,
            setCurrentYear: noop,
            availableYears: [],
            isTransitioning: false,
            isYearReady: false,
          },
        },
        createElement(YearSelector)
      )
    )
    expectFixture('state', 'year-selector-not-ready', normalisedHtml(container))
  })
  it('YearSelector transitioning veil', () => {
    const { container } = render(
      createElement(
        CurrentYearContext.Provider,
        {
          value: {
            currentYear: 2026,
            setCurrentYear: noop,
            availableYears: [2026, 2025],
            isTransitioning: true,
            isYearReady: true,
          },
        },
        createElement(YearSelector)
      )
    )
    expectFixture('state', 'year-selector-veil', normalisedHtml(container))
  })
  it('SiblingsPanel loading', () => {
    const { container } = render(
      createElement(
        CurrentYearContext.Provider,
        { value: yearCtx },
        <MemoryRouter>
          <SiblingsPanel siblings={[]} isLoading error={null} />
        </MemoryRouter>
      )
    )
    expectFixture('state', 'siblings-panel-loading', normalisedHtml(container))
  })
  it('CampJourneyTimeline loading', () => {
    const { container } = render(
      <CampJourneyTimeline
        history={[]}
        counts={{ summers: 0, familyWeekends: 0, adultWeekends: 0 }}
        currentYear={2026}
        isLoading
      />
    )
    expectFixture('state', 'camp-journey-timeline-loading', normalisedHtml(container))
  })
  it('AddCoordsPanel batch resolving', () => {
    const { container } = render(
      <AddCoordsPanel
        gaps={[
          { name: 'Rivertown', count: 3, percentage: 1.5, source_count: 1, state_distribution: {} },
        ]}
        onAdd={noop}
        onBatchResolve={noop}
        isBatchResolving
        isOpen={false}
        onToggle={noop}
      />
    )
    expectFixture('state', 'add-coords-panel-resolving', normalisedHtml(container))
  })
  it('CsvPipelineIndicator importing', () => {
    csvStatus.data = { phase: 'importing', runId: 'run-1' }
    const { container } = render(<CsvPipelineIndicator />)
    expectFixture('state', 'csv-pipeline-indicator-importing', normalisedHtml(container))
  })
  it('CsvPipelineIndicator matching', () => {
    csvStatus.data = { phase: 'matching', runId: 'run-1' }
    const { container } = render(<CsvPipelineIndicator />)
    expectFixture('state', 'csv-pipeline-indicator-matching', normalisedHtml(container))
  })
  it('SessionUploadChangesModal loading', async () => {
    renderCapture(
      <SessionUploadChangesModal
        isOpen
        runId="run-1"
        sessionCmIds={[1000001]}
        sessionName="Session 2"
        onClose={noop}
      />,
      { client: makeClient() }
    )
    const el = await screen.findByText('Loading…', undefined, CAPTURE_WAIT)
    expectFixture('state', 'session-upload-changes-modal-loading', normalisedOuterHtml(el))
  })
})

describe('state capture: admin sheets tab', () => {
  it('SheetsTab loading', () => {
    sheets.workbooks = { data: undefined, isLoading: true }
    const { container } = renderCapture(<SheetsTab />)
    expectFixture('state', 'sheets-tab-loading', normalisedHtml(container))
  })
  it('SheetsTab exporting', () => {
    sheets.workbooks = { data: [], isLoading: false }
    sheets.pending = true
    const { container } = renderCapture(<SheetsTab />)
    expectFixture('state', 'sheets-tab-exporting', normalisedHtml(container))
  })
})
