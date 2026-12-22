import { CalendarX, CornerUpLeft, Ellipsis, Folder } from 'lucide-react'
import type { HTMLAttributes, MouseEvent, ReactNode, Ref } from 'react'

import { dragFrom, NO_DRAG } from './dragFrom'

/**
 * The parts of a two-column compare whose cards are joined by lines (design-language: Paired cards): the card, the
 * frame round several parts of one thing, the slim row a line passes through, and the tag on a line. The page places
 * them and draws the lines; a card never says how it is joined.
 */

/**
 * `attention` asks for something and is filled amber; `watch` asks for a look and is only edged; `quiet` asks for
 * nothing. The glow is the house one: put the cards inside `useGlowGroup`.
 */
export type PairCardTone = 'plain' | 'attention' | 'watch' | 'quiet'

const CARD =
  'glow-card relative min-w-0 rounded-xl border px-[11px] py-[5px] [--glow-size:300px] hover:[--glow-fill:12]'

const FACE: Readonly<Record<PairCardTone, string>> = {
  plain: '',
  attention:
    '[--glow:var(--color-amber-600)] [--glow-face:color-mix(in_oklab,var(--color-amber-100)_55%,var(--color-card))] [--glow-edge:var(--color-amber-400)] dark:[--glow-face:color-mix(in_oklab,var(--color-amber-900)_32%,var(--color-card))] dark:[--glow-edge:var(--color-amber-600)]',
  watch:
    '[--glow:var(--color-amber-600)] [--glow-edge:var(--color-amber-400)] dark:[--glow-edge:var(--color-amber-600)]',
  quiet:
    '[--glow-face:color-mix(in_oklab,var(--color-parchment-200)_60%,var(--color-card))] [--glow-edge:var(--color-bark-200)] dark:[--glow-face:color-mix(in_oklab,var(--color-bark-900)_40%,var(--color-card))] dark:[--glow-edge:var(--color-bark-700)]',
}

/** One shadow utility per card, chosen here: two on one element would leave the winner to the stylesheet's order. */
const SHADOW: Readonly<Record<PairCardTone, string>> = {
  plain: 'shadow-lodge-sm',
  attention:
    'shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-amber-500)_20%,transparent),0_5px_18px_color-mix(in_oklab,var(--color-amber-500)_24%,transparent)] dark:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-amber-500)_16%,transparent)]',
  watch:
    'shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-amber-500)_14%,transparent),0_3px_12px_hsl(var(--shadow-color)/0.05)]',
  quiet: 'shadow-none',
}
const LIT_RING =
  'shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-forest-400)_22%,transparent),0_8px_22px_hsl(var(--shadow-color)/0.1)]'
const POINTED_RING =
  'shadow-[0_0_0_5px_color-mix(in_oklab,var(--color-amber-500)_34%,transparent),0_8px_28px_color-mix(in_oklab,var(--color-amber-500)_40%,transparent)] dark:shadow-[0_0_0_5px_color-mix(in_oklab,var(--color-amber-500)_34%,transparent)]'
const LIT_EDGE = '[--glow-edge:var(--color-forest-400)]'

/** While another card is dragged: `open` may take it, and `over` is the one a drop would land on. */
export type PairCardDrop = 'open' | 'over'
const DROP: Readonly<Record<PairCardDrop, string>> = {
  open: 'outline-[1.5px] outline-offset-2 outline-dashed outline-forest-400/60 dark:outline-forest-400/70',
  over: 'outline-[1.5px] outline-offset-2 outline-solid outline-forest-500 dark:outline-forest-400',
}
const OVER_FACE =
  '[--glow-face:var(--color-forest-50)] [--glow-edge:var(--color-forest-500)] dark:[--glow-face:color-mix(in_oklab,var(--color-forest-900)_60%,var(--color-card))]'

/** On the card's corner, over whatever is there: seen with the pointer on the card, and always on a quiet one. */
const MORE =
  'text-bark-500 hover:bg-muted hover:text-foreground dark:text-bark-300 absolute right-[5px] bottom-1 z-[1] grid h-[18px] w-[22px] cursor-pointer place-items-center rounded-md transition-opacity duration-150 focus-visible:opacity-100 disabled:cursor-default'

/** A card of either column: a title that wraps to two lines, one line of facts and chips, a note, and its buttons. */
export function PairCard({
  title,
  aside,
  line,
  note,
  noteTitle,
  foot,
  tone = 'plain',
  lit = false,
  pointed = false,
  onOpen,
  more,
  drag,
  lifted = false,
  drop,
  ref,
  data,
}: {
  readonly title: string
  /** A short figure on the title's line ("5 nights"). */
  readonly aside?: ReactNode
  /** The facts line: a date, then chips. It wraps. */
  readonly line?: ReactNode
  readonly note?: ReactNode
  readonly noteTitle?: string | undefined
  /** The card's own buttons, under a dashed rule. */
  readonly foot?: ReactNode
  readonly tone?: PairCardTone
  /** On the line under the pointer. */
  readonly lit?: boolean
  /** The pointer is on what stands for it beside the page (an item of the side queue). */
  readonly pointed?: boolean
  /** The title becomes a button, and the card's face opens it too. A button on the card keeps its own click. */
  readonly onOpen?: (() => void) | undefined
  /** The corner's "…" button. `onClick` is handed the button, for the menu to hang from. */
  readonly more?:
    | {
        readonly title: string
        /** Its menu is open. */
        readonly open: boolean
        readonly disabled?: boolean
        readonly onClick: (button: HTMLElement) => void
      }
    | undefined
  /** What the drag library listens with; the card's own buttons never start a drag. */
  readonly drag?: HTMLAttributes<HTMLElement> | undefined
  /** It is being dragged. */
  readonly lifted?: boolean
  readonly drop?: PairCardDrop | undefined
  readonly ref?: Ref<HTMLElement>
  /** Spread verbatim (`data-key`, `data-flip-id`). */
  readonly data?: Readonly<Record<`data-${string}`, string>>
}) {
  const over = drop === 'over'
  const edge = lit && !over && tone !== 'attention' && tone !== 'watch' ? LIT_EDGE : ''
  const face = over ? OVER_FACE : tone === 'quiet' && lit ? '' : FACE[tone]
  const classes = [
    CARD,
    face,
    edge,
    lit || over ? LIT_RING : pointed ? POINTED_RING : SHADOW[tone],
    onOpen && 'cursor-pointer',
    more && 'group/pair',
    lifted && 'opacity-45',
    drop && DROP[drop],
  ]
    .filter(Boolean)
    .join(' ')
  const openFace = (e: MouseEvent) => {
    if (!(e.target as Element).closest('button, a')) onOpen?.()
  }
  return (
    <article
      ref={ref}
      className={classes}
      data-glow-card=""
      onClick={onOpen && openFace}
      {...dragFrom(drag)}
      {...data}
    >
      <div className="flex min-w-0 items-baseline gap-2 pt-px">
        <span
          className={`line-clamp-2 min-w-0 text-[13.5px] leading-[1.3] [overflow-wrap:anywhere] ${tone === 'quiet' ? 'text-muted-foreground font-semibold' : 'text-foreground font-bold'}`}
          title={title}
        >
          {onOpen ? (
            <button type="button" className="cursor-pointer text-left" onClick={onOpen}>
              {title}
            </button>
          ) : (
            title
          )}
        </span>
        {aside !== undefined && (
          <span className="text-muted-foreground ml-auto flex-none text-[11.5px] leading-4 whitespace-nowrap tabular-nums">
            {aside}
          </span>
        )}
      </div>
      <div className="text-muted-foreground flex min-h-4 flex-wrap items-center gap-x-[5px] gap-y-[3px] text-[11.5px] leading-4">
        {line}
      </div>
      {note !== undefined && (
        <div
          className="text-bark-400 mt-0.5 flex items-center gap-1 text-[11px] leading-[15px] [&>svg]:h-[11px] [&>svg]:w-[11px] [&>svg]:flex-none"
          title={noteTitle}
        >
          {note}
        </div>
      )}
      {foot !== undefined && (
        <div
          className="mt-1 flex flex-wrap items-center gap-1 border-t border-dashed border-amber-300 pt-[5px] dark:border-amber-800"
          {...NO_DRAG}
        >
          {foot}
        </div>
      )}
      {more && (
        <button
          type="button"
          aria-label="More"
          title={more.title}
          disabled={more.disabled}
          className={`${MORE} ${more.open ? 'bg-muted' : tone === 'quiet' ? 'opacity-60 group-hover/pair:opacity-100' : 'bg-[var(--glow-face,var(--color-card))] opacity-0 group-hover/pair:opacity-100'}`}
          {...NO_DRAG}
          onClick={(e) => more.onClick(e.currentTarget)}
        >
          <Ellipsis className="h-[15px] w-[15px]" />
        </button>
      )}
    </article>
  )
}

/** Several parts of one thing, framed and named. */
export function PairFrame({
  title,
  parts,
  data,
  children,
}: {
  readonly title: string
  /** How many it holds; one says nothing. */
  readonly parts: number
  readonly data?: Readonly<Record<`data-${string}`, string>>
  readonly children: ReactNode
}) {
  return (
    <section
      className="border-forest-200/60 bg-forest-50/70 dark:border-forest-800 dark:bg-forest-900/20 rounded-xl border py-1 pr-[5px] pb-[5px] pl-1.5"
      {...data}
    >
      <div
        data-pair-title=""
        className="text-forest-600 dark:text-forest-300 flex h-5 items-center gap-1.5 px-[3px] pb-1 text-[11.5px] leading-4 font-bold whitespace-nowrap"
      >
        <Folder className="h-[13px] w-[13px] flex-none" />
        <span className="truncate" title={title}>
          {title}
        </span>
        {parts > 1 && (
          <span className="text-muted-foreground flex-none font-medium">{`${String(parts)} parts`}</span>
        )}
      </div>
      <div className="border-forest-200 dark:border-forest-800 ml-1 flex flex-col gap-[5px] border-l-2 pl-[7px]">
        {children}
      </div>
    </section>
  )
}

const GHOST =
  'flex h-[30px] w-full min-w-0 items-center gap-1.5 rounded-[10px] border-[1.5px] border-dashed px-2.5 text-left text-[11.5px] leading-4'
const GHOST_OFF =
  'border-bark-300 bg-parchment-200/50 text-bark-500 dark:border-bark-600 dark:bg-bark-900/30 dark:text-bark-300'
const GHOST_LIT =
  'border-forest-400 bg-parchment-200/50 text-forest-700 dark:border-forest-400 dark:bg-bark-900/30 dark:text-forest-200'

/** The slim dashed row a line passes through: it skips this column (`skip`), or comes from somewhere else. */
export function PairGhost({
  kind,
  words,
  strong,
  lit = false,
  onOpen,
  data,
}: {
  readonly kind: 'skip' | 'elsewhere'
  readonly words: string
  /** The name inside `words`, drawn bold: its last place there, since a tab's name can hold it too. */
  readonly strong?: string
  readonly lit?: boolean
  readonly onOpen?: (() => void) | undefined
  readonly data?: Readonly<Record<`data-${string}`, string>>
}) {
  const at = strong ? words.lastIndexOf(strong) : -1
  const Icon = kind === 'skip' ? CalendarX : CornerUpLeft
  const classes = `${GHOST} ${lit ? GHOST_LIT : GHOST_OFF}`
  const inner = (
    <>
      <Icon className="h-[13px] w-[13px] flex-none" />
      <span className="truncate" title={words}>
        {at < 0 || !strong ? (
          words
        ) : (
          <>
            {words.slice(0, at)}
            <b className="font-semibold">{strong}</b>
            {words.slice(at + strong.length)}
          </>
        )}
      </span>
    </>
  )
  return onOpen ? (
    <button type="button" className={`${classes} cursor-pointer`} onClick={onOpen} {...data}>
      {inner}
    </button>
  ) : (
    <div className={classes} {...data}>
      {inner}
    </div>
  )
}

export type PairTagTone = 'neutral' | 'group' | 'skip' | 'likely'

const TAG =
  'inline-flex items-center gap-[3px] rounded-full border px-[7px] text-[11px] leading-[15px] font-semibold whitespace-nowrap shadow-[0_1px_3px_hsl(var(--shadow-color)/0.08)] [&>svg]:h-2.5 [&>svg]:w-2.5'
const TAG_TONE: Readonly<Record<PairTagTone, string>> = {
  neutral: 'border-border bg-card text-muted-foreground',
  group: 'bg-card border-berry-600/25 text-berry-600 dark:border-berry-300/40 dark:text-berry-300',
  skip: 'bg-card border-bark-300 text-bark-600 dark:border-bark-600 dark:text-bark-300 border-dashed',
  likely:
    'border-amber-300 bg-amber-100 text-amber-700 dark:border-amber-700 dark:bg-[color-mix(in_oklab,var(--color-amber-900)_60%,var(--color-card))] dark:text-amber-200',
}

/** The word on a line between two cards ("renamed", "split", "skips 2025"), or only its icon. */
export function PairTag({
  tone,
  title,
  dim = false,
  children,
}: {
  readonly tone: PairTagTone
  readonly title?: string | undefined
  /** Another card's line is lit. */
  readonly dim?: boolean
  readonly children: ReactNode
}) {
  return (
    <span
      className={[TAG, TAG_TONE[tone], dim && 'opacity-30'].filter(Boolean).join(' ')}
      title={title}
    >
      {children}
    </span>
  )
}
