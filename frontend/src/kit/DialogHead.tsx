import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/**
 * The colour that fades across the head, and the icon's solid square with its glow. Dark mode fades from a dark shade of
 * the same colour.
 */
const TONE = {
  /** Something must be done. */
  stop: {
    head: 'from-red-500/15 to-red-400/5 dark:from-red-900/70 dark:to-red-950/30',
    icon: 'bg-red-500 shadow-red-500/30 dark:bg-red-500 dark:shadow-red-500/40',
  },
  /** Something to look at, or it warns before a change. */
  warn: {
    head: 'from-amber-500/15 to-amber-400/5 dark:from-[color-mix(in_oklab,var(--color-amber-600)_50%,black)] dark:to-[color-mix(in_oklab,var(--color-amber-600)_12%,var(--color-card))]',
    icon: 'bg-amber-500 shadow-amber-500/30 dark:bg-amber-500 dark:shadow-amber-500/40',
  },
  /** All is well. */
  ok: {
    head: 'from-forest-500/10 to-forest-400/5 dark:from-forest-600/60 dark:to-forest-700/20',
    icon: 'bg-forest-500 shadow-forest-500/30 dark:bg-forest-400 dark:shadow-forest-400/40',
  },
  /** It only tells, asks or lets you pick. */
  note: {
    head: 'from-sky-500/15 to-sky-400/5 dark:from-sky-900/70 dark:to-sky-950/30',
    icon: 'bg-sky-500 shadow-sky-500/30 dark:bg-sky-500 dark:shadow-sky-500/40',
  },
} as const

interface DialogHeadProps {
  /** The dialog's `ariaLabelledBy`. */
  readonly titleId: string
  readonly title: string
  readonly icon?: LucideIcon
  readonly tone?: keyof typeof TONE
  /** A second button, left of the dialog's close button. */
  readonly action?: ReactNode
  readonly children?: ReactNode
}

/**
 * A `Modal`'s `header`: a serif title with a sentence under it, on its tone's colour from edge to edge, and an icon. The
 * tone says how a check or a run came out, or whether the dialog warns or only asks. Grey is too weak on that colour, so
 * its words are all in full ink.
 */
export function DialogHead({
  titleId,
  title,
  icon: Icon,
  tone = 'note',
  action,
  children,
}: DialogHeadProps) {
  return (
    <div
      data-testid="dialog-head"
      className={`bg-card flex flex-none items-center gap-3 bg-gradient-to-r py-4 pr-14 pl-5 ${TONE[tone].head}`}
    >
      {Icon && (
        <span
          data-testid="dialog-head-icon"
          className={`grid h-10 w-10 flex-none place-items-center rounded-xl text-white shadow-lg dark:text-white ${TONE[tone].icon}`}
        >
          <Icon className="h-5 w-5" />
        </span>
      )}
      <div className="min-w-0">
        <h2
          id={titleId}
          className="font-display text-foreground text-lg leading-[22px] font-bold [overflow-wrap:anywhere]"
        >
          {title}
        </h2>
        {children !== undefined && <div className="text-foreground text-sm">{children}</div>}
      </div>
      {action !== undefined && <div className="mt-[5px] ml-auto flex self-start">{action}</div>}
    </div>
  )
}
