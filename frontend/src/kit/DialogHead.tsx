import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { KIT_HERO_TITLE, KIT_SMALL } from './tokens'

const TINT = {
  /** It asks before something that matters. */
  warn: 'border-amber-300 bg-amber-100 text-amber-700 dark:border-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  /** It only asks. */
  note: 'border-sky-300 bg-sky-100 text-sky-700 dark:border-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
} as const

/**
 * The `fade` look, by how a check or a run came out: the colour that fades across the head, and the icon's solid square
 * with its glow. Dark mode fades from a dark shade of the same colour.
 */
const FADE = {
  /** Something must be done. */
  stop: {
    head: 'from-red-500/15 to-red-400/5 dark:from-red-900/70 dark:to-red-950/30',
    icon: 'bg-red-500 shadow-red-500/30 dark:bg-red-500 dark:shadow-red-500/40',
  },
  /** Something to look at. */
  warn: {
    head: 'from-amber-500/15 to-amber-400/5 dark:from-[color-mix(in_oklab,var(--color-amber-600)_50%,black)] dark:to-[color-mix(in_oklab,var(--color-amber-600)_12%,var(--color-card))]',
    icon: 'bg-amber-500 shadow-amber-500/30 dark:bg-amber-500 dark:shadow-amber-500/40',
  },
  /** All is well. */
  ok: {
    head: 'from-forest-500/10 to-forest-400/5 dark:from-forest-600/60 dark:to-forest-700/20',
    icon: 'bg-forest-500 shadow-forest-500/30 dark:bg-forest-400 dark:shadow-forest-400/40',
  },
  /** It only tells. */
  note: {
    head: 'from-sky-500/15 to-sky-400/5 dark:from-sky-900/70 dark:to-sky-950/30',
    icon: 'bg-sky-500 shadow-sky-500/30 dark:bg-sky-500 dark:shadow-sky-500/40',
  },
} as const

interface HeadProps {
  /** The dialog's `ariaLabelledBy`. */
  readonly titleId: string
  readonly title: string
  readonly icon?: LucideIcon
  readonly children?: ReactNode
}
interface PlainProps extends HeadProps {
  readonly look?: 'plain'
  readonly tone?: keyof typeof TINT
}
interface FadeProps extends HeadProps {
  readonly look: 'fade'
  readonly tone?: keyof typeof FADE
  /** A second button, left of the dialog's close button. */
  readonly action?: ReactNode
}

/**
 * A `Modal`'s `header`: a title with a sentence under it and, when it helps, an icon. `plain` is a sans title on the
 * card, for a dialog that asks something. `fade` says how a check or a run came out: a serif title on its tone's colour,
 * edge to edge. Grey is too weak on that colour, so its words are all in full ink.
 */
export function DialogHead(props: PlainProps | FadeProps) {
  if (props.look === 'fade') return <FadeHead {...props} />
  const { titleId, title, icon: Icon, tone = 'note', children } = props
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

function FadeHead({ titleId, title, icon: Icon, tone = 'note', action, children }: FadeProps) {
  return (
    <div
      data-testid="dialog-head"
      className={`bg-card flex flex-none items-center gap-3 bg-gradient-to-r py-4 pr-14 pl-5 ${FADE[tone].head}`}
    >
      {Icon && (
        <span
          data-testid="dialog-head-icon"
          className={`grid h-10 w-10 flex-none place-items-center rounded-xl text-white shadow-lg dark:text-white ${FADE[tone].icon}`}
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
