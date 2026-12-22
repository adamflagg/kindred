import { Search } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode, Ref } from 'react'

/**
 * A list to pick one match from (design-language: Match list): a search field, sections, and rows that each say how
 * well they fit and why. The dialog owns the keys, the order and the scores.
 */

/** The dialog's search field: full width, 36px. */
export function MatchSearch(props: Omit<ComponentPropsWithRef<'input'>, 'className' | 'type'>) {
  return (
    <div className="relative">
      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
      <input
        {...props}
        type="text"
        className="border-border bg-card text-foreground focus:border-forest-400 focus:ring-forest-400/20 dark:focus:ring-forest-400/25 dark:focus:border-forest-500 h-9 w-full rounded-xl border pr-3 pl-9 text-sm focus:ring-[3px] focus:outline-none"
      />
    </div>
  )
}

export function MatchHead({ children }: { readonly children: ReactNode }) {
  return (
    <div className="text-muted-foreground px-2.5 pt-2.5 pb-1 text-xs leading-4 font-bold">
      {children}
    </div>
  )
}

const TAG = 'flex-none rounded-full px-[7px] text-[10.5px] leading-4 font-bold'
const ROW =
  'grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_64px] items-center gap-x-3 gap-y-px rounded-xl border px-2.5 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50'
const ROW_REST =
  'border-transparent hover:border-forest-200 hover:bg-forest-50 dark:hover:border-forest-800 dark:hover:bg-forest-900/30'
const ROW_ACTIVE = 'border-forest-200 bg-forest-50 dark:border-forest-700 dark:bg-forest-900/40'

export function MatchRow({
  title,
  detail,
  score,
  best,
  current,
  active = false,
  disabled = false,
  onPick,
  ref,
}: {
  readonly title: string
  /** Why it fits, in words. */
  readonly detail: string
  /** 0 to 1, drawn as a meter. */
  readonly score: number
  /** The tag on the best one. */
  readonly best?: string | undefined
  /** The tag on the one that is picked now. */
  readonly current?: string | undefined
  /** The arrow keys are on it. */
  readonly active?: boolean
  readonly disabled?: boolean
  readonly onPick: () => void
  readonly ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      className={`${ROW} ${active ? ROW_ACTIVE : ROW_REST}`}
      onClick={onPick}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="text-foreground truncate text-sm font-bold" title={title}>
          {title}
        </span>
        {best && (
          <span className={`${TAG} bg-forest-600 dark:bg-forest-500 text-white dark:text-white`}>
            {best}
          </span>
        )}
        {current && (
          <span className={`${TAG} bg-bark-100 text-bark-600 dark:bg-bark-800 dark:text-bark-300`}>
            {current}
          </span>
        )}
      </span>
      <span className="bg-muted row-span-2 h-1.5 overflow-hidden rounded-full">
        <span
          data-testid="match-score"
          className="from-forest-300 to-forest-500 dark:from-forest-600 dark:to-forest-400 block h-full rounded-full bg-gradient-to-r"
          style={{ width: `${Math.round(Math.min(1, Math.max(0, score)) * 100)}%` }}
        />
      </span>
      <span className="text-muted-foreground text-xs leading-4">{detail}</span>
    </button>
  )
}
