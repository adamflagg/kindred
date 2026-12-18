import { createElement } from 'react'
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { X } from 'lucide-react'

import { KIT_FLABEL, KIT_TOOLBAR } from './tokens'

// Today's toolbar looks, captured as they render (kit capture 06). Every string is copied from its origin
// call site, including the missing dark: partners; the maps are private so only components are exported.

export type ToolbarRowVariant =
  | 'requestsHead'
  | 'requestsFilters'
  | 'bulkRequests'
  | 'heroBand'
  | 'areaBand'
  | 'graphHead'
  | 'scenarioFilter'
  | 'scenarioFilterWrap'
  | 'bulkLock'
  | 'solverFilters'
  | 'pipelineCard'
  | 'parseCard'
  | 'roster'
  | 'bulkFriend'
  | 'velocityCard'
  | 'geoLayers'
  | 'zoom'
  | 'drillDown'
  | 'syncCard'
  | 'syncWell'
  | 'syncChecks'
  | 'syncPipeline'
  | 'auditCard'
  | 'auditCountLine'
  | 'users'
  | 'rolesHead'
  | 'floatingSave'
  | 'introActions'
  | 'aliasesFilter'
  | 'floatingBulk'
  | 'geoFooter'
  | 'kitBare'

/** Class strings per nesting level, outermost first; the children go in the innermost level. */
const TOOLBAR_ROWS: Record<ToolbarRowVariant, readonly string[]> = {
  requestsHead: ['border-border border-b p-3 sm:p-4', 'flex items-center gap-3'],
  requestsFilters: ['border-border border-b px-4 py-2', 'flex flex-wrap items-center gap-4'],
  bulkRequests: [
    'fixed right-0 bottom-0 left-0 z-50 bg-background/95 border-border border-t shadow-lg backdrop-blur-sm transition-transform duration-300 ease-out will-change-transform',
    'mx-auto max-w-7xl px-4 py-3 sm:px-6',
    'flex items-center justify-between gap-4',
  ],
  // the inner row only: the gradient frame is kit PageBandFrame's, used around this row
  heroBand: ['flex flex-col gap-3 sm:flex-row sm:items-center'],
  areaBand: [
    'border-border/50 border-b py-2.5',
    'flex flex-wrap items-center justify-between gap-4',
  ],
  graphHead: [
    'border-border relative z-30 border-b px-4 py-2',
    'flex items-center justify-between gap-3',
  ],
  scenarioFilter: ['mb-4 flex items-center gap-2'],
  scenarioFilterWrap: ['mb-4 flex flex-wrap items-center gap-2'],
  bulkLock: [
    'bg-background shadow-lodge-lg fixed right-0 bottom-0 left-0 z-40 border-t',
    'container mx-auto px-4 py-3',
    'flex items-center justify-between gap-4',
  ],
  solverFilters: ['relative mb-4 flex items-center gap-3 text-sm'],
  pipelineCard: [
    'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 p-3',
    'flex flex-wrap items-center gap-3',
  ],
  parseCard: [
    'card-lodge bg-parchment-100/50 dark:bg-bark-900/30 flex flex-wrap items-center gap-4 p-4',
  ],
  roster: ['mb-3 flex flex-wrap items-center justify-between gap-3'],
  bulkFriend: [
    'bg-background shadow-lodge-lg fixed right-0 bottom-0 left-0 z-40 border-t',
    'container mx-auto px-4 py-3',
    'flex flex-wrap items-center justify-between gap-4',
  ],
  velocityCard: ['card-lodge p-4', 'flex flex-wrap items-start justify-between gap-4'],
  geoLayers: ['flex flex-wrap items-center gap-x-4 gap-y-2'],
  zoom: ['mb-3 flex flex-wrap items-center gap-3 text-sm'],
  drillDown: ['border-border flex items-center gap-3 border-b px-6 py-3'],
  syncCard: [
    'bg-card border-border shadow-lodge-sm overflow-hidden rounded-xl border',
    'flex flex-col gap-4 p-3 sm:p-4 lg:flex-row lg:items-center',
  ],
  syncWell: [
    'bg-muted/50 dark:bg-muted/30 border-border/50 flex items-center gap-2 rounded-xl border p-1.5',
  ],
  syncChecks: ['lg:border-border/50 flex items-center gap-4 lg:border-l lg:pl-4'],
  syncPipeline: ['flex items-center justify-between gap-3'],
  auditCard: [
    'bg-card border-border shadow-lodge-sm flex flex-wrap items-center gap-2.5 rounded-xl border p-3',
  ],
  auditCountLine: ['text-muted-foreground flex justify-between px-0.5 pt-2 text-sm'],
  users: ['flex flex-wrap items-center gap-2.5'],
  rolesHead: ['mb-3 flex items-center justify-between gap-3'],
  floatingSave: [
    'animate-in slide-in-from-bottom-4 fixed right-4 bottom-4 z-50 flex items-center gap-3 duration-200 sm:right-6 sm:bottom-6',
  ],
  introActions: ['flex flex-wrap items-center justify-between gap-3'],
  aliasesFilter: ['mb-3 flex items-center gap-3'],
  floatingBulk: [
    'animate-in slide-in-from-bottom-4 border-forest-300 bg-forest-50 dark:border-forest-600 dark:bg-forest-800 fixed right-4 bottom-4 z-50 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 shadow-lg duration-200 sm:right-6 sm:bottom-6',
  ],
  geoFooter: ['border-border bg-muted/30 flex items-center justify-between border-t px-4 py-2'],
  kitBare: [KIT_TOOLBAR],
}

/** Today's toolbar shells, one class string per nesting level, outermost first; children go in the innermost. */
export function ToolbarRow({
  variant,
  className,
  children,
  ...rest
}: {
  readonly variant: ToolbarRowVariant
  /** A STATE token only (the bulk bar's slide, Lock's add-mode border); static classes live in the map. */
  readonly className?: string | undefined
  readonly children: ReactNode
} & Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'>) {
  const levels = TOOLBAR_ROWS[variant]
  let inner: ReactNode = children
  for (let i = levels.length - 1; i >= 1; i--) inner = <div className={levels[i]}>{inner}</div>
  const outer = className ? `${levels[0]} ${className}` : levels[0]
  return (
    <div {...rest} className={outer}>
      {inner}
    </div>
  )
}

export type ToolbarTextVariant =
  | 'requestsTitle'
  | 'requestsCount'
  | 'chipGroupLabel'
  | 'bulkCount'
  | 'bulkPreview'
  | 'graphTitle'
  | 'filterLabelSm'
  | 'selectedCount'
  | 'mutedSm'
  | 'dangerSm'
  | 'dangerLine'
  | 'controlLabelXs'
  | 'filtersHead'
  | 'semiboldSm'
  | 'countSm'
  | 'groupHeading'
  | 'hintXs'
  | 'muted'
  | 'flabel'
  | 'seasonLine'
  | 'auditHint'
  | 'intro'
  | 'mutedXs'
  | 'selectedCountSemibold'
  | 'leadRest'

type TextTag = 'span' | 'div' | 'p' | 'label' | 'h2' | 'h3'

const TOOLBAR_TEXTS: Record<ToolbarTextVariant, { tag: TextTag; className: string }> = {
  requestsTitle: {
    tag: 'h2',
    className: 'font-display text-foreground hidden text-lg font-semibold sm:block',
  },
  requestsCount: {
    tag: 'div',
    className: 'text-muted-foreground hidden flex-shrink-0 text-xs sm:block',
  },
  chipGroupLabel: { tag: 'span', className: 'text-muted-foreground text-xs font-semibold' },
  bulkCount: {
    tag: 'div',
    className: 'text-foreground flex items-center gap-2 text-sm font-medium',
  },
  bulkPreview: { tag: 'span', className: 'text-muted-foreground hidden truncate text-sm sm:block' },
  graphTitle: {
    tag: 'h3',
    className: 'font-display text-foreground flex min-w-0 shrink items-center gap-2 font-semibold',
  },
  filterLabelSm: { tag: 'span', className: 'text-muted-foreground mr-2 text-sm' },
  selectedCount: { tag: 'span', className: 'font-medium' },
  mutedSm: { tag: 'span', className: 'text-muted-foreground text-sm' },
  dangerSm: { tag: 'span', className: 'text-destructive text-sm' },
  dangerLine: { tag: 'div', className: 'text-destructive flex items-center gap-2 text-sm' },
  controlLabelXs: { tag: 'label', className: 'text-muted-foreground text-xs font-medium' },
  filtersHead: {
    tag: 'div',
    className: 'text-forest-600 dark:text-forest-400 flex items-center gap-2',
  },
  semiboldSm: { tag: 'span', className: 'text-sm font-semibold' },
  countSm: { tag: 'span', className: 'text-muted-foreground text-sm tabular-nums' },
  groupHeading: { tag: 'h3', className: 'text-foreground mb-2 text-sm font-medium' },
  hintXs: { tag: 'p', className: 'text-muted-foreground mt-1 text-xs' },
  muted: { tag: 'span', className: 'text-muted-foreground' },
  flabel: { tag: 'span', className: KIT_FLABEL },
  seasonLine: { tag: 'p', className: 'text-muted-foreground text-sm whitespace-nowrap' },
  auditHint: { tag: 'p', className: 'text-muted-foreground px-0.5 text-xs' },
  intro: { tag: 'p', className: 'text-muted-foreground max-w-2xl text-sm' },
  mutedXs: { tag: 'span', className: 'text-muted-foreground text-xs' },
  selectedCountSemibold: {
    tag: 'span',
    className: 'text-foreground text-sm font-semibold tabular-nums',
  },
  leadRest: { tag: 'span', className: 'text-muted-foreground font-normal' },
}

/** Words in a toolbar: a count, a label, a title, a hint. The variant fixes the element and its classes. */
export function ToolbarText({
  variant,
  children,
  ...rest
}: {
  readonly variant: ToolbarTextVariant
  readonly children: ReactNode
} & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'> & { readonly htmlFor?: string }) {
  const { tag, className } = TOOLBAR_TEXTS[variant]
  return createElement(tag, { ...rest, className }, children)
}

export type ToolbarDividerVariant = 'bar' | 'well' | 'geo'

const TOOLBAR_DIVIDERS: Record<ToolbarDividerVariant, string> = {
  bar: 'bg-border h-6 w-px',
  well: 'bg-border/50 h-6 w-px',
  geo: 'bg-border hidden h-5 w-px sm:block',
}

/** A vertical rule between toolbar groups. */
export function ToolbarDivider({
  variant,
  ...rest
}: { readonly variant: ToolbarDividerVariant } & Omit<
  HTMLAttributes<HTMLDivElement>,
  'className' | 'children'
>) {
  return <div {...rest} className={TOOLBAR_DIVIDERS[variant]} />
}

export type FilterPillVariant = 'usersRole'

const FILTER_PILLS: Record<FilterPillVariant, string> = {
  usersRole:
    'bg-primary/12 text-primary inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm',
}

/** A removable filter shown as a pill, the clear ✕ an icon button; sibling of FilterChip (different markup). */
export function FilterPill({
  variant,
  clear,
  children,
  ...rest
}: {
  readonly variant: FilterPillVariant
  /** The ✕ button's own attributes (type, aria-label, onClick), in the call site's order. */
  readonly clear: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'>
  readonly children: ReactNode
} & Omit<HTMLAttributes<HTMLSpanElement>, 'className' | 'children'>) {
  return (
    <span {...rest} className={FILTER_PILLS[variant]}>
      {children}
      <button {...clear}>
        <X className="h-3.5 w-3.5" />
      </button>
    </span>
  )
}
