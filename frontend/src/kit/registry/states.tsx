import { Tent } from 'lucide-react'
import type { ReactNode } from 'react'
import type { KitFamily } from './families'
import type { KitEntry } from './types'
import { Busy, LoadError, QueryGuard, FailedLine } from '../QueryGuard'
import {
  EmptyPanel,
  ErrorPanel,
  FullPageSpinner,
  LoadingBlock,
  PageSkeleton,
  Spinner,
  StateLine,
} from '../States'

// Registry files are data: every specimen is a function that returns an element, with no
// className (the registry sits outside Tailwind's sources) and no network.

const SRC = 'frontend/src/'

function entry(
  id: string,
  exportName: string,
  status: KitEntry['status'],
  origin: string[],
  nearest: string[],
  note: string,
  specimen: () => ReactNode,
  variant?: string
): KitEntry {
  return {
    id: `state.${id}`,
    family: 'state',
    export: exportName,
    ...(variant === undefined ? {} : { variant }),
    status,
    origin: origin.map((p) => SRC + p),
    nearest: nearest.map((n) => `state.${n}`),
    note,
    specimen,
  }
}

export const entries: KitEntry[] = [
  entry(
    'spinner',
    'Spinner',
    'final',
    ['components/CreateRequestModal.tsx', 'components/admin/SyncTab.tsx'],
    ['loading'],
    "The one turning mark: a button's own, in the colour of its words, or primary on its own.",
    () => <Spinner size="4" />
  ),
  entry(
    'loading',
    'LoadingBlock',
    'final',
    ['kit/QueryGuard.tsx', 'components/SessionList.tsx', 'components/debug/ParseAnalysisList.tsx'],
    ['full-page-spinner'],
    'A region that is loading: a 28px mark, the words under it, centred. Owner ruling 2026-12-23.',
    () => <LoadingBlock>Loading cabins…</LoadingBlock>
  ),
  entry(
    'loading-cover',
    'LoadingBlock',
    'final',
    ['components/SocialNetworkGraph.tsx', 'components/debug/PromptEditorTab.tsx'],
    ['loading'],
    'The same, laid over what is still on the page.',
    () => <LoadingBlock cover>Computing layout...</LoadingBlock>,
    'cover'
  ),
  entry(
    'empty',
    'EmptyPanel',
    'final',
    ['components/SessionList.tsx', 'pages/WeekendSessionList.tsx', 'kit/QueryGuard.tsx'],
    ['error'],
    'A region with nothing in it: icon, title, detail, note, button, centred. `frame={false}` inside a card. Owner ruling 2026-12-23.',
    () => (
      <EmptyPanel
        icon={Tent}
        title="No sessions found"
        detail="Sessions appear here once they are synced."
      />
    )
  ),
  entry(
    'error',
    'ErrorPanel',
    'final',
    ['components/ErrorBoundary.tsx', 'components/LockGroupPanel.tsx', 'pages/LoginPage.tsx'],
    ['empty'],
    'The empty panel in red. `docked` stands it where a side panel would open. Owner ruling 2026-12-23.',
    () => <ErrorPanel title="Failed to load sessions." detail="Please try again." />
  ),
  entry(
    'load-error',
    'LoadError',
    'final',
    ['kit/QueryGuard.tsx', 'components/SessionView.tsx'],
    ['error'],
    'The failed panel for a read, with Try again.',
    () => (
      <LoadError label="retention" error={new Error('read timed out')} onRetry={() => undefined} />
    )
  ),
  entry(
    'failed-line',
    'FailedLine',
    'final',
    ['kit/QueryGuard.tsx', 'components/SessionList.tsx'],
    ['load-error', 'line-error'],
    'One small line with Try again: over a page that keeps its data when a later refresh failed, or, in words of its own, beside something small that could not be read.',
    () => <FailedLine onRetry={() => undefined} />
  ),
  entry(
    'query-guard',
    'QueryGuard',
    'final',
    ['kit/QueryGuard.tsx'],
    ['load-error', 'busy'],
    'Loading, failed, empty and busy for one query.',
    () => (
      <QueryGuard isLoading={false} error={null} data={['Emma Johnson']} label="campers">
        {(rows) => <p>{rows.length} campers</p>}
      </QueryGuard>
    )
  ),
  entry(
    'line',
    'StateLine',
    'final',
    ['components/camper/BunkingStatusPanel.tsx', 'components/admin/geo/MergeDialog.tsx'],
    ['empty'],
    'A one-line note inside a card, a picker or a fold; `small` is its 12px size. Owner ruling 2026-12-23: it stays a line.',
    () => <StateLine>No bunk requests on file</StateLine>
  ),
  entry(
    'line-loading',
    'StateLine',
    'final',
    ['components/RequestReviewPanel.tsx', 'components/pipeline-debug/NewTraceModal.tsx'],
    ['line', 'busy'],
    'The line with a small mark before the words.',
    () => <StateLine loading>Loading source details...</StateLine>,
    'loading'
  ),
  entry(
    'line-error',
    'StateLine',
    'final',
    ['components/weekend/AllergiesAndDiet.tsx', 'components/camper/BunkingStatusPanel.tsx'],
    ['line', 'error'],
    'The line in red.',
    () => <StateLine tone="error">Search failed. Please try again.</StateLine>,
    'error'
  ),
  entry(
    'busy',
    'Busy',
    'provisional',
    ['kit/QueryGuard.tsx'],
    ['line-loading'],
    'Dims and disables the children under "Loading {what}…".',
    () => (
      <Busy busy what="2025">
        <p>Cabins</p>
      </Busy>
    )
  ),
  entry(
    'full-page-spinner',
    'FullPageSpinner',
    'provisional',
    ['kit/States.tsx'],
    ['loading'],
    'Route-guard splash; the role="status" is a test handle kept on purpose.',
    () => <FullPageSpinner />
  ),
  entry(
    'page-skeleton',
    'PageSkeleton',
    'provisional',
    ['kit/States.tsx'],
    [],
    'Suspense fallback for route transitions.',
    () => <PageSkeleton />
  ),
]
export const captured: readonly KitFamily[] = ['state']
