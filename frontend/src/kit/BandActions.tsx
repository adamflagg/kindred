import type { LucideIcon } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import { Link } from 'react-router'

import { Chip } from './Chip'

/**
 * What stands on the green band of a board (`SessionHead`): buttons, words to press, and which scenario is open (owner,
 * 2026-12-28, question 287). The band is as dark in both themes, so these keep their light colours in dark mode.
 */

export type BandButtonTone = 'sky' | 'white' | 'red' | 'outline'

const TONE: Record<BandButtonTone, string> = {
  /** It only reports. */
  sky: 'border-transparent bg-sky-200 text-sky-950 hover:bg-sky-100 dark:bg-sky-200 dark:text-sky-950 dark:hover:bg-sky-100',
  /** It does the work. */
  white:
    'text-forest-800 dark:text-forest-800 hover:bg-forest-50 dark:hover:bg-forest-50 border-transparent bg-white dark:bg-white',
  /** It throws work away. */
  red: 'border-transparent bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:text-white dark:hover:bg-red-700',
  /** There is nothing for it to do; it still opens. */
  outline:
    'border-white/45 bg-white/12 text-white hover:bg-white/20 dark:border-white/45 dark:bg-white/12 dark:text-white dark:hover:bg-white/20',
}

export function BandButton({
  tone,
  icon,
  count,
  children,
  ...rest
}: {
  readonly tone: BandButtonTone
  readonly icon?: ReactNode
  /** How many it is about. Left out until it is known. */
  readonly count?: number | undefined
  readonly children: ReactNode
} & Omit<ComponentPropsWithRef<'button'>, 'className' | 'type' | 'children'>) {
  return (
    <button
      type="button"
      className={`inline-flex h-[30px] flex-none items-center gap-1.5 rounded-[9px] border px-[11px] text-[13px] leading-[18px] font-semibold whitespace-nowrap transition-colors ${TONE[tone]}`}
      {...rest}
    >
      {icon}
      {children}
      {count !== undefined && (
        <Chip shape="count" tone="on-button">
          {count}
        </Chip>
      )}
    </button>
  )
}

/** The thin line before a button that stands apart (Clear). */
export function BandRule() {
  return (
    <span
      data-band-rule=""
      className="mx-0.5 h-[22px] w-px flex-none bg-white/28 xl:mx-1.5 dark:bg-white/28"
    />
  )
}

const WORD =
  'flex-none text-[13px] leading-5 font-medium whitespace-nowrap text-white/80 hover:text-white hover:underline dark:text-white/80 dark:hover:text-white'

/** A word you press, beside the scenario (Manage). */
export function BandWord(
  props: Omit<ComponentPropsWithRef<'button'>, 'className' | 'type'>
): ReactNode {
  return <button type="button" className={WORD} {...props} />
}

/** A word that goes to another page (Compare). */
export function BandWordLink(
  props: Omit<ComponentPropsWithRef<typeof Link>, 'className'>
): ReactNode {
  return <Link className={WORD} {...props} />
}

/** What you look at: a draft by its word and its name, CampMinder in gold. Inside the scenario menu's button, or alone. */
export function BandPlace({
  live = false,
  icon: Icon,
  word,
  label,
  name,
}: {
  readonly live?: boolean
  readonly icon: LucideIcon
  /** Before the name: "Draft". */
  readonly word?: string
  /** The mark's tooltip and name, in full. */
  readonly label: string
  readonly name: string
}) {
  return (
    <span
      className={`flex min-w-0 items-center gap-[7px] text-[13px] leading-[18px] font-semibold ${live ? 'text-amber-300 dark:text-amber-300' : 'text-white dark:text-white'}`}
    >
      <span
        title={label}
        aria-label={label}
        className={`inline-flex flex-none items-center gap-[5px] font-bold ${live ? '' : 'text-green-300 dark:text-green-300'}`}
      >
        <Icon className="h-3.5 w-3.5" />
        {word}
      </span>
      <span className="truncate">{name}</span>
    </span>
  )
}
