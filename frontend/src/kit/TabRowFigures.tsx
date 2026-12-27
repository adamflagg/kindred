import { ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { KIT_SMALL } from './tokens'

/**
 * The figures of a board, at the free end of its tab row (owner, 2026-12-26: "Up beside the tabs"), so the cabins
 * start a line higher. Put it in a `PAGE_TAB_BAR['row-figures']` bar, after the last tab.
 *
 * It asks for no room of its own: what is left of the row is its width, and the figures take a second line in it when
 * they need one. Two lines are as tall as a tab, so the row does not grow; words that would need a third still show, and
 * the row grows rather than cut them.
 */
export function TabRowFigures({ children }: { readonly children: ReactNode }) {
  return (
    <div className="text-muted-foreground flex flex-1 basis-0 flex-wrap items-center justify-end gap-x-3 pl-1 text-right text-sm leading-5">
      {children}
    </div>
  )
}

/** One figure with its words, the number in a `<b>`. `small` is a note about the data, not a figure staff plan by. */
export function TabRowFigure({
  small = false,
  children,
}: {
  readonly small?: boolean
  readonly children: ReactNode
}) {
  if (small) return <span className={KIT_SMALL}>{children}</span>
  return (
    <span className="[&_b]:text-foreground whitespace-nowrap tabular-nums [&_b]:font-semibold">
      {children}
    </span>
  )
}

/** Who is still to place, in amber: a button that opens the list of them. Nothing when nobody is left. */
export function TabRowTodo({
  count,
  one,
  many,
  onClick,
}: {
  readonly count: number
  /** The words after a count of 1 ("needs a bunk"), and after any other ("need a bunk"). */
  readonly one: string
  readonly many: string
  readonly onClick: () => void
}) {
  if (count <= 0) return null
  return (
    <button
      type="button"
      // The open list leaves a press on this button alone (`FloatingQueueBadge`): the click closes it.
      data-queue-opener
      title="Show them"
      onClick={onClick}
      className="inline-flex items-center gap-1 font-bold whitespace-nowrap text-amber-700 tabular-nums hover:underline dark:text-amber-300"
    >
      {count} {count === 1 ? one : many}
      <ArrowRight className="h-3.5 w-3.5" />
    </button>
  )
}
