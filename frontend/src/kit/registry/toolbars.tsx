import { ToolbarLabel, ToolbarLead, ToolbarStatus } from '../Toolbar'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Toolbar family (C1). Final: the split-out status and lead and the plain label. Provisional: the rest.
// Specimens pass no className and use fictional words.

const STATUS_SLOT = 'frontend/src/components/camperships/requests/StatusSlot.tsx'
const SCENARIO_CONTROLS =
  'frontend/src/components/camperships/season/scenarios/ScenarioControls.tsx'
const GRID_FILTERS = 'frontend/src/components/camperships/requests/GridFiltersBar.tsx'
const LEDGER_FAMILIES = 'frontend/src/components/camperships/money/LedgerFamilies.tsx'

function make(
  id: string,
  exportName: string,
  variant: string | undefined,
  status: KitEntry['status'],
  origin: string[],
  nearest: string[],
  note: string,
  specimen: KitEntry['specimen']
): KitEntry {
  return {
    id,
    family: 'toolbar',
    export: exportName,
    ...(variant === undefined ? {} : { variant }),
    status,
    origin,
    nearest,
    note,
    specimen,
  }
}

export const entries: KitEntry[] = [
  make(
    'toolbar.status',
    'ToolbarStatus',
    undefined,
    'final',
    [],
    ['toolbar.status-ok-strong'],
    'the status words, muted, truncating, the full words in the title',
    () => <ToolbarStatus>Copied 3 rows</ToolbarStatus>
  ),
  make(
    'toolbar.status-warn',
    'ToolbarStatus',
    'warn',
    'final',
    [],
    ['toolbar.status-warn-strong'],
    'the status words in amber, for a refusal',
    () => <ToolbarStatus tone="warn">Not from this season</ToolbarStatus>
  ),
  make(
    'toolbar.status-ok-strong',
    'ToolbarStatus',
    'okStrong',
    'provisional',
    [STATUS_SLOT],
    ['toolbar.status'],
    'requests slot, done: forest ink, semibold',
    () => <ToolbarStatus tone="okStrong">Marked 3 requests</ToolbarStatus>
  ),
  make(
    'toolbar.status-warn-strong',
    'ToolbarStatus',
    'warnStrong',
    'provisional',
    [STATUS_SLOT],
    ['toolbar.status-warn'],
    'requests slot, refusal: amber-300 dark ink, semibold',
    () => <ToolbarStatus tone="warnStrong">Could not mark 2 requests</ToolbarStatus>
  ),
  make(
    'toolbar.lead',
    'ToolbarLead',
    undefined,
    'final',
    [],
    [],
    'the semibold lead count line at the toolbar row start',
    () => <ToolbarLead>12 of 40</ToolbarLead>
  ),
  make(
    'toolbar.lead-sized',
    'ToolbarLead',
    'sized',
    'provisional',
    [SCENARIO_CONTROLS],
    ['toolbar.lead'],
    'the lead re-stating 12.5px / 18px, as Scenarios does outside a Toolbar',
    () => <ToolbarLead variant="sized">12 of 40</ToolbarLead>
  ),
  make(
    'toolbar.toolbar-label-plain',
    'ToolbarLabel',
    'plain',
    'final',
    [],
    ['toolbar.toolbar-label'],
    'a span label around a segmented well, so the well keeps its buttons’ names',
    () => (
      <ToolbarLabel text="Round" plain>
        <span>R1</span>
      </ToolbarLabel>
    )
  ),
  make(
    'toolbar.label-split',
    'ToolbarLabel',
    'split',
    'provisional',
    [GRID_FILTERS, LEDGER_FAMILIES],
    ['toolbar.toolbar-label'],
    'the label classes on the inner text span, the host a bare inline-flex span',
    () => (
      <ToolbarLabel text="Program" variant="split">
        <span>Summer</span>
      </ToolbarLabel>
    )
  ),
]

export const captured: readonly KitFamily[] = []
