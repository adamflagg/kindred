import { createElement } from 'react'
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { X } from 'lucide-react'

import { KIT_FLABEL, KIT_TOOLBAR } from './tokens'

// The row above a list and the box after ticking rows, one of each (owner, 2026-12-31), and the toolbar looks still
// drawn as they were captured (kit capture 06). The maps are private so only components are exported.

export type ToolbarRowVariant =
  | 'list'
  | 'listCard'
  | 'listCardEdge'
  | 'listDialog'
  | 'picked'
  | 'heroBand'
  | 'graphHead'
  | 'geoLayers'
  | 'auditCountLine'
  | 'floatingSave'
  | 'introActions'
  | 'kitBare'

/** One line on a laptop; it wraps only where the window is narrower than the row. */
const LIST_ROW =
  'flex min-h-[30px] flex-wrap items-center gap-x-2.5 gap-y-2 text-[12.5px] leading-[18px]'

/** Class strings per nesting level, outermost first; the children go in the innermost level. */
const TOOLBAR_ROWS: Record<ToolbarRowVariant, readonly string[]> = {
  list: [LIST_ROW],
  // the same row as the first line of the list's own card, and of a dialog
  listCard: ['border-border border-b px-3.5 py-1.5', LIST_ROW],
  // over a table whose end columns stand 16px in (`cardEdge`)
  listCardEdge: ['border-border border-b px-4 py-1.5', LIST_ROW],
  listDialog: ['border-border border-b px-6 py-2.5', LIST_ROW],
  // Over the list, so the list keeps room under its last row while this shows (the call site's pb-20).
  picked: [
    'bg-card border-border text-foreground animate-in fixed inset-x-0 bottom-4 z-40 mx-auto flex w-max max-w-[calc(100vw-32px)] items-center gap-3.5 rounded-xl border px-3 py-2 shadow-[0_8px_28px_hsl(var(--shadow-color)/0.22),0_2px_6px_hsl(var(--shadow-color)/0.12)]',
  ],
  // the inner row only: the gradient frame is kit PageBandFrame's, used around this row
  heroBand: ['flex flex-col gap-3 sm:flex-row sm:items-center'],
  graphHead: [
    'border-border relative z-30 border-b px-4 py-2',
    'flex items-center justify-between gap-3',
  ],
  geoLayers: ['flex flex-wrap items-center gap-x-4 gap-y-2'],
  auditCountLine: ['text-muted-foreground flex justify-between px-0.5 pt-2 text-sm'],
  floatingSave: [
    'animate-in slide-in-from-bottom-4 fixed right-4 bottom-4 z-50 flex items-center gap-3 duration-200 sm:right-6 sm:bottom-6',
  ],
  introActions: ['flex flex-wrap items-center justify-between gap-3'],
  kitBare: [KIT_TOOLBAR],
}

/** A toolbar shell, one class string per nesting level, outermost first; children go in the innermost. */
export function ToolbarRow({
  variant,
  className,
  right,
  rightMin,
  children,
  ...rest
}: {
  readonly variant: ToolbarRowVariant
  /** Placement (a margin), or a STATE token (Lock's add-mode border); the look lives in the map. */
  readonly className?: string | undefined
  /** The row's right end: counts, the search, then buttons. */
  readonly right?: ReactNode
  /** For a row whose filters grow: `right` keeps one line down to this many px, its search (with a `minWidth`) giving way. */
  readonly rightMin?: number
  readonly children?: ReactNode
} & Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'>) {
  const levels = TOOLBAR_ROWS[variant]
  let inner: ReactNode = (
    <>
      {children}
      {right !== undefined && (
        <div
          {...(rightMin === undefined
            ? { className: 'ml-auto flex min-w-0 flex-wrap items-center gap-2.5' }
            : {
                className: 'ml-auto flex flex-1 items-center justify-end gap-2.5',
                style: { minWidth: `min(${rightMin}px, 100%)` },
              })}
        >
          {right}
        </div>
      )}
    </>
  )
  for (let i = levels.length - 1; i >= 1; i--) inner = <div className={levels[i]}>{inner}</div>
  const outer = className ? `${levels[0]} ${className}` : levels[0]
  return (
    <div {...rest} className={outer}>
      {inner}
    </div>
  )
}

export type ToolbarTextVariant =
  | 'listTitle'
  | 'listLead'
  | 'listCount'
  | 'picked'
  | 'bulkPreview'
  | 'graphTitle'
  | 'mutedSm'
  | 'dangerSm'
  | 'dangerLine'
  | 'flabel'
  | 'auditHint'
  | 'intro'
  | 'leadRest'

type TextTag = 'span' | 'div' | 'p' | 'h2' | 'h3'

/** The list's name or its count, first on its row. */
const LIST_LEAD = 'text-foreground font-sans text-sm font-bold whitespace-nowrap'

const TOOLBAR_TEXTS: Record<ToolbarTextVariant, { tag: TextTag; className: string }> = {
  listTitle: { tag: 'h2', className: LIST_LEAD },
  listLead: { tag: 'span', className: LIST_LEAD },
  listCount: { tag: 'span', className: 'text-muted-foreground whitespace-nowrap tabular-nums' },
  picked: {
    tag: 'span',
    className: 'text-foreground flex items-center gap-2 text-sm font-semibold tabular-nums',
  },
  bulkPreview: { tag: 'span', className: 'text-muted-foreground hidden truncate text-sm sm:block' },
  graphTitle: {
    tag: 'h3',
    className: 'font-display text-foreground flex min-w-0 shrink items-center gap-2 font-semibold',
  },
  mutedSm: { tag: 'span', className: 'text-muted-foreground text-sm' },
  dangerSm: { tag: 'span', className: 'text-destructive text-sm' },
  dangerLine: { tag: 'div', className: 'text-destructive flex items-center gap-2 text-sm' },
  flabel: { tag: 'span', className: KIT_FLABEL },
  auditHint: { tag: 'p', className: 'text-muted-foreground px-0.5 text-xs' },
  intro: { tag: 'p', className: 'text-muted-foreground max-w-2xl text-sm' },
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
} & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'>) {
  const { tag, className } = TOOLBAR_TEXTS[variant]
  return createElement(tag, { ...rest, className }, children)
}

export type ToolbarDividerVariant = 'bar'

const TOOLBAR_DIVIDERS: Record<ToolbarDividerVariant, string> = {
  bar: 'bg-border h-6 w-px',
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
