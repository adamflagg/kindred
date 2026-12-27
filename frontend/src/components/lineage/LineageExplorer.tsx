/**
 * The session lineage explorer: every session of a season beside last season's, with a line between linked ones.
 * It does not know where it lives. Without `onEdit` it is read only.
 */
import { GitBranch } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLineageExplorer } from '../../hooks/lineage/useLineageExplorer'
import { Card } from '../../kit/CardSurface'
import { isPageKey } from '../../kit/keyboard'
import { QueryGuard } from '../../kit/QueryGuard'
import { pairAfterStep } from '../../kit/seasonPair'
import type { SeasonPairStripHandle } from '../../kit/SeasonPairStrip'
import { KIT_CARD_HEADING, KIT_SMALL } from '../../kit/tokens'
import { useFitToViewport } from '../../kit/useFitToViewport'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { Book } from './Book'
import { BookLegend } from './BookLegend'
import { BookLayers } from './BookLayers'
import { edgeWords } from './bookWords'
import { foldPanel } from './foldPanel'
import { isDue, sessionById, type EditRequest } from './lineageIndex'
import { LineageToolbar } from './LineageToolbar'
import { ChipDrag, ItemDrag } from './ListDrag'
import { settleScroll } from './ownScroll'
import { fadeUp, openBook, slideTurn } from './slideTurn'
import { ToLinkPanel } from './ToLinkPanel'
import { ToLinkRail } from './ToLinkRail'
import { leftForSeason, useBookPosition } from './useBookPosition'
import { useChangeFlash } from './useChangeFlash'
import { useEditGate } from './useEditGate'
import { useLayers } from './useLayers'
import { useLinkDrag } from './useLinkDrag'
import { usePanelMode } from './usePanelMode'
import { useShowCard } from './useShowCard'

/** How long an edge's words stay in the toolbar. */
const STATUS_MS = 4000

export interface LineageExplorerProps {
  /** The app's season, for the right page; 0 while it is not known yet. A change of it turns the book. */
  readonly initialSeason: number
  /**
   * Saves one edit, and says itself when that fails: it never rejects. Its promise must settle when the edit is over,
   * however it ends, a "no" to its question included: every edit control is off until then. Without it no edit control
   * is drawn, and a session's history can only be read.
   */
  readonly onEdit?: (request: EditRequest) => Promise<void>
  /** A save is running: every edit control is off. */
  readonly saving?: boolean
}

export function LineageExplorer({ initialSeason, onEdit, saving = false }: LineageExplorerProps) {
  const { data, error, isPending, refetch } = useLineageExplorer()
  return (
    <Card as="section" pad="4-5">
      <div className="mb-3 flex items-center gap-3">
        <GitBranch className="text-forest-600 dark:text-forest-300 h-5 w-5 flex-none" />
        <div>
          <h2 className={KIT_CARD_HEADING}>Session lineage</h2>
          <p className={KIT_SMALL}>
            Link each session to the one it continues, so year-over-year numbers pair up.
          </p>
        </div>
      </div>
      <QueryGuard
        label="session lineage"
        frame={false}
        // A season with no sessions stays that when a later refetch fails.
        error={data?.sessions.length === 0 ? null : error}
        // Loading comes first in the guard, so a failure must not count as it.
        isLoading={!(error && !data) && (initialSeason <= 0 || isPending)}
        data={data?.sessions.length ? data : undefined}
        emptyMessage="No sessions yet."
        onRetry={() => void refetch()}
      >
        {(loaded) => (
          <OpenBook data={loaded} initialSeason={initialSeason} onEdit={onEdit} saving={saving} />
        )}
      </QueryGuard>
    </Card>
  )
}

function OpenBook({
  data,
  initialSeason,
  onEdit,
  saving,
}: {
  readonly data: SessionLineageExplorerResponse
  readonly initialSeason: number
  readonly onEdit: LineageExplorerProps['onEdit']
  readonly saving: boolean
}) {
  const { seasons, sessions } = data
  const { tab, left, setTab, setLeft, goTo } = useBookPosition(data, initialSeason)
  const right = left + 1
  const root = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const strip = useRef<SeasonPairStripHandle>(null)
  const { maxHeight } = useFitToViewport(scroll)

  const [status, setStatus] = useState<{ words: string } | null>(null)
  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(null), STATUS_MS)
    return () => clearTimeout(timer)
  }, [status])

  // One motion at a time: a click while the pages move is dropped, not queued.
  // It starts moving: the page opens with one, and the lines wait for it.
  const [moving, setMoving] = useState(true)
  const busy = useRef(true)
  const life = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    const page = new AbortController()
    life.current = page
    const settle = () => {
      if (page.signal.aborted) return
      busy.current = false
      setMoving(false)
    }
    const opening = root.current && openBook(root.current, { signal: page.signal })
    if (opening) void opening.then(settle, settle)
    else settle()
    return () => page.abort()
  }, [])

  const { edit, busy: editing } = useEditGate(onEdit, saving, () => settleScroll(scroll.current))
  const drag = useLinkDrag({
    sessions,
    right,
    off: !edit || editing,
    still: !moving,
    book: root,
    scroll,
    onEdit: edit,
  })
  const dragging = drag.dragged !== null
  // Nothing starts to move under a drag.
  const still = !moving && !dragging

  const move = (
    run: (root: HTMLElement, change: () => void, signal?: AbortSignal) => Promise<void>,
    change: () => void
  ) => {
    if (busy.current || dragging || !root.current) return
    busy.current = true
    const settle = () => {
      busy.current = false
      setMoving(false)
    }
    // The slide compares the page before and after, so the change must be in the DOM when it returns.
    const now = () =>
      flushSync(() => {
        setMoving(true)
        setStatus(null)
        change()
      })
    void run(root.current, now, life.current?.signal).then(settle, settle)
  }

  const turnTo = (next: number) => {
    if (next === left) return
    move(
      (el, change, signal) => slideTurn(el, change, { from: left, to: next, signal }),
      () => setLeft(next)
    )
  }
  const switchTab = (next: string) => {
    move(
      (el, change, signal) => fadeUp(el, change, { signal }),
      () => setTab(next)
    )
  }
  const edge = (side: 'left' | 'right') => setStatus({ words: edgeWords(seasons, side) })
  const step = (by: -1 | 1) => {
    if (busy.current || dragging) return
    const next = pairAfterStep(seasons, left, by)
    if (next.kind === 'turn') turnTo(next.left)
    else {
      strip.current?.nudge(next.side)
      edge(next.side)
    }
  }

  const onKey = useRef(step)
  useEffect(() => {
    onKey.current = step
  })
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || !isPageKey(e)) return
      e.preventDefault()
      onKey.current(e.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])

  // The app's season changed under an open book: turn to it, after any turn that is running.
  const followed = useRef(initialSeason)
  const follow = useRef(turnTo)
  useEffect(() => {
    follow.current = turnTo
  })
  useEffect(() => {
    if (!still || followed.current === initialSeason) return
    let gone = false
    // Out of the effect, because the turn commits its change at once.
    queueMicrotask(() => {
      if (gone) return
      followed.current = initialSeason
      const next = leftForSeason(data, initialSeason)
      if (next !== null) follow.current(next)
    })
    return () => {
      gone = true
    }
  }, [initialSeason, still, data])

  const showCard = useShowCard({
    root,
    sessions,
    // Not while an edit runs either: its small question would take the scroll for a "no".
    still: still && !editing,
    isShown: (s) => s.tab === tab && (s.season === left || s.season === right),
    go: (s) => {
      const next =
        s.season === left || s.season === right ? left : (leftForSeason(data, s.season) ?? left)
      if (s.tab === tab) turnTo(next)
      else
        move(
          (el, change, signal) => fadeUp(el, change, { signal }),
          () => goTo({ tab: s.tab, left: next })
        )
    },
  })
  useChangeFlash(root, sessions, still)

  const panel = usePanelMode(sessions, right, {
    still: still && edit !== undefined,
    run: (change, open) => move((el, now, signal) => foldPanel(el, now, { open, signal }), change),
  })
  const [ping, setPing] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  // One that asks for nothing any more has no item to point with.
  const pointed = dragging
    ? drag.fromList && drag.dragged
    : hovered && sessionById(sessions, hovered)
  const pointedId = pointed && isDue(pointed) ? pointed.id : null
  const layers = useLayers()
  const list = { data, right, tab, maxHeight, saving: editing }

  return drag.provide(
    <div ref={root} className={dragging ? 'select-none [&_*]:cursor-grabbing!' : undefined}>
      <LineageToolbar
        data={data}
        tab={tab}
        left={left}
        status={status?.words ?? ''}
        strip={strip}
        onTab={switchTab}
        onTurn={turnTo}
        onEdge={edge}
      />
      <div className="mt-2.5 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Book
            data={data}
            tab={tab}
            left={left}
            still={!moving}
            dragging={dragging}
            scroll={scroll}
            maxHeight={maxHeight}
            onStep={step}
            onOpen={layers.openHistory}
            onEdit={edit}
            onPick={layers.openPicker}
            onMore={edit && layers.toggleMore}
            moreId={layers.more?.id ?? null}
            pointedId={pointedId}
            saving={editing}
          />
          <BookLegend data={data} right={right} />
        </div>
        {edit && (
          <div
            data-side=""
            className={`flex-none ${panel.open ? 'w-[300px]' : 'w-14'}`}
            onPointerOver={(e) => {
              const el = (e.target as Element).closest<HTMLElement>('[data-item]')
              setHovered(el?.dataset['item'] ?? null)
            }}
            onPointerLeave={() => setHovered(null)}
          >
            {panel.open ? (
              <ToLinkPanel
                {...list}
                Drag={ItemDrag}
                onEdit={edit}
                onPick={layers.openPicker}
                onShow={showCard}
                onFold={() => {
                  setPing(null)
                  panel.choose(false)
                }}
                ping={ping}
              />
            ) : (
              <ToLinkRail
                {...list}
                Drag={ChipDrag}
                onOpen={(id) => {
                  setPing(id ?? null)
                  panel.choose(true)
                }}
              />
            )}
          </div>
        )}
      </div>
      <BookLayers
        layers={layers}
        data={data}
        right={right}
        tab={tab}
        saving={editing}
        onEdit={edit}
        onShow={showCard}
      />
    </div>
  )
}
