import type { ReactNode } from 'react'
import { KIT_BAND, KIT_BAND_BORDER } from './kitStyles'
import { KIT_SMALL } from './tokens'

/**
 * The few figures of a result, in a dialog: one tight row on the green band, edge to edge under the title, with no box
 * round any of them (owner, 2026-12-26). At most four, in short words: a figure and its words never split, and the
 * row never becomes two.
 */
export function FigureStrip({
  testId,
  children,
}: {
  readonly testId?: string
  /** `StripFigure`s. */
  readonly children: ReactNode
}) {
  return (
    <div
      data-testid={testId}
      className={`${KIT_BAND} ${KIT_BAND_BORDER} flex justify-between gap-x-3 border-y px-5 py-2`}
    >
      {children}
    </div>
  )
}

export function StripFigure({
  value,
  note,
  label,
}: {
  readonly value: ReactNode
  /** Small, beside the figure: its share. */
  readonly note?: ReactNode
  readonly label: string
}) {
  return (
    <div>
      <p className="whitespace-nowrap">
        <b className="text-foreground text-base leading-5 tabular-nums">{value}</b>
        {note != null && <span className={KIT_SMALL}> {note}</span>}
      </p>
      <p className={`${KIT_SMALL} whitespace-nowrap`}>{label}</p>
    </div>
  )
}
