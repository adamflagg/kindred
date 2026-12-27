import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { KIT_HERO_TITLE, KIT_SMALL } from './tokens'

const TINT = {
  /** It asks before something that matters. */
  warn: 'border-amber-300 bg-amber-100 text-amber-700 dark:border-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  /** It only asks. */
  note: 'border-sky-300 bg-sky-100 text-sky-700 dark:border-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  /** How a check came out: something must be done. */
  stop: 'border-red-300 bg-red-100 text-red-700 dark:border-red-800 dark:bg-red-900/40 dark:text-red-300',
  /** How a check came out: all is well. */
  ok: 'border-forest-300 bg-forest-100 text-forest-700 dark:border-forest-700 dark:bg-forest-900/40 dark:text-forest-300',
} as const

/** A `Modal`'s `header`: a sans title with a sentence under it and, when it helps, a tinted icon. */
export function DialogHead({
  titleId,
  title,
  icon: Icon,
  tone = 'note',
  children,
}: {
  /** The dialog's `ariaLabelledBy`. */
  readonly titleId: string
  readonly title: string
  readonly icon?: LucideIcon
  readonly tone?: keyof typeof TINT
  readonly children?: ReactNode
}) {
  return (
    <div className="flex items-start gap-3 px-5 pt-[18px] pr-14">
      {Icon && (
        <span
          data-testid="dialog-head-icon"
          className={`grid h-9 w-9 flex-none place-items-center rounded-xl border ${TINT[tone]}`}
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
      )}
      <div className="min-w-0">
        <h2 id={titleId} className={`${KIT_HERO_TITLE} [overflow-wrap:anywhere]`}>
          {title}
        </h2>
        {children !== undefined && (
          <div className={`${KIT_SMALL} mt-[3px] leading-[1.45]`}>{children}</div>
        )}
      </div>
    </div>
  )
}
