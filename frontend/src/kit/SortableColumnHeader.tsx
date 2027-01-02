import type { CSSProperties, ReactNode } from 'react'

export type SortDirection = 'ascending' | 'descending'

export interface SortableColumnHeaderProps {
  /** Visible column label. Also the accessible name of both the cell and the button. */
  label: string
  /** How this column is currently sorted; null when it is not the active sort column. */
  direction: SortDirection | null
  /** Fired on click, Enter and Space — a real <button> gives the latter two for free. */
  onSort: () => void
  /** Which side the label stands, as the column's cells do. Over figures on the right the arrow goes before it. */
  align?: 'left' | 'right' | 'center' | undefined
  /** Which way a first click sorts this column: the pale arrow under the pointer says it. */
  firstSort?: SortDirection | undefined
  /** Host element. 'th' inside a real <table>; 'div' for ARIA-grid surfaces. Default 'th'. */
  as?: 'th' | 'div'
  /** Classes on the host cell — grid sizing, responsive hiding, borders. */
  className?: string
  /** Inline style on the host cell (a pinned column's left offset). */
  style?: CSSProperties | undefined
  /** A native title on the host cell (the full words behind a short header). */
  title?: string | undefined
  /** A note mark or similar that rides after the label, inside the button. */
  labelSuffix?: ReactNode
  /** Spans, for a header over a grouped or two-row head (th only). */
  colSpan?: number | undefined
  rowSpan?: number | undefined
  /** Classes on the inner button: a wider click area, a focus ring. Its side and its ink are set here. */
  buttonClassName?: string
  /** How the label and its note mark line up; by default on their middle, 4px apart. */
  layoutClassName?: string
}

const classes = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(' ')

/** The button fills the cell, so the label's side is set on the button, not by the cell's text-align. */
const JUSTIFY = { left: 'justify-start', right: 'justify-end', center: 'justify-center' } as const
/**
 * The arrow is 7px wide and keeps 3 from its word and 3 from the column's line: 13, the cell's own 8 and these 5. Held
 * in every column at all times, so none gets wider when it is sorted; on both sides of a centred word.
 */
const ROOM = { left: 'pr-[5px]', right: 'pl-[5px]', center: 'px-[5px]' } as const

/**
 * The app's one sort arrow, 7 by 10. It hangs on the word and takes no room, so nothing moves when a column is
 * sorted: after the word, or before it over figures, whose ends the word keeps; past a note number if one follows.
 */
function SortArrow({
  direction,
  firstSort,
  place,
}: {
  direction: SortDirection | null
  firstSort: SortDirection
  place: string
}) {
  const turned = (direction ?? firstSort) === 'descending' ? 'rotate-180' : ''
  const ink = direction === null ? 'opacity-0 group-hover/sort:opacity-45' : ''
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 7 10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={classes('absolute top-1/2 -mt-[5px] h-2.5 w-[7px]', place, turned, ink)}
    >
      <path d="M3.5 9V1.2M.9 3.8 3.5 1.2l2.6 2.6" />
    </svg>
  )
}

/**
 * One sortable column header, shared by every sortable table/grid in the app.
 *
 * At rest a column that can be sorted is its word alone; the sorted one is dark, with the arrow (owner,
 * 2027-01-01, 462 a). Under the pointer another word turns dark and shows a pale arrow.
 *
 * No aria-label. A `<th>` takes its accessible name from its contents, so an
 * aria-label on this button would rename the column itself and every data
 * cell would announce as "Sort by sleeps, 4". The button role is what makes
 * the control discoverable; issue #1897 attributed that to the aria-label,
 * which is where it was wrong.
 *
 * aria-sort is omitted, not "none", on inactive columns — matches the
 * WAI-ARIA APG sortable-table example; "none" is the implicit default and
 * conveys nothing.
 */
export function SortableColumnHeader({
  label,
  direction,
  onSort,
  align = 'left',
  firstSort = 'ascending',
  as = 'th',
  className,
  style,
  title,
  labelSuffix,
  colSpan,
  rowSpan,
  buttonClassName,
  layoutClassName = 'items-center gap-1',
}: SortableColumnHeaderProps) {
  const Host = as
  // Beside a centred word a note number takes no room, so the word alone stands on the column's middle
  const hung = align === 'center' && labelSuffix !== undefined
  const place =
    align === 'right'
      ? 'right-[calc(100%+3px)]'
      : labelSuffix === undefined
        ? 'left-[calc(100%+3px)]'
        : 'left-[calc(100%+11px)]'

  return (
    <Host
      role="columnheader"
      aria-sort={direction ?? undefined}
      className={className}
      style={style}
      title={title}
      colSpan={colSpan}
      rowSpan={rowSpan}
    >
      <button
        type="button"
        onClick={onSort}
        className={classes(
          'group/sort inline-flex w-full cursor-pointer bg-transparent text-left',
          layoutClassName,
          JUSTIFY[align],
          hung ? 'px-[13px]' : ROOM[align],
          direction === null ? 'hover:text-foreground' : 'text-foreground',
          buttonClassName
        )}
      >
        <span className="relative">
          {label}
          <SortArrow direction={direction} firstSort={firstSort} place={place} />
        </span>
        {hung ? <span className="-ml-1 w-0">{labelSuffix}</span> : labelSuffix}
      </button>
    </Host>
  )
}
