import { Fragment, useState, type CSSProperties, type ReactNode } from 'react'

import { deltaInk } from '../utils/deltaTokens'
import { formatCount, formatSignedCount } from '../utils/numberFormat'
import { Chip } from './Chip'
import { KIT_LINK_CELL, KIT_LINK_INLINE } from './tokens'

/**
 * What changed between two counts of the same places (owner, 2026-12-26, look review 4 question 5a-2, "Drawn from the
 * middle"): losses run left from a middle line, gains run right, every bar on one scale, the total over each side. Each
 * place carries both counts; one that only one of the two has is marked New or Gone. Places that did not change are
 * one line of names underneath. It draws the rows in the order given: the page sorts them and holds the switches.
 *
 * Real lists run to a thousand places, most with one camper, so each side opens at its first 14 and the line at its
 * first 20. The totals always count the whole list. A page that switches lists gives each its own `key`, so the next one opens
 * short again.
 */

export interface ChangeRow {
  /** Unique in the list; it is the row's key. */
  readonly name: string
  readonly then: number
  readonly now: number
}

const SIDE_SHOWN = 14
const SAME_SHOWN = 20

type Side = 'Fewer' | 'More'

const change = (row: ChangeRow) => row.now - row.then
const total = (rows: readonly ChangeRow[]) => rows.reduce((sum, row) => sum + change(row), 0)
const sign = (side: Side) => (side === 'Fewer' ? -1 : 1)

const BAR: Readonly<Record<Side, string>> = {
  Fewer: 'rounded-l-md bg-red-600/65 dark:bg-red-400/65',
  More: 'rounded-r-md bg-forest-600/75 dark:bg-forest-400/70',
}

const ROW = 'flex min-h-7 w-full items-center gap-3 py-1 text-left text-sm leading-5'

interface Noun {
  readonly one: string
  readonly many: string
}
type Pick = ((row: ChangeRow) => void) | undefined

function Row({
  row,
  side,
  top,
  onPick,
  selected,
}: {
  readonly row: ChangeRow
  readonly side: Side
  readonly top: number
  readonly onPick: Pick
  readonly selected: boolean
}) {
  const lost = side === 'Fewer'
  const name = <span className={`min-w-0 break-words ${lost ? '' : 'text-right'}`}>{row.name}</span>
  const only =
    row.then === 0 ? (
      <Chip shape="pill" tone="ok">
        New
      </Chip>
    ) : row.now === 0 ? (
      <Chip shape="pill" tone="red">
        Gone
      </Chip>
    ) : null
  const counts = (
    <span
      className={`text-muted-foreground flex-none text-xs tabular-nums ${lost ? 'ml-auto' : 'mr-auto'}`}
    >
      {formatCount(row.then)} to {formatCount(row.now)}
    </span>
  )
  const figure = (
    <span className={`flex-none font-bold tabular-nums ${deltaInk(sign(side), 'up-good')}`}>
      {formatSignedCount(change(row))}
    </span>
  )
  // The widest bar leaves room for its own figure
  const bar = (
    <span
      data-change-bar
      className={`h-[17px] w-[calc((100%-52px)*var(--share))] min-w-[3px] flex-none ${BAR[side]}`}
      style={{ '--share': String(Math.abs(change(row)) / top) } as CSSProperties}
    />
  )
  const half = 'flex w-1/2 min-w-0 flex-none items-center gap-2'
  const inner = lost ? (
    <>
      <span className={half}>
        {name}
        {only}
        {counts}
      </span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
        {figure}
        {bar}
      </span>
    </>
  ) : (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        {bar}
        {figure}
      </span>
      <span className={half}>
        {counts}
        {only}
        {name}
      </span>
    </>
  )
  const face = `${ROW} ${lost ? 'pl-2' : 'pr-2'}`
  if (!onPick) return <div className={face}>{inner}</div>
  return (
    <button
      type="button"
      className={`${face} hover:bg-muted cursor-pointer focus-visible:-outline-offset-2 ${
        selected ? 'ring-primary rounded-md ring-2 ring-inset' : ''
      }`}
      onClick={() => onPick(row)}
    >
      {inner}
    </button>
  )
}

/** The places that did not change: a line of names, so a thousand of them take a paragraph and not a page. */
function SameLine({
  rows,
  words,
  onPick,
  selected,
}: {
  readonly rows: readonly ChangeRow[]
  readonly words: string
  readonly onPick: Pick
  readonly selected: string | null
}) {
  const [all, setAll] = useState(false)
  const more = rows.length - SAME_SHOWN
  return (
    <p className="text-muted-foreground border-border border-t pt-2 text-sm leading-6">
      <b className="text-foreground">{words}</b>{' '}
      {(all ? rows : rows.slice(0, SAME_SHOWN)).map((row, i) => (
        <Fragment key={row.name}>
          {i > 0 && ', '}
          {onPick ? (
            <button
              type="button"
              className={`hover:text-foreground cursor-pointer text-left underline decoration-dotted underline-offset-4 ${
                selected === row.name ? 'ring-primary rounded-sm ring-2' : ''
              }`}
              onClick={() => onPick(row)}
            >
              {row.name}
            </button>
          ) : (
            <span>{row.name}</span>
          )}
          {/* Never parted from its name at the end of a line */}
          {`\u00a0${formatCount(row.now)}`}
        </Fragment>
      ))}
      {more > 0 && (
        <>
          {all ? ' ' : ', '}
          {/* "and N more" is true on paper too; the way back is a control only */}
          <button
            type="button"
            data-app-chrome={all || undefined}
            className={KIT_LINK_INLINE}
            onClick={() => setAll(!all)}
          >
            {all ? `Show the first ${String(SAME_SHOWN)}` : `and ${formatCount(more)} more`}
          </button>
        </>
      )}
    </p>
  )
}

export function ChangeBars({
  rows,
  noun,
  empty,
  onPick,
  selected = null,
}: {
  readonly rows: readonly ChangeRow[]
  /** What one row is, in the middle of a sentence ("city", "cities"). */
  readonly noun: Noun
  /** Said in place of everything when there are no rows. */
  readonly empty: ReactNode
  /** Opens a place; without it nothing is pressable. */
  readonly onPick?: Pick
  /** The place ringed as the one picked here or elsewhere on the page. */
  readonly selected?: string | null
}) {
  const [all, setAll] = useState(false)
  if (rows.length === 0) return <p className="text-muted-foreground py-2 text-sm">{empty}</p>

  const sides = {
    Fewer: rows.filter((row) => row.now < row.then),
    More: rows.filter((row) => row.now > row.then),
  }
  const same = rows.filter((row) => row.now === row.then)
  const top = Math.max(...rows.map((row) => Math.abs(change(row))), 1)
  const longest = Math.max(sides.Fewer.length, sides.More.length)
  const both = sides.Fewer.length > 0 && sides.More.length > 0
  const count = (n: number) => `${formatCount(n)} ${n === 1 ? noun.one : noun.many}`
  // Both sides share one set of lines, so a name on two lines never puts them out of step
  const lines = {
    '--lines': String(all ? longest : Math.min(longest, SIDE_SHOWN)),
  } as CSSProperties

  const head = (side: Side) => (
    <div
      className={`flex flex-wrap items-baseline gap-x-2 px-2 pb-1.5 ${side === 'Fewer' ? 'justify-end' : ''}`}
    >
      {sides[side].length === 0 ? (
        <span className="text-muted-foreground text-sm leading-7">
          No {noun.one} has {side.toLowerCase()}
        </span>
      ) : (
        <>
          <span className={`text-xl font-bold tabular-nums ${deltaInk(sign(side), 'up-good')}`}>
            {formatSignedCount(total(sides[side]))}
          </span>
          <span className="text-foreground text-[15px] font-semibold">
            {side} from {count(sides[side].length)}
          </span>
        </>
      )}
    </div>
  )
  const half = (side: Side) => {
    const edge = side === 'Fewer' ? 'border-border border-r-2' : ''
    if (sides[side].length === 0) return <div className={`row-[span_var(--lines)] ${edge}`} />
    return (
      <ol aria-label={side} className={`row-[span_var(--lines)] grid grid-rows-subgrid ${edge}`}>
        {(all ? sides[side] : sides[side].slice(0, SIDE_SHOWN)).map((row) => (
          <li key={row.name} className="flex break-inside-avoid">
            <Row row={row} side={side} top={top} onPick={onPick} selected={selected === row.name} />
          </li>
        ))}
      </ol>
    )
  }

  return (
    <div className="space-y-3">
      {longest > 0 && (
        <div className="grid grid-cols-2" style={lines}>
          {head('Fewer')}
          {head('More')}
          {half('Fewer')}
          {half('More')}
        </div>
      )}
      {longest > SIDE_SHOWN && (
        <div className="text-center">
          {!all && (
            <p className="text-muted-foreground hidden text-sm print:block">
              The first {SIDE_SHOWN}
              {both && ' on each side'}
            </p>
          )}
          <button
            type="button"
            data-app-chrome
            className={KIT_LINK_CELL}
            onClick={() => setAll(!all)}
          >
            {all
              ? `Show the first ${String(SIDE_SHOWN)}${both ? ' on each side' : ''}`
              : both
                ? `Show all: ${formatCount(sides.Fewer.length)} with fewer, ${formatCount(sides.More.length)} with more`
                : `Show all ${formatCount(longest)}`}
          </button>
        </div>
      )}
      {same.length > 0 && (
        <SameLine
          rows={same}
          words={
            longest === 0
              ? `No change in any ${noun.one}:`
              : `No change in ${formatCount(same.length)}:`
          }
          onPick={onPick}
          selected={selected}
        />
      )}
    </div>
  )
}
