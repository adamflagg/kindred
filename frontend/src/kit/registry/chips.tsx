import { createElement, type ReactNode } from 'react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { Chip, ChipButton, ChipLink, ChipTip } from '../Chip'
import { FreshnessChip } from '../FreshnessChip'
import { CHIP_SHAPES, CHIP_TONES, type ChipShape, type ChipTone } from '../chipLooks'

/**
 * Chip family (kit capture 03, provisional): one entry per captured shape, plus `chip.shapes` and
 * `chip.tones` for the look data. Specimens carry no class literal: the registry is outside Tailwind's
 * sources and the guard forbids the attribute text.
 */

type ChipExport = 'Chip' | 'ChipButton' | 'ChipTip' | 'ChipLink'

export interface ShapeRow {
  shape: ChipShape
  export: ChipExport
  /** The tones its call sites use; empty means the colour is data and comes in as `style`. */
  tones: readonly ChipTone[]
  /** Repo paths, 'frontend/src/...'. */
  origin: readonly string[]
  /** Registry ids, already mapped with chipId. */
  nearest: readonly string[]
  note: string
}

/** Registry id for a shape key: '.' becomes 'p', '+' and '_' become '-' (the guard wants ^chip\.[a-z0-9]+(-[a-z0-9]+)*$). */
export function chipId(shape: ChipShape, sibling?: 'button' | 'tip' | 'link'): string {
  const mapped = shape.replace(/\./g, 'p').replace(/[+_]/g, '-')
  return 'chip.' + (sibling ? sibling + '-' : '') + mapped
}

const SAMPLE_WORDS = ['Sample', 'Emma', '3']

const wrap = (...kids: ReactNode[]) =>
  createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } }, ...kids)

function specimenOf(row: ShapeRow): () => ReactNode {
  return () => {
    const tones: ReadonlyArray<ChipTone | undefined> =
      row.tones.length > 0 ? row.tones : [undefined]
    const data =
      row.tones.length === 0 ? { backgroundColor: 'hsl(200 60% 45%)', color: 'white' } : undefined
    return wrap(
      ...tones.map((tone, i) => {
        const words = SAMPLE_WORDS[i % SAMPLE_WORDS.length]
        if (row.export === 'ChipButton') {
          return (
            <ChipButton key={i} shape={row.shape} tone={tone} style={data} onClick={() => {}}>
              {words}
            </ChipButton>
          )
        }
        if (row.export === 'ChipTip') {
          return (
            <ChipTip key={i} shape={row.shape} tone={tone} content="Sample detail">
              {words}
            </ChipTip>
          )
        }
        if (row.export === 'ChipLink') {
          return (
            <ChipLink key={i} shape={row.shape} tone={tone} to="/">
              {words}
            </ChipLink>
          )
        }
        return (
          <Chip key={i} shape={row.shape} tone={tone} style={data}>
            {words}
          </Chip>
        )
      })
    )
  }
}

export const SHAPE_ROWS: readonly ShapeRow[] = [
  {
    shape: 'full-0x0-inherit+animate-pulse+h-2+w-2',
    export: 'Chip',
    tones: ['amber-500.noink.nodark', 'amber-400.noink.d-amber-500.noink'],
    origin: [
      'frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx',
      'frontend/src/components/admin/SyncTab.tsx',
    ],
    nearest: ['chip.full-0x0-inherit-h-2-w-2', 'chip.full-0x0-inherit-animate-pulse-h-2p5-w-2p5'],
    note: '2 call-site files: a wordless status dot (sweep in flight; a sync queued)',
  },
  {
    shape: 'full-0x0-inherit+animate-pulse+h-2.5+w-2.5',
    export: 'Chip',
    tones: ['primary.noink.nodark'],
    origin: ['frontend/src/components/session/SessionHeader.tsx'],
    nearest: ['chip.full-0x0-inherit-animate-pulse-h-2-w-2', 'chip.full-0x0-inherit-h-2-w-2'],
    note: '1 call-site file: a wordless status dot (solver running on the scenario)',
  },
  {
    shape: 'full-0x0-inherit+h-2+w-2',
    export: 'Chip',
    tones: [
      'blue-500.noink.nodark',
      'green-500.noink.nodark',
      'orange-500.noink.nodark.pulse',
      'red-500.noink.nodark.pulse',
      'teal-400.noink.d-teal-500.noink',
    ],
    origin: [
      'frontend/src/components/OptimizeBunksButton.tsx',
      'frontend/src/components/admin/SyncTab.tsx',
    ],
    nearest: [
      'chip.full-0x0-inherit-animate-pulse-h-2-w-2',
      'chip.full-0x0-inherit-animate-pulse-h-2p5-w-2p5',
    ],
    note: '2 call-site files: a wordless status dot (the selected solve level, by warmth; a job running)',
  },
  {
    shape: 'full-1.5x0.5-10-b',
    export: 'Chip',
    tones: ['white_60.noink.d-black_20.noink'],
    origin: ['frontend/src/kit/Disclosure.tsx'],
    nearest: ['chip.full-1p5x0p5-10-m', 'chip.r-1p5x0p5-10-b'],
    note: '1 call-site file: the accent DisclosureButton count (the camper details panel sections, moved into the kit by capture 13)',
  },
  {
    shape: 'full-1.5x0.5-10-m',
    export: 'Chip',
    tones: [
      'sky-400_20.sky-200.nodark',
      'pink-400_20.pink-200.nodark',
      'purple-400_20.purple-200.nodark',
      'forest-100.forest-700.d-forest-900_50.forest-300',
      'primary_15.primary.nodark',
      'violet-100.violet-800.d-violet-950_40.violet-300',
      'muted.muted-foreground.nodark',
      'emerald-100.emerald-800.d-emerald-950_40.emerald-300',
      'slate-200.slate-800.d-slate-800.slate-200',
      'amber-100.amber-800.d-amber-950_40.amber-300',
    ],
    origin: [
      'frontend/src/components/CamperDetailsPanel.tsx',
      'frontend/src/components/RequestEditableHeader.tsx',
      'frontend/src/components/BunkRequestRow.tsx',
      'frontend/src/components/CamperRequestSummary.tsx',
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/RequestRowDesktop.tsx',
      'frontend/src/components/weekend/MapUnitPopover.tsx',
      'frontend/src/components/weekend/NoSizeMark.tsx',
      'frontend/src/components/weekend/unitBadges.ts',
    ],
    nearest: ['chip.full-1p5x0p5-10-b', 'chip.full-1p5x0p5-xs-m'],
    note: '9 call-site files',
  },
  {
    shape: 'full-1.5x0.5-10-sb+sm-px-2+sm-text-xs',
    export: 'Chip',
    tones: ['green-100.green-700.d-green-900_50.green-300'],
    origin: ['frontend/src/components/SessionList.tsx'],
    nearest: ['chip.full-1p5x0p5-10-b', 'chip.full-1p5x0p5-10-m'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5x0.5-xs',
    export: 'Chip',
    tones: [
      'blue-100.blue-800.d-blue-900_30.blue-300',
      'pink-100.pink-800.d-pink-900_30.pink-300',
      'purple-100.purple-800.d-purple-900_30.purple-300',
      'red-500_15.red-600.nodark',
      'amber-500_15.amber-600.nodark',
      'forest-500_15.forest-600.nodark',
    ],
    origin: [
      'frontend/src/components/AllCampersView.tsx',
      'frontend/src/components/CampersView.tsx',
      'frontend/src/components/PostValidationResultsModal.tsx',
      'frontend/src/components/admin/geo/CanonicalReferenceList.tsx',
    ],
    nearest: ['chip.full-1p5x0p5-xs-m'],
    note: '4 call-site files',
  },
  {
    shape: 'full-1.5x0.5-xs-m',
    export: 'Chip',
    tones: [
      'amber-100.amber-800.d-amber-900_30.amber-300',
      'red-100.red-800.d-red-900_30.red-300',
      'orange-100.orange-800.d-orange-900_30.orange-300',
      'blue-100.blue-800.d-blue-900_30.blue-300',
      'stone-100.stone-700.d-stone-900_30.stone-400',
      'sky-100.sky-800.d-sky-950_40.sky-300',
      'nobg.muted-foreground.b-border.nodark.bw',
      'slate-200.slate-800.d-slate-800.slate-200',
    ],
    origin: [
      'frontend/src/components/StatusBadge.tsx',
      'frontend/src/components/weekend/MapUnitPopover.tsx',
      'frontend/src/components/weekend/LodgingUnitCard.tsx',
      'frontend/src/components/weekend/unitBadges.ts',
    ],
    nearest: ['chip.full-1p5x0p5-xs'],
    note: '4 call-site files',
  },
  {
    shape: 'full-1.5xpx-10-sb+f+border+gap-1+nowrap',
    export: 'Chip',
    tones: ['emerald-100.emerald-700.b-emerald-300.d-emerald-950_50.emerald-300'],
    origin: ['frontend/src/components/notes/PlanNotePill.tsx'],
    nearest: ['chip.full-1p5xpx-10p5-sb-f-border-gap-1-nowrap'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5xpx-10.5-sb+f+border+gap-1+nowrap',
    export: 'Chip',
    tones: ['emerald-100.emerald-700.b-emerald-300.d-emerald-950_50.emerald-300'],
    origin: ['frontend/src/components/notes/PlanNotePill.tsx'],
    nearest: ['chip.full-1p5xpx-10-sb-f-border-gap-1-nowrap'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1x0-xs-b+f+h-5+justify-center+min-w-20',
    export: 'Chip',
    tones: ['background.foreground.nodark'],
    origin: ['frontend/src/components/graph/filter/GraphFilterButton.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'full-2.5x0.5-xs-m+border',
    export: 'ChipButton',
    tones: [
      'gray-50.gray-500.b-gray-200.nodark',
      'red-50.red-700.b-red-300.nodark.hov',
      'amber-100.amber-900.b-amber-400.nodark.hov',
      'green-50.green-800.b-green-300.nodark.hov',
      'red-100.red-900.b-red-400.nodark.hov',
    ],
    origin: ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'full-2.5x1-xs-m',
    export: 'Chip',
    tones: [
      'amber-100.amber-800.d-amber-900_40.amber-200',
      'forest-100.forest-800.d-forest-900_40.forest-200',
      'bark-100.bark-800.d-bark-900_40.bark-200',
      'muted.muted-foreground.nodark',
      'red-200_80.red-900.nodark',
      'orange-200_80.orange-900.nodark',
      'stone-200.stone-700.nodark',
      'forest-500_15.forest-600.nodark',
      'amber-500_15.amber-600.nodark',
      'red-500_15.red-600.nodark',
    ],
    origin: [
      'frontend/src/components/RequestRowDesktop.tsx',
      'frontend/src/components/PostValidationResultsModal.tsx',
    ],
    nearest: ['chip.full-2p5x1-xs-sb'],
    note: '2 call-site files',
  },
  {
    shape: 'full-2.5x1-xs-sb',
    export: 'Chip',
    tones: ['destructive_15.destructive.nodark'],
    origin: ['frontend/src/components/PreValidationResultsModal.tsx'],
    nearest: ['chip.full-2p5x1-xs-m'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2.5x1-xs-sb+f+capitalize+gap-1',
    export: 'Chip',
    tones: [
      'amber-100.amber-800.d-amber-900_40.amber-200',
      'forest-100.forest-800.d-forest-900_40.forest-200',
      'bark-100.bark-800.d-bark-900_40.bark-200',
      'muted.muted-foreground.nodark',
    ],
    origin: ['frontend/src/components/AllCamperRequestsModal.tsx'],
    nearest: ['chip.full-2p5x1-xs-sb'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0-xs-b+border',
    export: 'Chip',
    tones: [
      'amber-50.amber-700.b-amber-200.d-amber-900_30.amber-300',
      'emerald-50.emerald-700.b-emerald-200.d-emerald-900_30.emerald-300',
    ],
    origin: ['frontend/src/components/session/SessionUploadChangesModal.tsx'],
    nearest: ['chip.full-2x0p5-xs-b', 'chip.full-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-10+f+border+gap-1',
    export: 'Chip',
    tones: ['purple-100.purple-800.b-purple-200.nodark'],
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverRunsTable.tsx'],
    nearest: ['chip.full-2x0p5-10-m-f-border'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-10-m+f+border',
    export: 'Chip',
    tones: ['muted.muted-foreground.b-border.nodark'],
    origin: ['frontend/src/components/AllCamperRequestsModal.tsx'],
    nearest: ['chip.full-2x0p5-10-f-border-gap-1', 'chip.full-2x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-10-sb',
    export: 'Chip',
    tones: ['stone-100.stone-700.nodark'],
    origin: [
      'frontend/src/components/SolverDiagnosticsModal.tsx',
      'frontend/src/components/SolverDebugImpossibilityModal.tsx',
    ],
    nearest: ['chip.full-2x0p5-xs'],
    note: '2 call-site files',
  },
  {
    shape: 'full-2x0.5-xs',
    export: 'Chip',
    tones: [
      'red-200.red-900.nodark',
      'amber-200.amber-900.nodark',
      'amber-100.amber-700.d-amber-900_30.amber-400',
      'amber-100.amber-800.d-amber-900_50.amber-300',
    ],
    origin: [
      'frontend/src/components/PostValidationResultsModal.tsx',
      'frontend/src/components/camper/ParsedRequestsPanel.tsx',
      'frontend/src/components/weekend/WeekendFriendGroups.tsx',
    ],
    nearest: ['chip.full-2x0p5-xs-b', 'chip.full-2x0p5-xs-m'],
    note: '3 call-site files',
  },
  {
    shape: 'full-2x0.5-xs-b',
    export: 'Chip',
    tones: ['red-400.white.nodark', 'amber-400.white.nodark'],
    origin: ['frontend/src/kit/Disclosure.tsx'],
    nearest: ['chip.full-2x0p5-xs', 'chip.full-2x0-xs-b-border'],
    note: '1 call-site file: the danger and warn DisclosureDetails counts (the pre-validation modal, moved into the kit by capture 13)',
  },
  {
    shape: 'full-2x0.5-xs-m',
    export: 'Chip',
    tones: [
      'green-100.green-700.d-green-900_30.green-400',
      'red-100.red-700.d-red-900_30.red-400',
      'amber-100.amber-800.d-amber-900_40.amber-200',
      'amber-50.amber-700.d-amber-900_30.amber-300',
      'amber-200.amber-800.d-amber-800.amber-200',
      'red-100.red-800.nodark',
      'amber-100.amber-800.nodark',
      'pink-100.pink-800.nodark',
      'orange-100.orange-800.nodark',
      'purple-100.purple-800.nodark',
      'muted.muted-foreground.nodark',
      'amber-100.amber-700.d-amber-900_50.amber-300',
      'amber-100.amber-800.d-amber-950_40.amber-300',
      'violet-100.violet-800.d-violet-950_40.violet-300',
      'amber-100.amber-800.d-amber-900_40.amber-300',
    ],
    origin: [
      'frontend/src/components/BunkRequestRow.tsx',
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/pages/ScenarioComparisonPage.tsx',
      'frontend/src/components/PostValidationResultsModal.tsx',
      'frontend/src/components/admin/lodging/SessionAttributionRow.tsx',
      'frontend/src/components/admin/lodging/AliasUnitPicker.tsx',
      'frontend/src/components/admin/lodging/JotformFormCard.tsx',
      'frontend/src/components/admin/lodging/JotformQueue.tsx',
      'frontend/src/components/admin/lodging/LodgingUnitRow.tsx',
      'frontend/src/components/admin/lodging/WeekendStatusPanel.tsx',
      'frontend/src/components/weekend/CabinWeekendModal.tsx',
      'frontend/src/components/metrics/SessionDetailsTable.tsx',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
      'frontend/src/components/admin/SyncTab.tsx',
    ],
    nearest: ['chip.full-2x0p5-xs', 'chip.full-2x0p5-xs-m-inline-block'],
    note: '15 call-site files',
  },
  {
    shape: 'full-2x0.5-xs-m+f',
    export: 'Chip',
    tones: [
      'forest-50.forest-700.d-forest-900_30.forest-300',
      'forest-50_70.forest-600.d-forest-900_20.forest-400',
    ],
    origin: ['frontend/src/components/RequestReviewPanel.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+f+gap-1+transition-colors',
    export: 'ChipButton',
    tones: ['muted_40.muted-foreground.nodark.hov'],
    origin: ['frontend/src/components/camper/IdentityPanel.tsx'],
    nearest: ['chip.full-2x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+inline-block',
    export: 'Chip',
    tones: [
      'green-100.green-700.d-green-900_30.green-400',
      'amber-100.amber-700.d-amber-900_30.amber-400',
    ],
    origin: ['frontend/src/components/pipeline-debug/NewTraceModal.tsx'],
    nearest: ['chip.full-2x0p5-xs-m', 'chip.full-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x1-xs-m+f+backdrop-blur-sm+bg-opacity-20',
    export: 'Chip',
    tones: [
      'blue-100.blue-800.d-blue-900_30.blue-300',
      'pink-100.pink-800.d-pink-900_30.pink-300',
      'purple-100.purple-800.d-purple-900_30.purple-300',
    ],
    origin: ['frontend/src/components/camper/PersonPanelParts.tsx'],
    nearest: ['chip.full-2x1-xs-m-f-gap-1'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x1-xs-m+f+gap-1',
    export: 'Chip',
    tones: ['primary_10.primary.nodark', 'emerald-50.emerald-700.nodark'],
    origin: ['frontend/src/components/graph/filter/GraphFilterTree.tsx'],
    nearest: ['chip.full-2x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x1-xs-m+flex',
    export: 'Chip',
    tones: [
      'forest-50.forest-700.d-forest-900_30.forest-300',
      'forest-50_70.forest-600.d-forest-900_20.forest-400',
      'amber-50.amber-700.d-amber-900_30.amber-300',
      'bark-50.bark-700.d-bark-900_30.bark-300',
    ],
    origin: ['frontend/src/components/RequestRowDesktop.tsx'],
    nearest: ['chip.full-2x1-xs-m-f-gap-1', 'chip.full-2p5x1-xs-m'],
    note: '1 call-site file',
  },
  {
    shape: 'full-3x1-xs-sb+hover-opacity-90+shadow-md+transition',
    export: 'ChipButton',
    tones: ['primary.primary-foreground.nodark'],
    origin: ['frontend/src/components/graph/filter/GraphFilterStatus.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'lg-2.5x1-sm+border+flex+gap-1.5',
    export: 'ChipButton',
    tones: ['emerald-50.emerald-800.b-emerald-200.d-emerald-950_40.emerald-300.hov'],
    origin: ['frontend/src/components/session/SessionLastUploadChip.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'lg-2.5x1-xs-sb+f+border+gap-1.5+justify-center+w-70',
    export: 'Chip',
    tones: [
      'amber-100.amber-700.b-amber-300.d-amber-950_50.amber-300',
      'emerald-100.emerald-700.b-emerald-300.d-emerald-950_50.emerald-300',
    ],
    origin: ['frontend/src/components/ModeBadge.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'lg-2x0.5-xs-sb+f+border+gap-1',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-700.b-emerald-300.d-emerald-950_50.emerald-300',
      'amber-100.amber-700.b-amber-300.d-amber-950_50.amber-300',
    ],
    origin: ['frontend/src/components/BunkingLegend.tsx'],
    nearest: ['chip.lg-2x1-xs-sb-f-gap-1'],
    note: '1 call-site file',
  },
  {
    shape: 'lg-2x1-xs-m+f+gap-1.5',
    export: 'Chip',
    tones: [
      'amber-100.amber-700.d-amber-900_30.amber-400',
      'forest-100.forest-700.d-forest-900_30.forest-400',
      'bark-100.bark-700.d-bark-800_30.bark-400',
    ],
    origin: ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    nearest: ['chip.full-2x1-xs-m-f-gap-1', 'chip.lg-2x1-xs-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'lg-2x1-xs-sb+f',
    export: 'Chip',
    tones: ['purple-100.purple-700.d-purple-900_50.purple-300'],
    origin: ['frontend/src/components/SessionList.tsx'],
    nearest: ['chip.lg-2x1-xs-sb-f-gap-1', 'chip.lg-2x1-xs-m-f-gap-1p5'],
    note: '1 call-site file',
  },
  {
    shape: 'lg-2x1-xs-sb+f+gap-1',
    export: 'Chip',
    tones: ['amber-100.amber-700.d-amber-900_50.amber-300'],
    origin: [
      'frontend/src/components/SessionList.tsx',
      'frontend/src/pages/WeekendSessionList.tsx',
    ],
    nearest: ['chip.lg-2x1-xs-sb-f', 'chip.lg-2x0p5-xs-sb-f-border-gap-1'],
    note: '2 call-site files',
  },
  {
    shape: 'lg-3x1.5-sm-m+border',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-800.b-emerald-200.d-emerald-900_40.emerald-300',
      'sky-100.sky-800.b-sky-200.d-sky-900_40.sky-300',
      'violet-100.violet-800.b-violet-200.d-violet-900_40.violet-300',
      'amber-100.amber-800.b-amber-200.d-amber-900_40.amber-300',
      'rose-100.rose-800.b-rose-200.d-rose-900_40.rose-300',
      'teal-100.teal-800.b-teal-200.d-teal-900_40.teal-300',
      'slate-100.slate-700.b-slate-200.d-slate-800_60.slate-300',
      'indigo-100.indigo-800.b-indigo-200.d-indigo-900_40.indigo-300',
      'stone-100.stone-700.b-stone-200.nodark',
    ],
    origin: ['frontend/src/components/AllCampersView.tsx'],
    nearest: ['chip.lg-3x1p5-sm-sb-f-border-gap-1p5'],
    note: '1 call-site file',
  },
  {
    shape: 'lg-3x1.5-sm-sb+f+border+duration-150+gap-1.5+hover-shadow-md+transition-all',
    export: 'ChipLink',
    tones: [
      'sky-50.sky-700.b-sky-200.d-sky-900_40.sky-300',
      'pink-50.pink-700.b-pink-200.d-pink-900_40.pink-300',
      'purple-50.purple-700.b-purple-200.d-purple-900_40.purple-300',
      'stone-50.stone-600.b-stone-200.d-stone-800_60.stone-300',
    ],
    origin: ['frontend/src/components/AllCampersView.tsx'],
    nearest: ['chip.lg-3x1p5-sm-sb-f-border-gap-1p5'],
    note: '1 call-site file',
  },
  {
    shape: 'lg-3x1.5-sm-sb+f+border+gap-1.5',
    export: 'Chip',
    tones: [
      'sky-50.sky-700.b-sky-200.d-sky-900_40.sky-300',
      'pink-50.pink-700.b-pink-200.d-pink-900_40.pink-300',
      'purple-50.purple-700.b-purple-200.d-purple-900_40.purple-300',
      'stone-50.stone-600.b-stone-200.d-stone-800_60.stone-300',
    ],
    origin: ['frontend/src/components/CampersView.tsx'],
    nearest: [
      'chip.lg-3x1p5-sm-sb-f-border-duration-150-gap-1p5-hover-shadow-md-transition-all',
      'chip.lg-3x1p5-sm-m-border',
    ],
    note: '1 call-site file',
  },
  {
    shape: 'md-1.5x0.5-10-sb+f',
    export: 'Chip',
    tones: [
      'green-600.white.nodark',
      'amber-500.white.nodark',
      'red-600.white.nodark',
      'gray-500.white.nodark',
    ],
    origin: ['frontend/src/components/pipeline-debug/sidebar/RequestContext.tsx'],
    nearest: ['chip.md-2x0p5-10-sb-f', 'chip.r-1p5x0p5-10-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'md-1.5x0.5-10-xb+upper',
    export: 'Chip',
    tones: ['primary_15.primary.nodark'],
    origin: ['frontend/src/components/ViewAsSwitcher.tsx'],
    nearest: ['chip.md-1p5x0p5-10-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-10-sb+f',
    export: 'Chip',
    tones: [
      'forest-100.forest-700.d-forest-900_40.forest-400',
      'rose-100.rose-700.d-rose-900_40.rose-400',
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'violet-100.violet-700.d-violet-900_40.violet-400',
    ],
    origin: ['frontend/src/components/debug/ParseAnalysisList.tsx'],
    nearest: ['chip.md-1p5x0p5-10-sb-f', 'chip.md-2x0p5-xs-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-xs+mono',
    export: 'Chip',
    tones: ['bark-100.muted-foreground.d-bark-800.noink', 'bark-100.bark-600.d-bark-700.bark-300'],
    origin: [
      'frontend/src/components/debug/ParseAnalysisTab.tsx',
      'frontend/src/components/debug/PromptEditorTab.tsx',
      'frontend/src/components/debug/ParseAnalysisDetail.tsx',
    ],
    nearest: ['chip.md-2x0p5-xs-sb', 'chip.full-2x0p5-xs'],
    note: '3 call-site files',
  },
  {
    shape: 'md-2x0.5-xs-m+f',
    export: 'Chip',
    tones: [
      'green-100.green-700.d-green-900_40.green-300',
      'amber-100.amber-700.d-amber-900_40.amber-300',
      'red-100.red-700.d-red-900_40.red-300',
      'blue-100.blue-700.d-blue-900_40.blue-300',
      'muted.muted-foreground.nodark',
    ],
    origin: ['frontend/src/components/pipeline-debug/panels/DataRow.tsx'],
    nearest: ['chip.md-2x0p5-xs-m-f-border', 'chip.md-2x0p5-xs-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-xs-m+f+border',
    export: 'Chip',
    tones: ['white_80.foreground.b-bark-200.d-bark-700_50.noink'],
    origin: [
      'frontend/src/components/camper/ParsedRequestsPanel.tsx',
      'frontend/src/components/debug/ParseIntentCard.tsx',
    ],
    nearest: ['chip.md-2x0p5-xs-m-f', 'chip.md-2x0p5-xs-sb-f'],
    note: '2 call-site files',
  },
  {
    shape: 'md-2x0.5-xs-sb',
    export: 'Chip',
    tones: ['rose-100.rose-700.d-rose-900_40.rose-400'],
    origin: ['frontend/src/components/pipeline-debug/PipelineRunSelector.tsx'],
    nearest: ['chip.md-2x0p5-xs-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-xs-sb+f',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-700.d-emerald-900_40.emerald-400',
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'rose-100.rose-700.d-rose-900_40.rose-400',
      'bark-100.bark-600.d-bark-700.bark-300',
    ],
    origin: ['frontend/src/components/pipeline-debug/PipelineBatchList.tsx'],
    nearest: ['chip.md-2x0p5-xs-sb', 'chip.md-2x0p5-xs-sb-f-tnum'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-xs-sb+f+gap-1',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-700.d-emerald-900_40.emerald-400',
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'rose-100.rose-700.d-rose-900_40.rose-400',
      'bark-100.bark-600.d-bark-700.bark-300',
    ],
    origin: ['frontend/src/components/pipeline-debug/PipelineRunSelector.tsx'],
    nearest: ['chip.md-2x0p5-xs-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-xs-sb+f+tnum',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-700.d-emerald-900_40.emerald-400',
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'rose-100.rose-700.d-rose-900_40.rose-400',
    ],
    origin: ['frontend/src/components/pipeline-debug/PipelineBatchList.tsx'],
    nearest: ['chip.md-2x0p5-xs-sb-f', 'chip.md-2x0p5-xs-sb'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0-10-b+leading-4',
    export: 'Chip',
    tones: [
      'amber-100.amber-800.d-amber-900_40.amber-300',
      'indigo-100.indigo-800.d-indigo-900_40.indigo-300',
    ],
    origin: ['frontend/src/components/BunkRequestRow.tsx'],
    nearest: ['chip.r-1p5x0p5-10-b'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-10-b',
    export: 'Chip',
    tones: [
      'forest-600.white.nodark',
      'forest-100.forest-700.d-forest-900_30.forest-300',
      'amber-100.amber-700.d-amber-900_30.amber-300',
    ],
    origin: ['frontend/src/kit/Timeline.tsx', 'frontend/src/components/lineage/HistoryDrawer.tsx'],
    nearest: ['chip.full-1p5x0p5-10-b', 'chip.r-1p5x0-10-b-leading-4'],
    note: '2 call-site files',
  },
  {
    shape: 'r-1.5x0.5-10-m+nowrap',
    export: 'Chip',
    tones: [
      'red-500_15.red-600.nodark',
      'amber-500_15.amber-600.nodark',
      'muted.muted-foreground.nodark',
    ],
    origin: ['frontend/src/components/PostValidationResultsModal.tsx'],
    nearest: ['chip.full-1p5x0p5-10-m', 'chip.r-1p5x0p5-10-b'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-10-sb+f',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-700.d-emerald-900_40.emerald-400',
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'rose-100.rose-700.d-rose-900_40.rose-400',
      'bark-100.bark-600.d-bark-700.bark-300',
      'forest-100.forest-700.d-forest-900_40.forest-400',
      'violet-100.violet-700.d-violet-900_40.violet-400',
      'sky-100.sky-700.d-sky-900_40.sky-400',
      'bark-100.bark-600.d-bark-800.bark-400',
    ],
    origin: [
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/pipeline-debug/PipelineBatchList.tsx',
      'frontend/src/utils/dispositionColors.ts',
    ],
    nearest: ['chip.md-1p5x0p5-10-sb-f', 'chip.r-1p5x0p5-10-sb-f-gap-1'],
    note: '3 call-site files',
  },
  {
    shape: 'r-1.5x0.5-10-sb+f+gap-1',
    export: 'Chip',
    tones: [
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'forest-100.forest-700.d-forest-900_40.forest-400',
    ],
    origin: ['frontend/src/components/debug/ParseAnalysisList.tsx'],
    nearest: ['chip.r-1p5x0p5-10-sb-f', 'chip.md-1p5x0p5-10-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-10.5+font-sans+normal-case+tracking-normal',
    export: 'Chip',
    tones: ['muted.foreground.nodark'],
    origin: ['frontend/src/components/AllCamperRequestsModal.tsx'],
    nearest: ['chip.r-1p5x0p5-inherit'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-9-b',
    export: 'Chip',
    tones: ['forest-600.white.nodark'],
    origin: ['frontend/src/kit/Timeline.tsx'],
    nearest: ['chip.r-1p5x0p5-10-b', 'chip.r-1p5x0p5-inherit'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-inherit',
    export: 'Chip',
    tones: [
      'green-100.green-700.d-green-900_30.green-400',
      'amber-100.amber-700.d-amber-900_30.amber-400',
      'stone-100.stone-600.d-stone-800.stone-400',
    ],
    origin: ['frontend/src/components/camper/ParsedRequestsPanel.tsx'],
    nearest: ['chip.r-1p5x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-inherit+f+gap-0.5',
    export: 'Chip',
    tones: ['yellow-100.yellow-800.nodark'],
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverRunsTable.tsx'],
    nearest: ['chip.r-1p5x0p5-inherit', 'chip.r-1p5x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-xs',
    export: 'Chip',
    tones: [
      'muted.muted-foreground.nodark',
      'emerald-100.emerald-700.d-emerald-900.emerald-200',
      'bark-100.bark-600.d-bark-700.bark-300',
      'stone-100.stone-600.d-stone-800.stone-400',
    ],
    origin: [
      'frontend/src/components/graph/filter/GraphFilterTree.tsx',
      'frontend/src/components/pipeline-debug/PipelineRunSelector.tsx',
      'frontend/src/components/admin/geo/CanonicalReferenceList.tsx',
    ],
    nearest: ['chip.r-1p5x0p5-inherit'],
    note: '3 call-site files',
  },
  {
    shape: 'r-1.5x0.5-xs+mono',
    export: 'Chip',
    tones: [
      'blue-50.blue-600.d-blue-950_30.blue-400',
      'green-50.green-600.d-green-950_30.green-400',
      'orange-50.orange-600.d-orange-950_30.orange-400',
      'red-50.red-600.d-red-950_30.red-400',
      'muted.muted-foreground.nodark',
    ],
    origin: ['frontend/src/components/OptimizeBunksButton.tsx'],
    nearest: ['chip.r-1p5x0p5-xs', 'chip.r-1p5x0p5-inherit'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-xs-m',
    export: 'Chip',
    tones: [
      'primary_20.primary.nodark',
      'forest-100.forest-700.d-forest-900_30.forest-300',
      'red-100.red-700.d-red-900_30.red-400',
      'forest-100.forest-700.d-forest-800.forest-300',
      'blue-100.blue-700.d-blue-900.blue-300',
      'amber-100.amber-700.d-amber-900.amber-300',
      'purple-100.purple-700.d-purple-900.purple-300',
      'stone-100.stone-700.d-stone-800.stone-300',
      'green-100.green-700.d-green-900.green-300',
      'gray-100.gray-700.d-gray-800.gray-300',
    ],
    origin: [
      'frontend/src/components/graph/filter/GraphFilterTree.tsx',
      'frontend/src/components/metrics/ComparisonSummaryTable.tsx',
      'frontend/src/components/metrics/geo/GeoComparisonDetailList.tsx',
      'frontend/src/components/admin/geo/CanonicalReferenceList.tsx',
      'frontend/src/components/admin/geo/MergeDialog.tsx',
      'frontend/src/components/admin/geo/ResolveDialog.tsx',
      'frontend/src/components/admin/geoConstants.ts',
    ],
    nearest: ['chip.r-1p5x0p5-xs', 'chip.full-1p5x0p5-xs-m'],
    note: '7 call-site files',
  },
  {
    shape: 'r-1.5x0.5-xs-m+f',
    export: 'Chip',
    tones: ['emerald-100.emerald-700.d-emerald-900_40.emerald-300'],
    origin: ['frontend/src/components/CohortDrillDownModal.tsx'],
    nearest: ['chip.r-1p5x0p5-xs-m-f-gap-1', 'chip.r-1p5x0p5-xs-m'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-xs-m+f+gap-1',
    export: 'Chip',
    tones: [
      'primary_10.primary.nodark',
      'emerald-100.emerald-700.d-emerald-900_40.emerald-300',
      'rose-100.rose-700.d-rose-900_40.rose-300',
      'amber-500_10.amber-600.d-nobg.amber-400',
    ],
    origin: [
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/CohortDrillDownModal.tsx',
      'frontend/src/components/SplitRequestModal.tsx',
    ],
    nearest: ['chip.r-1p5x0p5-xs-m-f', 'chip.r-1p5x0p5-xs-m'],
    note: '3 call-site files',
  },
  {
    shape: 'r-1x0.5-10-b+leading-none',
    export: 'Chip',
    tones: [
      'amber-100.amber-800.d-amber-900_30.amber-300',
      'blue-100.blue-800.d-blue-900_30.blue-300',
      'red-100.red-800.d-red-900_30.red-300',
      'stone-100.stone-700.d-stone-900_30.stone-400',
      'orange-100.orange-800.d-orange-900_30.orange-300',
    ],
    origin: ['frontend/src/kit/Timeline.tsx'],
    nearest: ['chip.r-1x0p5-9-b-leading-none', 'chip.r-1p5x0p5-10-b'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1x0.5-9-b',
    export: 'Chip',
    tones: ['sky-100.sky-700.d-sky-900_40.sky-400'],
    origin: ['frontend/src/components/pipeline-debug/PipelineBatchList.tsx'],
    nearest: ['chip.r-1x0p5-9-b-leading-none', 'chip.r-1p5x0p5-9-b'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1x0.5-9-b+f+leading-none',
    export: 'Chip',
    tones: [
      'amber-100.amber-800.d-amber-900_30.amber-300',
      'blue-100.blue-800.d-blue-900_30.blue-300',
      'red-100.red-800.d-red-900_30.red-300',
      'stone-100.stone-700.d-stone-900_30.stone-400',
      'orange-100.orange-800.d-orange-900_30.orange-300',
    ],
    origin: ['frontend/src/components/CamperDetailsPanel.tsx'],
    nearest: ['chip.r-1x0p5-9-b-leading-none', 'chip.r-1x0p5-9-b'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1x0.5-9-b+leading-none',
    export: 'Chip',
    tones: [
      'amber-100.amber-800.d-amber-900_30.amber-300',
      'blue-100.blue-800.d-blue-900_30.blue-300',
      'red-100.red-800.d-red-900_30.red-300',
      'stone-100.stone-700.d-stone-900_30.stone-400',
      'orange-100.orange-800.d-orange-900_30.orange-300',
    ],
    origin: ['frontend/src/kit/Timeline.tsx'],
    nearest: ['chip.r-1x0p5-9-b', 'chip.r-1x0p5-9-b-f-leading-none'],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x0.5-10-sb+f+gap-1.5',
    export: 'Chip',
    tones: [
      'forest-100.forest-700.d-forest-900_40.forest-400',
      'rose-100.rose-700.d-rose-900_40.rose-400',
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'violet-100.violet-700.d-violet-900_40.violet-400',
      'bark-100.bark-600.d-bark-800.bark-400',
    ],
    origin: ['frontend/src/components/debug/ParseAnalysisGroupedList.tsx'],
    nearest: ['chip.r-2x0p5-10-sb-f-tracking-wide-upper', 'chip.md-2x0p5-10-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x0.5-10-sb+f+tracking-wide+upper',
    export: 'Chip',
    tones: [
      'forest-100.forest-700.d-forest-900_40.forest-400',
      'rose-100.rose-700.d-rose-900_40.rose-400',
      'amber-100.amber-700.d-amber-900_40.amber-400',
      'violet-100.violet-700.d-violet-900_40.violet-400',
      'sky-100.sky-700.d-sky-900_40.sky-400',
      'bark-100.bark-600.d-bark-800.bark-400',
    ],
    origin: ['frontend/src/components/camper/ParsedRequestsPanel.tsx'],
    nearest: ['chip.r-2x0p5-10-sb-f-gap-1p5'],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x0.5-11-sb',
    export: 'Chip',
    tones: [
      'green-100.green-800.nodark',
      'yellow-100.yellow-800.nodark',
      'red-100.red-800.nodark',
      'gray-200.gray-700.nodark',
      'blue-100.blue-800.nodark.pulse',
      'gray-100.gray-700.nodark',
    ],
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverRunsTable.tsx'],
    nearest: ['chip.r-2x0p5-xs', 'chip.full-2x0p5-10-sb'],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x0.5-xs',
    export: 'Chip',
    tones: ['primary.primary-foreground.nodark'],
    origin: ['frontend/src/components/MergeRequestsModal.tsx'],
    nearest: ['chip.r-2x0p5-xs-border', 'chip.full-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x0.5-xs+border',
    export: 'Chip',
    tones: ['amber-50.amber-700.b-amber-200.nodark'],
    origin: ['frontend/src/pages/summer/SolverDebugPage/PinnedComparisonPanel.tsx'],
    nearest: ['chip.r-2x0p5-xs', 'chip.full-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x1-inherit',
    export: 'Chip',
    tones: ['green-100.green-700.d-green-900_30.green-400', 'muted.muted-foreground.nodark'],
    origin: ['frontend/src/components/camper/ParsedRequestsPanel.tsx'],
    nearest: ['chip.r-2x1-xs', 'chip.r-3x1-inherit'],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x1-xs',
    export: 'Chip',
    tones: ['primary_10.primary.nodark'],
    origin: ['frontend/src/components/MergeRequestsModal.tsx'],
    nearest: ['chip.r-2x1-inherit', 'chip.r-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'r-3x1-inherit',
    export: 'Chip',
    tones: [
      'blue-50.blue-900.nodark',
      'amber-50.amber-900.nodark',
      'rose-50.rose-900.nodark',
      'emerald-50.emerald-900.nodark',
      'red-50.red-900.nodark',
    ],
    origin: ['frontend/src/pages/summer/SolverDebugPage/DrillDownDrawer.tsx'],
    nearest: ['chip.r-2x1-inherit', 'chip.r-2x1-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5x0-10-b+f+border+cursor-pointer+justify-center',
    export: 'ChipButton',
    tones: ['amber-50.amber-800.b-amber-400.d-amber-900_30.amber-400'],
    origin: ['frontend/src/pages/metrics/registration/SessionAvailability.tsx'],
    nearest: ['chip.full-1p5x0-10-b-f-border-justify-center'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5x0-10-b+f+border+justify-center',
    export: 'Chip',
    tones: ['amber-50.amber-800.b-amber-400.d-amber-900_30.amber-400'],
    origin: ['frontend/src/pages/metrics/registration/SessionAvailability.tsx'],
    nearest: ['chip.full-1p5x0-10-b-f-border-cursor-pointer-justify-center'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5x0.5-10-sb+f+gap-0.5+nowrap',
    export: 'Chip',
    tones: ['indigo-100.indigo-800.d-indigo-950_50.indigo-300'],
    origin: ['frontend/src/components/weekend/MapUnitPopover.tsx'],
    nearest: ['chip.full-1p5x0p5-xs-sb-f-nowrap'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5x0.5-xs-m+border',
    export: 'Chip',
    tones: ['nobg.muted-foreground.b-border.nodark'],
    origin: ['frontend/src/components/weekend/LodgingUnitCard.tsx'],
    nearest: ['chip.full-1p5x0p5-xs-m', 'chip.full-1p5x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5x0.5-xs-sb',
    export: 'Chip',
    tones: ['nobg.white.nodark'],
    origin: ['frontend/src/components/weekend/MapUnitPopover.tsx'],
    nearest: ['chip.full-1p5x0p5-xs', 'chip.full-1p5x0p5-xs-m'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5x0.5-xs-sb+f+nowrap',
    export: 'Chip',
    tones: ['red-100.red-800.d-red-950_50.red-300'],
    origin: ['frontend/src/components/weekend/FamilyCard.tsx'],
    nearest: [
      'chip.full-1p5x0p5-10-sb-f-gap-0p5-nowrap',
      'chip.full-1p5x0p5-xs-sb',
      'chip.tip-full-1p5x0p5-xs-sb-f-nowrap',
    ],
    note: '1 call-site file',
  },
  {
    shape: 'full-2.5x0.5-xs-m',
    export: 'Chip',
    tones: ['white_20.noink.nodark'],
    origin: ['frontend/src/kit/Tiles.tsx'],
    nearest: ['chip.full-2p5x0p5-xs-m-border', 'chip.full-1p5x0p5-xs-m'],
    note: '1 call-site file: the chip on the Registration › Day 1 loud cards (`LoudCard`)',
  },
  {
    shape: 'full-2.5x0.5-xs-m+f+gap-1.5',
    export: 'Chip',
    tones: ['muted.muted-foreground.nodark'],
    origin: ['frontend/src/components/velocity/VelocityPaceCard.tsx'],
    nearest: ['chip.full-2p5x0p5-xs-m', 'chip.full-2x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+f+border+gap-0.5+pl-2.5+pr-1',
    export: 'Chip',
    tones: ['primary_10.primary.b-primary_30.nodark'],
    origin: ['frontend/src/components/admin/lodging/AliasUnitPicker.tsx'],
    nearest: ['chip.full-2x0p5-xs-m-f-gap-0p5', 'chip.full-2x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+f+gap-0.5',
    export: 'Chip',
    tones: [
      'forest-100.forest-700.d-forest-900_50.forest-300',
      'red-100.red-700.d-red-900_50.red-400',
    ],
    origin: ['frontend/src/components/metrics/RetentionNotableOutliers.tsx'],
    nearest: ['chip.full-2x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+tnum',
    export: 'Chip',
    tones: ['muted.muted-foreground.nodark'],
    origin: ['frontend/src/components/admin/lodging/UnitAreaGroup.tsx'],
    nearest: ['chip.full-2x0p5-xs-m', 'chip.full-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-sb',
    export: 'Chip',
    tones: [
      'amber-100.amber-700.d-amber-900_50.amber-300',
      'forest-100.forest-700.d-forest-900_50.forest-300',
      'green-100.green-700.d-green-900_50.green-300',
      'muted.muted-foreground.nodark',
    ],
    origin: [
      'frontend/src/components/weekend/FamilyDetailsPanel.tsx',
      'frontend/src/components/weekend/HouseholdRosterRow.tsx',
      'frontend/src/pages/WeekendRosterPage.tsx',
      'frontend/src/pages/WeekendSessionList.tsx',
    ],
    nearest: ['chip.full-2x0p5-xs', 'chip.full-2x0p5-xs-sb-border', 'chip.tip-full-2x0p5-xs-sb'],
    note: '4 call-site files',
  },
  {
    shape: 'full-2x0.5-xs-sb+border',
    export: 'Chip',
    tones: [
      'emerald-50.emerald-900.b-emerald-200.d-emerald-900_20.emerald-200',
      'muted_40.muted-foreground.b-border.nodark',
      'amber-50.amber-900.b-amber-200.d-amber-900_20.amber-200',
      'red-50.red-900.b-red-200.d-red-900_20.red-200',
    ],
    origin: ['frontend/src/components/weekend/ScenarioCompareModal.tsx'],
    nearest: ['chip.full-2x0p5-xs-sb', 'chip.full-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-sb+f',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-800.d-emerald-950_40.emerald-300',
      'red-100.red-800.d-red-950_40.red-300',
    ],
    origin: ['frontend/src/components/weekend/HousingNeedDetails.tsx'],
    nearest: ['chip.full-2x0p5-xs-sb-f-gap-1', 'chip.full-2x0p5-xs-m-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-sb+f+cursor-pointer+gap-1+hover-opacity-80+transition-opacity',
    export: 'ChipButton',
    tones: ['amber-100.amber-800.d-amber-950_40.amber-300'],
    origin: ['frontend/src/components/weekend/CabinWeekendChip.tsx'],
    nearest: ['chip.full-2x0p5-xs-sb-f-gap-1', 'chip.full-2x0p5-xs-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-sb+f+gap-1',
    export: 'Chip',
    tones: [
      'forest-100.forest-700.d-forest-900_50.forest-300',
      'amber-100.amber-700.d-amber-900_50.amber-300',
    ],
    origin: ['frontend/src/components/weekend/HouseholdRosterRow.tsx'],
    nearest: ['chip.full-2x0p5-xs-sb-f'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-sb+tnum',
    export: 'Chip',
    tones: ['muted.muted-foreground.nodark', 'primary.primary-foreground.nodark'],
    origin: ['frontend/src/components/weekend/PushWriteInsEntry.tsx'],
    nearest: ['chip.full-2x0p5-xs-sb', 'chip.full-2x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-10-b+tracking-wider+upper',
    export: 'Chip',
    tones: ['red-200.red-900.d-red-500_30.red-100'],
    origin: ['frontend/src/components/weekend/HousingNeedDetails.tsx'],
    nearest: ['chip.r-1p5x0p5-10-b', 'chip.full-1p5x0p5-10-b'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1x0.5-xs',
    export: 'Chip',
    tones: ['primary_10.primary.nodark', 'amber-100.amber-800.d-amber-900_30.amber-400'],
    origin: ['frontend/src/components/metrics/DrillDownModal.tsx'],
    nearest: ['chip.r-1x0p5-xs-m', 'chip.r-1p5x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1x0.5-xs-m',
    export: 'Chip',
    tones: [],
    origin: ['frontend/src/pages/metrics/trends/PhaseBadge.tsx'],
    nearest: ['chip.r-1x0p5-xs', 'chip.r-1p5x0p5-xs-m'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+font-sans',
    export: 'Chip',
    tones: ['amber-100.amber-700.d-amber-900_50.amber-300'],
    origin: ['frontend/src/components/camperships/shell/AidPageBand.tsx'],
    nearest: ['chip.full-2x0p5-xs-m', 'chip.full-2x0p5-xs-m-inline-block'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m',
    export: 'ChipButton',
    tones: ['muted.muted-foreground.nodark'],
    origin: ['frontend/src/components/admin/lodging/SessionAttributionRow.tsx'],
    nearest: ['chip.full-2x0p5-xs-m', 'chip.full-2x0p5-xs', 'chip.full-2x0p5-xs-m-inline-block'],
    note: '1 call-site file: the chip you click',
  },
  {
    shape: 'full-1.5x0.5-xs-sb+f+nowrap',
    export: 'ChipTip',
    tones: ['red-100.red-800.d-red-950_50.red-300'],
    origin: ['frontend/src/components/weekend/FamilyCard.tsx'],
    nearest: [
      'chip.full-1p5x0p5-xs-sb-f-nowrap',
      'chip.full-1p5x0p5-10-sb-f-gap-0p5-nowrap',
      'chip.full-1p5x0p5-xs-sb',
    ],
    note: '1 call-site file: the chip as the trigger of the kit Tooltip',
  },
  {
    shape: 'full-2x0.5-xs-sb',
    export: 'ChipTip',
    tones: ['muted.muted-foreground.nodark'],
    origin: [
      'frontend/src/components/weekend/HouseholdRosterRow.tsx',
      'frontend/src/components/weekend/FamilyDetailsPanel.tsx',
    ],
    nearest: ['chip.full-2x0p5-xs-sb', 'chip.full-2x0p5-xs', 'chip.full-2x0p5-xs-sb-border'],
    note: '2 call-site files: the chip as the trigger of the kit Tooltip',
  },
  {
    shape: 'full-0x0-xs-b+f+h-4+justify-center+tnum+w-4',
    export: 'Chip',
    tones: ['amber-200.amber-800.d-amber-800.amber-200'],
    origin: ['frontend/src/components/admin/SyncTab.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'full-0x0-xs-b+f+h-5+justify-center+w-5',
    export: 'Chip',
    tones: ['stone-300.noink.d-stone-600.noink'],
    origin: ['frontend/src/components/admin/ScaleGuideSidebar.tsx'],
    nearest: ['chip.full-1x0-xs-b-f-h-5-justify-center-min-w-20'],
    note: '1 call-site file',
  },
  {
    shape: 'full-1.5xpx-10.5-m',
    export: 'Chip',
    tones: ['muted.muted-foreground.nodark', 'amber-100.amber-800.d-amber-900_40.amber-300'],
    origin: ['frontend/src/components/admin/users/PermissionsTab.tsx'],
    nearest: ['chip.full-1p5x0p5-10-m', 'chip.full-1p5x0p5-xs-m'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+f+gap-1',
    export: 'Chip',
    tones: [
      'emerald-100.emerald-700.d-emerald-900_30.emerald-300',
      'amber-100.amber-700.d-amber-900_30.amber-300',
      'red-100.red-700.d-red-900_30.red-300',
    ],
    origin: ['frontend/src/components/admin/SheetsTab.tsx'],
    nearest: ['chip.full-2x0p5-xs-m-f', 'chip.full-2x0p5-xs-m-f-gap-1-transition-colors'],
    note: '1 call-site file',
  },
  {
    shape: 'full-2x0.5-xs-m+f+nowrap',
    export: 'Chip',
    tones: [
      'purple-100.purple-700.d-purple-900_30.purple-400',
      'emerald-100.emerald-700.d-emerald-900_30.emerald-300',
      'amber-100.amber-700.d-amber-900_30.amber-300',
      'sky-100.sky-700.d-sky-900_35.sky-300',
      'red-100.red-700.d-red-900_30.red-300',
      'muted.muted-foreground.nodark',
    ],
    origin: [
      'frontend/src/components/admin/audit/AuditLogTab.tsx',
      'frontend/src/components/admin/audit/auditStyles.ts',
    ],
    nearest: ['chip.full-2x0p5-xs-m-f', 'chip.full-2x0p5-xs-m-f-gap-0p5'],
    note: '2 call-site files',
  },
  {
    shape: 'full-9xpx-11.5-sb+f+leading-1.5+nowrap',
    export: 'Chip',
    tones: [
      'forest-200_60.forest-900.d-forest-800_60.forest-100',
      'sky-200_60.sky-900.d-sky-900_50.sky-100',
      'amber-100.amber-800.b-amber-300.d-amber-900_40.amber-200.bw',
      'red-200_70.red-800.d-red-900_50.red-200',
      'stone-200.stone-700.d-stone-800.stone-300',
    ],
    origin: [
      'frontend/src/components/camperships/household/DecisionPanel.tsx',
      'frontend/src/components/camperships/household/householdStyles.ts',
    ],
    nearest: [],
    note: '2 call-site files',
  },
  {
    shape: 'md-1.5x0-xs',
    export: 'Chip',
    tones: ['muted.muted-foreground.nodark'],
    origin: ['frontend/src/components/admin/users/UsersTable.tsx'],
    nearest: ['chip.md-1p5xpx-xs-m', 'chip.full-1p5x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'md-1.5x0-xs-m+f+leading-18+nowrap',
    export: 'Chip',
    tones: ['rose-100.rose-700.d-rose-900_30.rose-300'],
    origin: [
      'frontend/src/components/admin/users/PermissionsTab.tsx',
      'frontend/src/components/admin/users/CanDo.tsx',
      'frontend/src/components/admin/users/RoleDrawer.tsx',
      'frontend/src/components/admin/users/RolesMatrix.tsx',
    ],
    nearest: [],
    note: '4 call-site files',
  },
  {
    shape: 'md-1.5xpx-xs-m',
    export: 'Chip',
    tones: ['primary_12.primary.nodark'],
    origin: ['frontend/src/components/admin/audit/AuditLogTab.tsx'],
    nearest: ['chip.md-1p5x0-xs', 'chip.full-1p5x0p5-xs-m'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-12.5-m+leading-18+nowrap',
    export: 'Chip',
    tones: ['purple-100.purple-700.d-purple-900_30.purple-400'],
    origin: ['frontend/src/components/admin/users/UsersTable.tsx'],
    nearest: ['chip.button-md-2x0p5-12p5-m-leading-18-nowrap'],
    note: '1 call-site file',
  },
  {
    shape: 'md-2x0.5-12.5-m+leading-18+nowrap',
    export: 'ChipButton',
    tones: ['primary_12.primary.nodark.hov'],
    origin: [
      'frontend/src/components/admin/users/PermissionsTab.tsx',
      'frontend/src/components/admin/users/UsersTable.tsx',
    ],
    nearest: ['chip.md-2x0p5-12p5-m-leading-18-nowrap'],
    note: '2 call-site files: the chip you click',
  },
  {
    shape: 'md-2x1-inherit+border+flex+gap-1.5',
    export: 'Chip',
    tones: ['teal-50.teal-700.b-teal-200.d-teal-900_20.teal-300'],
    origin: ['frontend/src/components/admin/SyncTab.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0-10-b+leading-4+tracking-0.04em+upper',
    export: 'Chip',
    tones: [
      'emerald-600_15.emerald-700.d-nobg.emerald-400',
      'rose-100.rose-700.d-rose-900_30.rose-300',
    ],
    origin: [
      'frontend/src/components/admin/users/CanDo.tsx',
      'frontend/src/components/admin/users/UserDrawer.tsx',
      'frontend/src/components/admin/users/RoleDrawer.tsx',
    ],
    nearest: ['chip.r-1p5x0-10-b-leading-4', 'chip.r-1p5x0p5-10-b'],
    note: '3 call-site files',
  },
  {
    shape: 'r-1.5x0.5-10.5',
    export: 'Chip',
    tones: ['muted.muted-foreground.nodark'],
    origin: ['frontend/src/components/admin/users/UserDrawer.tsx'],
    nearest: ['chip.r-1p5x0p5-inherit', 'chip.r-1p5x0p5-xs'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5x0.5-xs+italic',
    export: 'Chip',
    tones: ['stone-100.stone-600.d-stone-800.stone-400'],
    origin: ['frontend/src/components/admin/geo/CanonicalReferenceList.tsx'],
    nearest: ['chip.r-1p5x0p5-xs', 'chip.r-1p5x0p5-inherit'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1.5xpx-inherit',
    export: 'Chip',
    tones: ['red-100.noink.d-red-900_35.noink', 'emerald-100.noink.d-emerald-900_35.noink'],
    origin: ['frontend/src/components/admin/audit/AuditLogTab.tsx'],
    nearest: ['chip.r-1p5x0p5-inherit', 'chip.r-1p5x0p5-10p5'],
    note: '1 call-site file',
  },
  {
    shape: 'r-1x0-10.5-b+align-1+border+border-current',
    export: 'Chip',
    tones: ['nobg.green-700.d-nobg.green-300', 'nobg.red-600.d-nobg.red-400'],
    origin: ['frontend/src/components/camperships/household/ReceiptVersions.tsx'],
    nearest: [],
    note: '1 call-site file',
  },
  {
    shape: 'r-2x0.5-xs-sb+f+tracking-wide+upper',
    export: 'Chip',
    tones: [
      'sky-100.sky-700.d-sky-900_50.sky-300',
      'amber-100.amber-700.d-amber-900_50.amber-300',
      'orange-100.orange-700.d-orange-900_50.orange-300',
      'red-100.red-700.d-red-900_50.red-300',
      'slate-100.slate-600.d-slate-800.slate-300',
      'forest-100.forest-700.d-forest-900_50.forest-300',
    ],
    origin: ['frontend/src/components/admin/ConfigInputs.tsx'],
    nearest: ['chip.r-2x0p5-10-sb-f-tracking-wide-upper', 'chip.full-2x0p5-xs-sb-f'],
    note: '1 call-site file',
  },
]

/** The first row of a shape is chipId(shape); a later row of the same shape takes its sibling's prefix. */
function rowId(row: ShapeRow): string {
  if (
    row.export === 'ChipButton' &&
    SHAPE_ROWS.some((r) => r.shape === row.shape && r.export === 'Chip')
  )
    return chipId(row.shape, 'button')
  if (
    row.export === 'ChipTip' &&
    SHAPE_ROWS.some((r) => r.shape === row.shape && r.export === 'Chip')
  )
    return chipId(row.shape, 'tip')
  if (
    row.export === 'ChipLink' &&
    SHAPE_ROWS.some((r) => r.shape === row.shape && r.export === 'Chip')
  )
    return chipId(row.shape, 'link')
  return chipId(row.shape)
}

function rowToEntry(row: ShapeRow): KitEntry {
  return {
    id: rowId(row),
    family: 'chip',
    export: row.export,
    variant: row.shape,
    status: 'provisional',
    origin: [...row.origin],
    nearest: [...row.nearest],
    note: row.note,
    specimen: specimenOf(row),
  }
}

const ALL_ORIGINS = [...new Set(SHAPE_ROWS.flatMap((r) => r.origin))]

export const entries: KitEntry[] = [
  ...SHAPE_ROWS.map(rowToEntry),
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
  {
    id: 'chip.shapes',
    family: 'chip',
    export: 'CHIP_SHAPES',
    status: 'provisional',
    origin: ALL_ORIGINS,
    nearest: ['chip.status-pill'],
    note: 'Every captured chip shape (size, radius, padding, weight, layout), on one tone.',
    specimen: () =>
      wrap(
        ...(Object.keys(CHIP_SHAPES) as ChipShape[]).map((shape) => (
          <Chip key={shape} shape={shape} tone="muted.muted-foreground.nodark">
            Sample
          </Chip>
        ))
      ),
  },
  {
    id: 'chip.tones',
    family: 'chip',
    export: 'CHIP_TONES',
    status: 'provisional',
    origin: ALL_ORIGINS,
    nearest: ['chip.status-pill'],
    note: 'Every captured chip tone (colour tokens), on one shape.',
    specimen: () =>
      wrap(
        ...(Object.keys(CHIP_TONES) as ChipTone[]).map((tone) => (
          <Chip key={tone} shape="full-2x0.5-xs-m" tone={tone}>
            Sample
          </Chip>
        ))
      ),
  },
]

export const captured: readonly KitFamily[] = ['chip']
