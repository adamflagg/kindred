import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { Card } from '../../kit/CardSurface'
import { KIT_BTN_ICON, KIT_PAPER } from '../../kit/tokens'
import { useGlowGroup } from '../../kit/useGlowGroup'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { BookColumn, type BookColumnProps } from './BookColumn'
import { bookModel } from './bookModel'
import { captionOf, dueWords, type Side } from './bookWords'
import { ConnectorLayer } from './ConnectorLayer'
import { lineageIds } from './historyFacts'
import { sessionById, tabLabel, type Session } from './lineageIndex'
import { useBookLayout } from './useBookLayout'

const COLUMNS =
  'grid grid-cols-[minmax(0,1fr)_72px_minmax(0,1fr)] max-[1380px]:grid-cols-[minmax(0,1fr)_60px_minmax(0,1fr)]'
const NONE: ReadonlySet<string> = new Set()

function ColumnHead({
  side,
  year,
  caption,
  count,
  due,
}: {
  readonly side: Side
  readonly year: number
  readonly caption: string
  readonly count: number
  readonly due: string
}) {
  return (
    <div
      data-testid={`lineage-head-${side}`}
      data-flip-id={`h:${year}`}
      className={`flex min-w-0 items-center gap-2.5 py-2 ${side === 'older' ? 'pr-2 pl-[46px]' : 'pr-[46px] pl-3.5'}`}
    >
      <div
        className={`text-[18px] leading-6 font-bold tabular-nums ${side === 'older' ? 'text-forest-700 dark:text-forest-200' : 'text-forest-800 dark:text-forest-100'}`}
      >
        {year}
      </div>
      <div className="min-w-0 text-xs leading-[15px]">
        <div className="font-bold">{caption}</div>
        <div className="text-muted-foreground truncate">
          {`${count} session${count === 1 ? '' : 's'}`}
          {due && (
            <>
              {', '}
              <span className="font-semibold text-amber-700 dark:text-amber-300">{due}</span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export interface BookProps extends Pick<
  BookColumnProps,
  'onOpen' | 'onEdit' | 'onPick' | 'onMore' | 'moreId' | 'pointedId' | 'saving'
> {
  readonly data: SessionLineageExplorerResponse
  readonly tab: string
  readonly left: number
  /** False while a turn or a tab switch runs: the lines are away, and nothing is measured. */
  readonly still: boolean
  /** A card is being dragged: no line lights up on the way. */
  readonly dragging?: boolean
  readonly scroll: RefObject<HTMLDivElement | null>
  readonly maxHeight: number
  readonly onStep: (step: -1 | 1) => void
}

/** Two seasons side by side, older on the left, in one bounded box whose heads stay on top as it scrolls. */
export function Book({
  data,
  tab,
  left,
  still,
  dragging = false,
  scroll,
  maxHeight,
  onStep,
  ...card
}: BookProps) {
  const { sessions, tabs } = data
  const right = left + 1
  const book = useMemo(() => bookModel(sessions, tab, left, tabs), [sessions, tab, left, tabs])
  const body = useRef<HTMLDivElement>(null)
  const shapes = useBookLayout(body, book, still)
  const glow = useGlowGroup<HTMLDivElement>()

  const [over, setOver] = useState<string | null>(null)
  const lit = useMemo(() => {
    const session: Session | undefined =
      still && !dragging && over ? sessionById(sessions, over) : undefined
    if (!session) return NONE
    const ids = lineageIds(session, sessions)
    // With no line of its own on show, lighting it would only dim everyone else's.
    const joined = book.links.some((l) =>
      l.kind === 'likely'
        ? l.child.id === over || l.parent.id === over
        : ids.has(l.child.id) && ids.has(l.parent.id)
    )
    return joined ? ids : NONE
  }, [book, sessions, over, still, dragging])

  const label = tabLabel(tabs, tab)
  const head = (side: Side, year: number) => (
    <ColumnHead
      key={year}
      side={side}
      year={year}
      caption={captionOf(side, right, data.newest_season)}
      count={sessions.filter((s) => s.season === year && s.tab === tab).length}
      due={dueWords(sessions, year, tab)}
    />
  )
  const shared = { all: sessions, left, tabLabel: label, lit, ...card }

  return (
    <Card surface="paper" className="min-w-0 flex-1 overflow-hidden" testId="lineage-book">
      <div
        ref={scroll}
        className="[scrollbar-width:thin] overflow-auto overscroll-contain"
        style={{ maxHeight }}
      >
        <div
          data-turn-host=""
          className={`${KIT_PAPER} border-border sticky top-0 z-10 overflow-x-clip border-b ${COLUMNS}`}
        >
          {head('older', left)}
          <div />
          {head('newer', right)}
          <button
            type="button"
            aria-label="Older season"
            title="Older season (left arrow key)"
            disabled={left <= data.first_season}
            className={`${KIT_BTN_ICON} absolute top-1/2 left-2.5 -translate-y-1/2`}
            onClick={() => onStep(-1)}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Newer season"
            title="Newer season (right arrow key)"
            disabled={right >= data.newest_season}
            className={`${KIT_BTN_ICON} absolute top-1/2 right-2.5 -translate-y-1/2`}
            onClick={() => onStep(1)}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <div data-turn-layer="" className="pointer-events-none absolute inset-0" />
        </div>
        <div
          ref={body}
          data-testid="lineage-body"
          data-turn-host=""
          className={`relative min-h-[360px] overflow-x-clip ${COLUMNS}`}
          {...glow}
          onPointerOver={(e: PointerEvent<HTMLDivElement>) => {
            const key = (e.target as Element).closest<HTMLElement>('article[data-key]')
            setOver(key?.dataset['key'] ?? null)
          }}
          onPointerLeave={(e: PointerEvent<HTMLDivElement>) => {
            glow.onPointerLeave(e)
            setOver(null)
          }}
        >
          <BookColumn side="older" column={book.older} {...shared} />
          <div className="relative bg-[linear-gradient(to_right,transparent,hsl(var(--shadow-color)/0.045)_40%,hsl(var(--shadow-color)/0.1)_50%,hsl(var(--shadow-color)/0.045)_60%,transparent)]">
            <div className="bg-bark-200 dark:bg-bark-700 absolute inset-y-2 left-1/2 w-px" />
          </div>
          <BookColumn side="newer" column={book.newer} {...shared} />
          {shapes && <ConnectorLayer shapes={shapes} lit={lit} over={dragging ? null : over} />}
          <div data-turn-layer="" className="pointer-events-none absolute inset-0" />
        </div>
      </div>
    </Card>
  )
}
