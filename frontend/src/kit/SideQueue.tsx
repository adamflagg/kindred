import { Check, ChevronRight, GripVertical, PanelRightOpen, type LucideIcon } from 'lucide-react'
import {
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react'

import { prefersReducedMotion } from '../utils/prefersReducedMotion'
import { KIT_CARD_HEADING, KIT_SMALL } from './tokens'

/**
 * A list of what is left to do beside the page it belongs to (design-language: Side queue): the bounded panel with its
 * count, its items, and the narrow rail it folds into. The page decides what is on the list, when it is open, and
 * how wide each form is; these only draw it.
 */

const BOX =
  'bg-card border-border shadow-lodge-sm [scrollbar-width:thin] overflow-y-auto rounded-xl border'
const COUNT =
  'inline-grid h-5 min-w-[26px] flex-none place-items-center rounded-full px-2 text-xs leading-none font-bold tabular-nums'
const COUNT_WAITS = 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200'
const COUNT_NONE =
  'text-forest-800 dark:text-forest-200 dark:bg-forest-900/50 bg-[color-mix(in_oklab,var(--color-forest-100)_80%,var(--color-card))]'
const LEAD = 'flex-none text-amber-600 dark:text-amber-400'
const TICK =
  'bg-forest-500 inline-grid flex-none place-items-center rounded-full text-white dark:bg-forest-600 dark:text-white'

/** How many are left. It pops when the number changes. */
function QueueCount({ count, end = false }: { readonly count: number; readonly end?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const was = useRef(count)
  useLayoutEffect(() => {
    if (was.current === count) return
    was.current = count
    const el = ref.current
    if (typeof el?.animate !== 'function' || prefersReducedMotion()) return
    el.animate([{ transform: 'scale(1.3)' }, { transform: 'scale(1)' }], {
      duration: 350,
      easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
    })
  }, [count])
  return (
    <span
      ref={ref}
      data-testid="queue-count"
      className={[COUNT, count > 0 ? COUNT_WAITS : COUNT_NONE, end && 'ml-auto']
        .filter(Boolean)
        .join(' ')}
    >
      {count}
    </span>
  )
}

export function QueuePanel({
  icon: Icon,
  title,
  count,
  maxHeight,
  onFold,
  ref,
  children,
}: {
  readonly icon: LucideIcon
  readonly title: string
  readonly count: number
  /** As tall as the page's own box beside it (`useFitToViewport`). */
  readonly maxHeight: number
  readonly onFold: () => void
  readonly ref?: Ref<HTMLElement>
  readonly children: ReactNode
}) {
  return (
    <section ref={ref} className={`${BOX} px-2.5 pt-3 pb-3.5`} style={{ maxHeight }}>
      <div className="flex items-center gap-2">
        <Icon className={`${LEAD} h-4 w-4`} />
        <h3 className={KIT_CARD_HEADING}>{title}</h3>
        <QueueCount count={count} end />
        <button
          type="button"
          aria-label="Fold the list"
          title="Fold the list"
          className="text-muted-foreground hover:bg-muted hover:text-foreground grid h-7 w-7 flex-none cursor-pointer place-items-center rounded-lg"
          onClick={onFold}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      {children}
    </section>
  )
}

/** A second, quiet list under the first. */
export function QueueSection({
  icon: Icon,
  title,
  note,
  children,
}: {
  readonly icon: LucideIcon
  readonly title: string
  readonly note: string
  readonly children: ReactNode
}) {
  return (
    <div className="mt-3.5">
      <h4 className="text-bark-600 dark:text-bark-300 flex items-center gap-1.5 !font-sans !text-[12.5px] !leading-[18px] !font-bold !tracking-[inherit]">
        <Icon className="h-3.5 w-3.5 flex-none" />
        {title}
      </h4>
      <p className={`${KIT_SMALL} mt-0.5 mb-[7px]`}>{note}</p>
      {children}
    </div>
  )
}

/** In place of the list when nothing is left. */
export function QueueDone({ children }: { readonly children: ReactNode }) {
  return (
    <div className="bg-forest-50 border-forest-200 text-forest-700 dark:bg-forest-900/30 dark:border-forest-700 dark:text-forest-200 mt-2.5 flex items-center gap-2.5 rounded-xl border p-[11px] text-[13px] leading-snug font-semibold">
      <span className={`${TICK} h-[26px] w-[26px]`}>
        <Check className="h-[15px] w-[15px]" />
      </span>
      {children}
    </div>
  )
}

export type QueueTone = 'attention' | 'watch' | 'quiet'

const ITEM =
  'bg-card shadow-lodge-sm flex gap-1 rounded-[10px] border py-[7px] pr-2 pb-2 pl-[3px] select-none'
const AMBER_EDGE =
  'border-[color-mix(in_oklab,var(--color-amber-300)_80%,var(--color-border))] dark:border-amber-800'
const ITEM_TONE: Readonly<Record<QueueTone, string>> = {
  attention: AMBER_EDGE,
  watch: `${AMBER_EDGE} border-dashed`,
  quiet: 'border-bark-200 dark:border-border',
}
const ITEM_GRAB =
  'cursor-grab transition-[border-color,box-shadow] duration-150 hover:border-amber-500 hover:ring-[3px] hover:ring-amber-500/20 dark:hover:border-amber-600 dark:hover:ring-amber-500/25'

/** One thing to do: why it is here, its name (a button to it on the page), what it might be, and its buttons. */
export function QueueItem({
  name,
  meta,
  kick,
  kickIcon: KickIcon,
  tone = 'attention',
  actions,
  hint,
  drag,
  lifted = false,
  onName,
  ref,
  data,
  children,
}: {
  readonly name: string
  readonly meta: string
  /** A small amber line over the name. */
  readonly kick?: string
  /** Before that line. */
  readonly kickIcon?: LucideIcon
  readonly tone?: QueueTone
  readonly actions?: ReactNode
  /** Why it cannot be dragged. */
  readonly hint?: string
  /** What the drag library listens with; with it the item has a grip. */
  readonly drag?: HTMLAttributes<HTMLElement> | undefined
  /** It is being dragged. */
  readonly lifted?: boolean
  readonly onName: () => void
  readonly ref?: Ref<HTMLLIElement>
  readonly data?: Readonly<Record<`data-${string}`, string>>
  readonly children: ReactNode
}) {
  return (
    <li
      ref={ref}
      className={[ITEM, ITEM_TONE[tone], drag && ITEM_GRAB, lifted && 'opacity-45']
        .filter(Boolean)
        .join(' ')}
      {...drag}
      {...data}
    >
      <span className="w-[15px] flex-none pt-0.5 text-amber-600/75 dark:text-amber-400/75">
        {drag && <GripVertical data-testid="queue-grip" className="h-[15px] w-[15px]" />}
      </span>
      <div className="min-w-0 flex-1">
        {kick && (
          <div className="flex items-center gap-1 text-[11px] leading-4 font-bold text-amber-700 dark:text-amber-300">
            {KickIcon && <KickIcon className="h-3 w-3 flex-none" />}
            {kick}
          </div>
        )}
        <button
          type="button"
          className="text-foreground decoration-bark-300 dark:decoration-bark-600 cursor-pointer text-left text-[13.5px] leading-[1.2] font-bold [overflow-wrap:anywhere] underline-offset-[3px] hover:underline"
          onClick={onName}
        >
          {name}
        </button>
        <div className={`${KIT_SMALL} mt-px`}>{meta}</div>
        <div className="text-foreground mt-1 text-xs leading-[1.35]">{children}</div>
        {actions !== undefined && (
          <div
            className="mt-1.5 flex flex-wrap items-center gap-1"
            // A press on a button is that button's, not the start of a drag.
            onPointerDown={(e: PointerEvent) => e.stopPropagation()}
          >
            {actions}
          </div>
        )}
        {hint && (
          <div className="text-bark-500 dark:text-bark-300 mt-1 text-[11px] leading-[15px]">
            {hint}
          </div>
        )}
      </div>
    </li>
  )
}

/** The panel folded: its count, a chip for each item, and how many wait from earlier. A click anywhere opens it. */
export function QueueRail({
  icon: Icon,
  count,
  label,
  sub,
  title,
  maxHeight,
  earlier = 0,
  earlierIcon: EarlierIcon,
  earlierTitle,
  onOpen,
  children,
}: {
  readonly icon: LucideIcon
  readonly count: number
  readonly label: string
  readonly sub: string
  readonly title: string
  readonly maxHeight: number
  /** How many wait from before, with their own icon and hover words. */
  readonly earlier?: number
  readonly earlierIcon?: LucideIcon
  readonly earlierTitle?: string
  readonly onOpen: () => void
  readonly children?: ReactNode
}) {
  return (
    <div
      className={`${BOX} hover:border-forest-300 dark:hover:border-forest-600 flex w-14 cursor-pointer flex-col items-center gap-2 pt-3 pb-2 transition-colors`}
      style={{ maxHeight }}
      title={title}
      onClick={onOpen}
    >
      <Icon className={`${LEAD} h-[18px] w-[18px]`} />
      {count > 0 ? (
        <QueueCount count={count} />
      ) : (
        <span data-testid="queue-tick" className={`${TICK} h-[26px] w-[26px]`}>
          <Check className="h-[15px] w-[15px]" />
        </span>
      )}
      <div className="text-center text-[10.5px] leading-[1.15]">
        <div
          className={
            count > 0
              ? 'font-bold text-amber-700 dark:text-amber-300'
              : 'text-forest-600 dark:text-forest-300 font-bold'
          }
        >
          {label}
        </div>
        <div className="text-muted-foreground font-semibold">{sub}</div>
      </div>
      {children}
      {earlier > 0 && (
        <>
          <span className="bg-border my-[3px] h-px w-[26px] flex-none" />
          <div
            title={earlierTitle}
            className="text-bark-500 dark:text-bark-300 flex flex-col items-center gap-[3px] text-[10.5px] leading-[1.15] font-semibold"
          >
            {EarlierIcon && <EarlierIcon className="h-3.5 w-3.5" />}
            <span className="border-bark-300 bg-bark-100 dark:border-forest-300/40 dark:bg-muted inline-grid h-[18px] min-w-[22px] place-items-center rounded-full border border-dashed px-1 text-[11px] font-bold tabular-nums">
              {earlier}
            </span>
            <span>earlier</span>
          </div>
        </>
      )}
      {/* Its click is the rail's own. */}
      <button
        type="button"
        aria-label="Open the list"
        className="text-muted-foreground hover:text-foreground mt-0.5 grid h-6 w-[34px] flex-none cursor-pointer place-items-center rounded-lg"
      >
        <PanelRightOpen className="h-4 w-4" />
      </button>
    </div>
  )
}

const CHIP =
  'relative grid h-[30px] w-9 flex-none place-items-center rounded-[10px] border text-[11.5px] leading-none font-bold tracking-[.02em] select-none'
const CHIP_AMBER =
  'border-amber-400 bg-[color-mix(in_oklab,var(--color-amber-100)_60%,var(--color-card))] text-amber-700 hover:ring-[3px] hover:ring-amber-500/20 dark:hover:ring-amber-500/25 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-200'

/** One item on the rail, in two letters. */
export function QueueChip({
  short,
  title,
  tone = 'attention',
  drag,
  lifted = false,
  onOpen,
  ref,
  data,
}: {
  readonly short: string
  readonly title: string
  readonly tone?: Exclude<QueueTone, 'quiet'>
  readonly drag?: HTMLAttributes<HTMLElement> | undefined
  readonly lifted?: boolean
  readonly onOpen: () => void
  readonly ref?: Ref<HTMLButtonElement>
  readonly data?: Readonly<Record<`data-${string}`, string>>
}) {
  return (
    <button
      ref={ref}
      type="button"
      title={title}
      className={[
        CHIP,
        CHIP_AMBER,
        tone === 'watch' && 'border-dashed',
        drag ? 'cursor-grab' : 'cursor-pointer',
        lifted && 'opacity-45',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
      {...drag}
      {...data}
    >
      {short}
    </button>
  )
}
