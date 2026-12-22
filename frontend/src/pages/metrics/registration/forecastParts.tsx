/** The pieces Forecast's session table and length table share: the frame, the headers, the pending words, the notes. */
import { Fragment, type ReactNode } from 'react'
import { DefRef } from '../../../kit/DefinitionNotes'
import { TableSortHeader } from '../../../kit/TableSortHeader'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { KIT_NOTES } from '../../../kit/tokens'
import {
  PRIORITY_DAY_NOTE,
  PRIORITY_DAY_PENDING,
  PRIORITY_DAY_PENDING_CLASS,
} from '../../../utils/priorityDay'

const LOOK = TABLE_LOOK.forecast

/** Which figures the page can show: both tables read the same ones. */
export interface ForecastRead {
  readonly year: number
  readonly priorBasis: 'same_point' | 'final' | 'unavailable'
  /** MG-8: false when the season's dates can't be used: the prior columns have no comparison to show. */
  readonly showPrior: boolean
  /** On the priority date itself the same-point change reads "updates tomorrow" (ruling 9). */
  readonly deltaPending: boolean
  /** The prior columns are read through the next day: a priority, early or open date (decision 45). */
  readonly priorityDay: boolean
}

export function ForecastFrame({ children }: { children: ReactNode }) {
  return (
    <div className={LOOK.wrap}>
      <table className={LOOK.table}>{children}</table>
    </div>
  )
}

export function ForecastHeading({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <h3 className="text-muted-foreground text-sm font-semibold uppercase">{children}</h3>
      {right}
    </div>
  )
}

/** The mark on a prior column's head on a priority, early or open date. */
export const PriorityMark = () => <DefRef n={1} title={PRIORITY_DAY_NOTE} />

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
  sort: {
    direction: (field: F) => 'ascending' | 'descending' | null
    toggle: (field: F) => void
  }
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
      direction={sort.direction(field)}
      onSort={() => sort.toggle(field)}
      className={`${wide ? 'hidden lg:table-cell' : ''} ${LOOK.thSort} text-${align}`}
    />
  )
}

export const PendingChange = () => (
  <span className={PRIORITY_DAY_PENDING_CLASS}>{PRIORITY_DAY_PENDING}</span>
)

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

/** A note's lead term. */
export const Term = ({ children }: { children: ReactNode }) => (
  <b className="text-foreground font-semibold">{children}</b>
)

/** A figure inside a note or a list of sessions. */
export const Figure = ({ children }: { children: ReactNode }) => (
  <span className="text-foreground font-semibold tabular-nums">{children}</span>
)
