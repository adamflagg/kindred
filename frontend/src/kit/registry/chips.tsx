import { createElement, type ReactNode } from 'react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { Chip, ChipButton, ChipLink, ChipTip } from '../Chip'
import { FreshnessChip } from '../FreshnessChip'
import { CHIP_TONES, type ChipShape, type ChipTone } from '../chipLooks'

/**
 * Chip family. C2 settled it as one pill plus a tiny square (owner, 2026-12-23, #3802): the pill, its three
 * sizes for lists and names, the square mark and the round count are final. The status dots, the Audit Log's
 * value highlight and the freshness chip stay provisional: kept for now, not ruled on.
 *
 * Specimens carry no class literal: the registry is outside Tailwind's sources and the guard forbids the
 * attribute text.
 */

/** A provisional shape: the tones and files that draw it, so C2 can find them. */
export interface ShapeRow {
  shape: ChipShape
  tones: readonly ChipTone[]
  /** Repo paths, 'frontend/src/...'. */
  origin: readonly string[]
  nearest: readonly string[]
  note: string
}

const wrap = (...kids: ReactNode[]) =>
  createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } }, ...kids)

const row = (shape: ChipShape, tones: readonly ChipTone[], word = '') =>
  wrap(
    ...tones.map((tone) => (
      <Chip key={tone} shape={shape} tone={tone}>
        {word || undefined}
      </Chip>
    ))
  )

/** The tones that are a colour on their own, for the pill's specimen. */
const PILL_TONES = (Object.keys(CHIP_TONES) as ChipTone[]).filter(
  (tone) => !/^(dot|value|on)-|-on-(dark|light)$/.test(tone)
)

const settled = (
  name: string,
  shape: ChipShape,
  note: string,
  nearest: string[],
  specimen: () => ReactNode
): KitEntry => ({
  id: `chip.${name}`,
  family: 'chip',
  export: 'Chip',
  variant: shape,
  status: 'final',
  origin: [],
  nearest,
  note,
  specimen,
})

export const SHAPE_ROWS: readonly ShapeRow[] = [
  {
    shape: 'dot',
    tones: ['dot-cool', 'dot-warm', 'dot-hot-pulse', 'dot-blazing-pulse', 'dot-remaining'],
    origin: [
      'frontend/src/components/OptimizeBunksButton.tsx',
      'frontend/src/components/admin/SyncTab.tsx',
    ],
    nearest: ['chip.dot-pulse', 'chip.dot-pulse-lg'],
    note: 'A wordless status dot: the selected solve level, by warmth; the sync jobs still to run',
  },
  {
    shape: 'dot-pulse',
    tones: ['dot-amber', 'dot-queued'],
    origin: [
      'frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx',
      'frontend/src/components/admin/SyncTab.tsx',
    ],
    nearest: ['chip.dot', 'chip.dot-pulse-lg'],
    note: 'A wordless status dot: a sweep in flight; a sync queued',
  },
  {
    shape: 'dot-pulse-lg',
    tones: ['dot-solver'],
    origin: ['frontend/src/components/session/SessionHeader.tsx'],
    nearest: ['chip.dot', 'chip.dot-pulse'],
    note: 'A wordless status dot: the solver running on the scenario',
  },
  {
    shape: 'value',
    tones: ['value-before', 'value-after'],
    origin: ['frontend/src/components/admin/audit/AuditLogTab.tsx'],
    nearest: ['chip.pill'],
    note: "The Audit Log's before and after: a highlight behind text that wraps to three lines, so a one-line pill cannot hold it",
  },
]

export const entries: KitEntry[] = [
  settled('pill', 'pill', "The chip: StatusPill's shape and colours", ['chip.status-pill'], () =>
    row('pill', PILL_TONES, 'Sample')
  ),
  settled(
    'row',
    'row',
    "On its own at the end of a session's or weekend's two-line row",
    ['chip.pill'],
    () => row('row', ['amber', 'purple'], '3 need a cabin')
  ),
  settled('soft', 'soft', 'Gender beside a name on the camper lists', ['chip.pill'], () =>
    row('soft', ['sky', 'pink', 'purple'], 'Sample')
  ),
  settled('list', 'list', 'Session and cabin on the camper lists', ['chip.pill'], () =>
    row('list', ['sky', 'amber', 'ok'], 'Session 2')
  ),
  settled('role', 'role', "A role's name on Users", ['chip.pill'], () =>
    row('role', ['ok', 'purple'], 'Staff')
  ),
  settled(
    'mark',
    'mark',
    'The tiny square: a permission code, a status letter',
    ['chip.pill'],
    () => row('mark', ['stone', 'amber', 'red', 'ok', 'solid'], 'W')
  ),
  settled('count', 'count', 'A round count or glyph', ['chip.pill'], () =>
    row('count', ['stone', 'amber', 'inverse'], '3')
  ),
  {
    id: 'chip.button',
    family: 'chip',
    export: 'ChipButton',
    status: 'final',
    origin: [],
    nearest: ['chip.pill'],
    note: 'A chip you click: the same shapes, and a shade on hover',
    specimen: () => (
      <ChipButton shape="pill" tone="amber" onClick={() => {}}>
        Sample
      </ChipButton>
    ),
  },
  {
    id: 'chip.link',
    family: 'chip',
    export: 'ChipLink',
    status: 'final',
    origin: [],
    nearest: ['chip.button'],
    note: 'A chip that is a router link',
    specimen: () => (
      <ChipLink shape="list" tone="sky" to="/">
        B-1
      </ChipLink>
    ),
  },
  {
    id: 'chip.tip',
    family: 'chip',
    export: 'ChipTip',
    status: 'final',
    origin: [],
    nearest: ['chip.pill'],
    note: 'A chip that is the trigger of the kit Tooltip',
    specimen: () => (
      <ChipTip shape="pill" tone="stone" content="Sample detail">
        Sample
      </ChipTip>
    ),
  },
  ...SHAPE_ROWS.map((r): KitEntry => ({
    id: `chip.${r.shape}`,
    family: 'chip',
    export: 'Chip',
    variant: r.shape,
    status: 'provisional',
    origin: [...r.origin],
    nearest: [...r.nearest],
    note: r.note,
    specimen: () => row(r.shape, r.tones, r.shape === 'value' ? 'Sample' : ''),
  })),
  {
    id: 'chip.freshness',
    family: 'chip',
    export: 'FreshnessChip',
    status: 'provisional',
    origin: ['frontend/src/components/FreshnessChip.tsx'],
    nearest: [],
    note: "the secondary bar's freshness line: icon + words, grey or amber; moved whole",
    specimen: () =>
      wrap(
        <FreshnessChip noun="Camper data" verb="synced" at="2026-07-01T06:00:00Z" title="a" />,
        <FreshnessChip noun="Requests" verb="uploaded" at="2026-06-28T12:00:00Z" title="b" warn />
      ),
  },
]

export const captured: readonly KitFamily[] = ['chip']
