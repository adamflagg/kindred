import { ChevronRight } from 'lucide-react'
import { useState, type ReactNode } from 'react'

/**
 * Two sides compared, line by line (design-language: Sides list). The list says it: rows in groups, each group's
 * coloured heading carries its count, and the two sides are named once over their columns, so no tile and no pill
 * repeats what the list shows. The caller owns the verdict, its words and its order. Without `sides` it is the same
 * groups over plain lines.
 */

export type SidesTone = 'amber' | 'ok' | 'red' | 'stone'

const TONE: Record<SidesTone, string> = {
  amber: 'bg-amber-100/70 text-amber-800 dark:bg-amber-900/25 dark:text-amber-300',
  ok: 'bg-emerald-100/70 text-emerald-800 dark:bg-emerald-900/25 dark:text-emerald-300',
  red: 'bg-red-100/60 text-red-800 dark:bg-red-900/25 dark:text-red-300',
  stone: 'bg-muted/60 text-muted-foreground',
}

/** One template for the head and every row: the subject takes what is left, the sides are 200px (thirds when narrow). */
const COLUMNS = 'grid grid-cols-3 gap-x-3 sm:grid-cols-[minmax(0,1fr)_200px_200px]'

export function SidesList({
  heading,
  sides,
  children,
}: {
  /** What the lines are, over the first column. */
  readonly heading?: ReactNode
  readonly sides?: readonly [ReactNode, ReactNode]
  readonly children: ReactNode
}) {
  return (
    <div className="flex flex-col text-sm">
      {sides !== undefined && (
        <div className={`${COLUMNS} bg-card sticky top-0 z-10 items-baseline pb-1 pl-2.5`}>
          <span className="text-foreground font-semibold">{heading}</span>
          {sides.map((side, i) => (
            <span key={i} className="text-muted-foreground text-[13px]">
              {side}
            </span>
          ))}
        </div>
      )}
      {children}
    </div>
  )
}

export function SidesGroup({
  tone,
  count,
  title,
  aside,
  startsClosed = false,
  testId,
  children,
}: {
  readonly tone: SidesTone
  readonly count: number
  readonly title: ReactNode
  /** Muted, at the heading's right end. */
  readonly aside?: ReactNode
  /** The whole heading opens and closes the group. */
  readonly startsClosed?: boolean
  readonly testId?: string | undefined
  readonly children?: ReactNode
}) {
  const [open, setOpen] = useState(!startsClosed)
  const words = (
    <>
      <span className="text-[17px] tabular-nums">{count.toLocaleString('en-US')}</span>
      {startsClosed && (
        <ChevronRight
          className={`h-4 w-4 flex-none self-center transition-transform ${open ? 'rotate-90' : ''}`}
        />
      )}
      <span className="flex-none">{title}</span>
      {aside !== undefined && (
        <span className="ml-auto min-w-0 truncate pl-3 text-[13px] font-normal">{aside}</span>
      )}
    </>
  )
  const line = 'flex min-h-8 w-full items-baseline gap-2 px-2.5 py-1 text-left'
  return (
    <section data-testid={testId} className="mt-1.5">
      <h4 className={`rounded-md font-sans text-sm font-semibold ${TONE[tone]}`}>
        {startsClosed ? (
          <button
            type="button"
            aria-expanded={open}
            className={`${line} cursor-pointer`}
            onClick={() => {
              setOpen(!open)
            }}
          >
            {words}
          </button>
        ) : (
          <span className={line}>{words}</span>
        )}
      </h4>
      {open && children}
    </section>
  )
}

/** One line: who or where, then what each side has. Long words wrap; nothing is cut. */
export function SidesRow({
  lead,
  sides,
  testId,
}: {
  readonly lead: ReactNode
  readonly sides?: readonly [ReactNode, ReactNode]
  readonly testId?: string | undefined
}) {
  return (
    <div data-testid={testId} className={`${sides ? COLUMNS : ''} py-[7px] pl-2.5`}>
      <span className="min-w-0 font-medium break-words">{lead}</span>
      {sides?.map((side, i) => (
        <span key={i} className="min-w-0 break-words">
          {side}
        </span>
      ))}
    </div>
  )
}
