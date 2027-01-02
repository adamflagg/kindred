/** The pieces Forecast's session table and length table share: the frame, the headers, the notes. */
import { Fragment, type ReactNode } from 'react'
import type { SortHeads } from '../../../hooks/useTableSort'
import { TableSortHeader } from '../../../kit/TableSortHeader'
import { TABLE_LOOK, narrowSides } from '../../../kit/tableLooks'
import { KIT_NOTES, KIT_SMALL } from '../../../kit/tokens'
import type { ApiNotCompared } from '../../../types/api-types'
import { maxGap } from '../../../utils/sessionMax'
import { NO_FIGURE } from './forecastFormat'

/** 14 columns with dollars in fit a 1280px screen at 6px a side; Forecast's other tables stand on the same. */
const LOOK = narrowSides(TABLE_LOOK.figures, 'px-1.5')
/** The sort arrow before a word needs 8px at its left to keep 3 from the line. */
const SORT_NUM = `${LOOK.thNum} pl-2`

/** Which figures the page can show: both tables read the same ones. */
export interface ForecastRead {
  readonly year: number
  readonly priorBasis: 'same_point' | 'final' | 'unavailable'
  /** MG-8: false when the season's dates can't be used: the prior columns have no comparison to show. */
  readonly showPrior: boolean
  /** False when last year has nothing to show: its read failed, or it is Day 1 of an opening it did not have. */
  readonly hasPriorDay: boolean
  /** The Maxes could not be read: a blank one is not "not set". */
  readonly maxUnread: boolean
  /** The list that matches sessions could not be read: a session with no match is not "no match". */
  readonly pairingUnread: boolean
  /** The session length picked. Rows of any other length are out of view. */
  readonly picked: readonly string[]
  /** By section, what a season cancelled, so nothing compares it. */
  readonly notCompared: Readonly<Record<string, ApiNotCompared>>
  /** The short name of a session of `year` that the answer lists by name alone. */
  readonly short: (year: number) => (name: string) => string
}

export function ForecastFrame({ children }: { children: ReactNode }) {
  return (
    <div className={LOOK.frame}>
      <table className={LOOK.table}>{children}</table>
    </div>
  )
}

export function ForecastHeading({
  children,
  compares,
  right,
}: {
  children: ReactNode
  /** What the table compares, in words beside its name. */
  compares?: string | null
  right?: ReactNode
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-muted-foreground text-sm font-semibold uppercase">{children}</h3>
        {compares && <span className={KIT_SMALL}>{compares}</span>}
      </div>
      {right}
    </div>
  )
}

export function ForecastSortHead<F extends string>({
  label,
  field,
  sort,
  align = 'right',
  wide = false,
  suffix,
}: {
  label: string
  field: F
  sort: SortHeads<F>
  align?: 'left' | 'right'
  /** Shown from the lg width up. */
  wide?: boolean
  suffix?: ReactNode
}) {
  return (
    <TableSortHeader
      bare
      label={label}
      labelSuffix={suffix}
      align={align}
      {...sort.head(field)}
      className={`${wide ? 'hidden lg:table-cell' : ''} ${align === 'left' ? LOOK.th : SORT_NUM}`}
    />
  )
}

/** What a table's figures count, said under it with no hovering. */
export function ForecastNotes({
  testId,
  notes,
}: {
  testId: string
  notes: ReadonlyArray<{ key: string; text: ReactNode }>
}) {
  if (notes.length === 0) return null
  return (
    <ul data-testid={testId} className={`${KIT_NOTES} mt-2.5 ml-0.5 max-w-[1000px] space-y-0.5`}>
      {notes.map((note) => (
        <li key={note.key}>{note.text}</li>
      ))}
    </ul>
  )
}

/** Items in a row, each kept whole with the mark after it, so no wrapped line starts with the mark. */
export function Joined({ items, mark }: { items: readonly ReactNode[]; mark: string }) {
  return items.map((item, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className="whitespace-nowrap">
        {item}
        {i < items.length - 1 && mark}
      </span>
    </Fragment>
  ))
}

/** No Max typed: said in words, in no colour, never as open space (#2942). A Max that could not be read is a dash. */
export const NoMax = ({ unread }: { unread: boolean }) => (
  <span className="text-muted-foreground text-xs font-normal">{unread ? NO_FIGURE : maxGap()}</span>
)

/** A note's lead term. */
export const Term = ({ children }: { children: ReactNode }) => (
  <b className="text-foreground font-semibold">{children}</b>
)

/** A figure inside a note or a list of sessions. */
export const Figure = ({ children }: { children: ReactNode }) => (
  <span className="text-foreground font-semibold tabular-nums">{children}</span>
)
