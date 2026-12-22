import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'

import { prefersReducedMotion } from '../utils/prefersReducedMotion'
import { pairAfterClick } from './seasonPair'
import { KIT_SEG_FLAG, KIT_SEG_FLAG_OFF, KIT_SEG_FLAG_ON, KIT_SEG_WELL } from './tokens'

export interface SeasonPairStripSeason {
  readonly year: number
  /** The amber to-link count beside the year; 0 or absent draws nothing. */
  readonly flagged?: number
  /** The words behind the year (what a click does, how many to link). */
  readonly title?: string
}

/** For a page whose own controls (arrow keys) reach the same edge. */
export interface SeasonPairStripHandle {
  nudge: (side: 'left' | 'right') => void
}

interface Spread {
  readonly x: number
  readonly width: number
  readonly spine: number
}

/** How far the spread nudges toward an edge it cannot pass, and how long the nudge takes. */
const NUDGE_PX = 5
const NUDGE_MS = 300

/**
 * The season strip (design-language: Season pair): the segmented well with a white two-page spread
 * and a spine over the two seasons on show, the older on the left half. A click follows the approved
 * year rule (`pairAfterClick`): it turns the pair, or at either end nudges the spread and says so
 * through `onEdge` (the page writes the status words).
 */
export function SeasonPairStrip({
  label,
  seasons,
  left,
  onTurn,
  onEdge,
  ref,
}: {
  readonly label: string
  readonly seasons: readonly SeasonPairStripSeason[]
  readonly left: number
  readonly onTurn: (left: number) => void
  readonly onEdge: (side: 'left' | 'right') => void
  readonly ref?: Ref<SeasonPairStripHandle>
}) {
  const years = seasons.map((s) => s.year)
  const leftIndex = years.indexOf(left)
  const right = leftIndex >= 0 ? years[leftIndex + 1] : undefined
  const buttons = useRef(new Map<number, HTMLButtonElement>())
  const spreadRef = useRef<HTMLDivElement>(null)
  const [spread, setSpread] = useState<Spread | null>(null)
  const [settled, setSettled] = useState(false)

  useLayoutEffect(() => {
    const measure = () => {
      const a = buttons.current.get(left)
      const z = right === undefined ? undefined : buttons.current.get(right)
      if (!a || !z) {
        setSpread(null)
        return
      }
      const next = {
        x: a.offsetLeft,
        width: z.offsetLeft + z.offsetWidth - a.offsetLeft,
        spine: a.offsetWidth + (z.offsetLeft - a.offsetLeft - a.offsetWidth) / 2,
      }
      setSpread((was) =>
        was?.x === next.x && was.width === next.width && was.spine === next.spine ? was : next
      )
      setSettled(true)
    }
    measure()
    // A badge, a web font or a resize changes the buttons' widths after mount: follow them.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    for (const el of buttons.current.values()) observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [left, right, seasons])

  const nudge = (side: 'left' | 'right') => {
    const el = spreadRef.current
    if (!el || typeof el.animate !== 'function' || !spread || prefersReducedMotion()) return
    const rest = `translateX(${spread.x}px)`
    const away = `translateX(${spread.x + (side === 'right' ? NUDGE_PX : -NUDGE_PX)}px)`
    el.animate([{ transform: rest }, { transform: away, offset: 0.27 }, { transform: rest }], {
      duration: NUDGE_MS,
      easing: 'ease-out',
    })
  }

  useImperativeHandle(ref, () => ({ nudge }))

  const click = (year: number) => {
    const move = pairAfterClick(years, left, year)
    if (move.kind === 'turn') {
      onTurn(move.left)
    } else {
      nudge(move.side)
      onEdge(move.side)
    }
  }

  return (
    <div role="group" aria-label={label} className={`${KIT_SEG_WELL} relative`}>
      {spread !== null && (
        <div
          ref={spreadRef}
          aria-hidden="true"
          data-testid="season-spread"
          className={`bg-card border-border absolute top-0.5 bottom-0.5 left-0 rounded-md border shadow-[0_1px_2px_hsl(var(--shadow-color)/0.14)] ${
            settled
              ? 'transition-[transform,width] duration-300 ease-in-out motion-reduce:transition-none'
              : ''
          }`}
          style={{ transform: `translateX(${spread.x}px)`, width: spread.width }}
        >
          <span
            className="bg-forest-300 absolute top-[3px] bottom-[3px] w-px"
            style={{ left: spread.spine }}
          />
        </div>
      )}
      {seasons.map((season) => {
        const on = season.year === left || season.year === right
        return (
          <button
            key={season.year}
            ref={(el) => {
              if (el) buttons.current.set(season.year, el)
              else buttons.current.delete(season.year)
            }}
            type="button"
            aria-pressed={on}
            title={season.title}
            className={`relative inline-flex h-5 cursor-pointer items-center rounded-md px-[9px] text-xs leading-4 whitespace-nowrap ${
              on
                ? 'text-forest-800 dark:text-forest-100 font-bold'
                : 'text-muted-foreground hover:text-foreground font-medium'
            }`}
            onClick={() => click(season.year)}
          >
            {season.year}
            {season.flagged !== undefined && season.flagged > 0 && (
              <span className={`${KIT_SEG_FLAG} ${on ? KIT_SEG_FLAG_ON : KIT_SEG_FLAG_OFF}`}>
                {season.flagged}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
