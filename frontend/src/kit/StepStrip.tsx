import type { ComponentPropsWithRef, ReactNode } from 'react'

/**
 * Buttons that come in an order, joined in one arrow shape (owner, 2026-12-28, question 287: "2 without numbers"): each
 * step has its colour and its icon, and no number, so one can be left out without renumbering the rest. Summer's
 * Pre-Check, Optimize and Check Bunking on the green band. Buttons without an order are `BandButton`s.
 */
export function StepStrip({ children }: { readonly children: ReactNode }) {
  return (
    <div data-step-strip="" className="flex h-8 flex-none">
      {children}
    </div>
  )
}

export type StepTone = 'gold' | 'white' | 'sky'

/** On the green band, which is as dark in both themes, so the light colours stay in dark mode. */
const TONE: Record<StepTone, string> = {
  gold: 'bg-accent text-accent-foreground',
  white: 'dark:text-forest-800 text-forest-800 bg-white dark:bg-white',
  sky: 'bg-sky-200 text-sky-950 dark:bg-sky-200 dark:text-sky-950',
}

/** A notch on the left and a point on the right; the first step has no notch and the last no point. */
const ARROW = [
  '-ml-[7px] [clip-path:polygon(0_0,calc(100%_-_10px)_0,100%_50%,calc(100%_-_10px)_100%,0_100%,10px_50%)]',
  'first:ml-0 first:rounded-l-[9px] first:[clip-path:polygon(0_0,calc(100%_-_10px)_0,100%_50%,calc(100%_-_10px)_100%,0_100%)]',
  'last:rounded-r-[9px] last:[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,10px_50%)]',
  'first:[&>button:first-child]:pl-[11px]',
].join(' ')

/** One step: one button, or two when it carries a menu (`StepButton` parts `main` and `more`). */
export function Step({
  tone,
  busy = false,
  children,
}: {
  readonly tone: StepTone
  /** It is running: the whole step dims. */
  readonly busy?: boolean
  readonly children: ReactNode
}) {
  return (
    <div className={`flex h-8 ${TONE[tone]} ${ARROW} ${busy ? 'opacity-70' : ''}`}>{children}</div>
  )
}

/** Under 1280px the steps sit tighter, so the scenario's name keeps room beside them. */
const PART = {
  whole: 'gap-[7px] pr-3 pl-[18px] text-[13px] xl:pr-4 xl:pl-[22px]',
  main: 'gap-[7px] pr-[7px] pl-[18px] text-[13px] xl:pl-[22px]',
  /** The menu's half, behind a short line. */
  more: 'before:mr-[5px] before:h-[18px] before:w-px before:bg-current/35 gap-[3px] pr-4 text-xs xl:pr-5',
} as const

/** A button of a step, as tall as the strip. */
export function StepButton({
  part = 'whole',
  icon,
  children,
  ...rest
}: {
  readonly part?: keyof typeof PART
  readonly icon?: ReactNode
  readonly children: ReactNode
} & Omit<ComponentPropsWithRef<'button'>, 'className' | 'type' | 'children'>) {
  return (
    <button
      type="button"
      className={`flex h-8 items-center font-semibold whitespace-nowrap outline-current transition-colors focus-visible:outline-2 focus-visible:-outline-offset-4 enabled:hover:bg-current/8 disabled:cursor-not-allowed ${PART[part]}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  )
}
