/**
 * Dragging a session onto the one it continues: a card of the right page, an item of the to-link panel or a chip of its
 * rail, onto a card of the season before. The drag library says when a drag starts and ends. What is under the pointer is
 * asked of the browser, because a card the book's own box has scrolled out of sight must not take a drop.
 */
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
} from '@dnd-kit/core'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { DragTag } from '../../kit/DragTag'
import { prefersReducedMotion } from '../../utils/prefersReducedMotion'
import { cardOf } from './cardFlash'
import { recordAsker } from './editAnchor'
import { refOf, sessionById, type EditRequest, type Session } from './lineageIndex'
import { DragContext, type LinkDragState } from './linkDragContext'
import { dragWords, takesLink } from './linkDrop'
import { scrollBox } from './ownScroll'

/** Under this many pixels it is a click. */
const START_PX = 6
const SCROLL_PX = 10

interface Point {
  readonly x: number
  readonly y: number
}

interface Held {
  /** What was picked up, and where it was last: the data can take it away. */
  readonly el: Element
  rect: DOMRect
  at: Point
}

export interface LinkDrag extends LinkDragState {
  /** It was picked up beside the book, not from its card. */
  readonly fromList: boolean
  readonly provide: (children: ReactNode) => ReactNode
}

export function useLinkDrag({
  sessions,
  right,
  off,
  still,
  book,
  scroll,
  onEdit,
}: {
  readonly sessions: readonly Session[]
  /** The season on the right page. */
  readonly right: number
  readonly off: boolean
  /** Nothing on the page is moving: a drag starts only then. */
  readonly still: boolean
  readonly book: RefObject<HTMLElement | null>
  /** The book's own scrolling box. */
  readonly scroll: RefObject<HTMLElement | null>
  readonly onEdit: ((request: EditRequest) => Promise<void>) | undefined
}): LinkDrag {
  const [picked, setPicked] = useState<{ id: string; fromList: boolean } | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const held = useRef<Held | null>(null)
  const line = useRef<SVGPathElement>(null)
  const tag = useRef<HTMLDivElement>(null)
  const stopFollowing = useRef<(() => void) | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: START_PX } })
  )

  const dragged = picked ? (sessionById(sessions, picked.id) ?? null) : null
  const target = (id: string | null | undefined): Session | null => {
    const s = id ? sessionById(sessions, id) : undefined
    return s && dragged && takesLink(s, dragged) ? s : null
  }
  const over = target(overId)

  /** The card under the pointer, by what is really on the screen there. */
  const under = ({ x, y }: Point): string | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('article[data-key]')
    return el && book.current?.contains(el) ? (el.dataset['key'] ?? null) : null
  }

  // Outside React: a pointer moves far more often than the page has to be drawn again.
  const paint = () => {
    const h = held.current
    if (!h) return
    if (h.el.isConnected) h.rect = h.el.getBoundingClientRect()
    const { x, y } = h.at
    const [left, middle] = [h.rect.left, h.rect.top + h.rect.height / 2]
    line.current?.setAttribute(
      'd',
      `M${left},${middle} C${left - 90},${middle} ${x + 90},${y} ${x},${y}`
    )
    if (tag.current) tag.current.style.transform = `translate(${x + 14}px, ${y + 12}px)`
    setOverId(under(h.at))
  }
  const painter = useRef(paint)
  useEffect(() => {
    painter.current = paint
    paint()
  })

  const end = () => {
    stopFollowing.current?.()
    stopFollowing.current = null
    held.current = null
    setPicked(null)
    setOverId(null)
  }

  const follow = () => {
    const move = (e: PointerEvent) => {
      if (held.current) held.current.at = { x: e.clientX, y: e.clientY }
      painter.current()
    }
    const scrolled = () => painter.current()
    // The library tells of no end when a drag starts and ends before the page was drawn once.
    let late: ReturnType<typeof setTimeout> | undefined
    const up = (e: PointerEvent) => {
      if (held.current) held.current.at = { x: e.clientX, y: e.clientY }
      late = setTimeout(end)
    }
    let frame = requestAnimationFrame(function step() {
      if (held.current && scroll.current) scrollNearEdge(held.current.at, scroll.current)
      frame = requestAnimationFrame(step)
    })
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('scroll', scrolled, true)
    stopFollowing.current = () => {
      cancelAnimationFrame(frame)
      clearTimeout(late)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('scroll', scrolled, true)
    }
  }
  useEffect(() => () => stopFollowing.current?.(), [])

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const press = activatorEvent as PointerEvent
    const el = (press.target as Element).closest('[data-item], article[data-key]')
    if (!el || !still) return
    const id = String(active.data.current?.['session'])
    held.current = {
      el,
      rect: el.getBoundingClientRect(),
      at: { x: press.clientX, y: press.clientY },
    }
    setPicked({ id, fromList: el.hasAttribute('data-item') })
    follow()
  }

  const onDragEnd = (dropped: boolean) => {
    const h = held.current
    const to = dropped && h && !off ? target(under(h.at)) : null
    const card = to && book.current ? cardOf(book.current, to.id) : null
    if (h && tag.current) flyOff(tag.current, h.at, card?.getBoundingClientRect() ?? h.rect)
    end()
    if (!dragged || !to || !card || !onEdit) return
    recordAsker(card)
    void onEdit({ action: 'link', ...refOf(dragged.id), target: refOf(to.id) })
  }

  const provide = (children: ReactNode) => (
    <DndContext
      sensors={sensors}
      // It would scroll only what is around a card under the pointer, so nothing between two cards.
      autoScroll={false}
      onDragStart={onDragStart}
      onDragEnd={() => onDragEnd(true)}
      onDragCancel={() => onDragEnd(false)}
    >
      <DragContext value={{ dragged, over, right, off }}>{children}</DragContext>
      {dragged &&
        createPortal(
          <div data-testid="link-drag" className="pointer-events-none">
            <svg className="fixed inset-0 z-[79] h-full w-full" fill="none">
              <path
                ref={line}
                strokeWidth={2.2}
                className={
                  over
                    ? 'stroke-forest-500 dark:stroke-forest-400'
                    : 'stroke-amber-500 dark:stroke-amber-400'
                }
                strokeDasharray={over ? undefined : '6 5'}
              />
            </svg>
            <div ref={tag} className="fixed top-0 left-0 z-[80]">
              <DragTag title={dragged.name} over={over !== null}>
                {dragWords(dragged, over)}
              </DragTag>
            </div>
          </div>,
          document.body
        )}
    </DndContext>
  )
  return { dragged, over, fromList: picked?.fromList ?? false, provide }
}

/** Near the top or bottom of the book, or of the window, the drag scrolls it. */
function scrollNearEdge({ x, y }: Point, box: HTMLElement): void {
  const b = box.getBoundingClientRect()
  if (x > b.left && x < b.right) {
    // The two season heads stay over the top of it.
    if (y > b.bottom - 40 && y < b.bottom + 20) scrollBy(box, SCROLL_PX)
    else if (y < b.top + 60 && y > b.top - 20) scrollBy(box, -SCROLL_PX)
  }
  if (y > window.innerHeight - 50) scrollBy(window, SCROLL_PX)
  else if (y < 50) scrollBy(window, -SCROLL_PX)
}

/** Only where there is some way left to go. */
function scrollBy(box: HTMLElement | Window, by: number): void {
  const el = box instanceof Window ? document.documentElement : box
  const room = by < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1
  if (room) scrollBox(box, by)
}

/** The tag goes into the card it landed on, or home. A copy, because the drag is over. */
function flyOff(tag: HTMLElement, at: Point, to: DOMRect): void {
  if (typeof tag.animate !== 'function' || prefersReducedMotion()) return
  const copy = tag.cloneNode(true) as HTMLElement
  copy.inert = true
  document.body.append(copy)
  const flight = copy.animate(
    [
      { transform: `translate(${at.x + 14}px, ${at.y + 12}px)`, opacity: 1 },
      {
        transform: `translate(${to.left + 20}px, ${to.top + to.height / 2 - 18}px) scale(0.85)`,
        opacity: 0,
      },
    ],
    { duration: 200, easing: 'ease-in-out', fill: 'forwards' }
  )
  flight.onfinish = () => copy.remove()
  flight.oncancel = () => copy.remove()
}
