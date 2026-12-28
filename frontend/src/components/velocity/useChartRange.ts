import { useCallback, useMemo, useState } from 'react'
import type { ChartRange } from '../../kit/charts/seasonChartTypes'
import { seasonDate } from './seasonView'

/** The three buttons over a season chart. */
export type RangePick = 'openings' | 'sofar' | 'all'

const OPENING_WEEKS = 5
/** "So far" runs this far past today, to see where the other seasons went next. */
const WEEKS_AHEAD = 2

const LABEL: Readonly<Record<RangePick, string>> = {
  openings: `First ${String(OPENING_WEEKS)} weeks`,
  sofar: 'So far',
  all: 'Whole season',
}

/**
 * Which days (or weeks) a season chart shows: one of three stretches, or one somebody dragged across. It opens on the
 * weeks so far, since most of a season's applications come in its first weeks. A dragged stretch belongs to what was
 * drawn then, so it clears when `resetKey` or the chart changes; the button picked before it stays.
 */
export function useChartRange({
  weekly,
  first,
  last,
  today,
  start,
  resetKey,
}: {
  weekly: boolean
  /** The first and the last day (or week) there is. */
  first: number
  last: number
  /** Today's day in the season, null outside it. */
  today: number | null
  start: string
  resetKey: string
}) {
  const [pick, setPick] = useState<RangePick>('sofar')
  const [dragged, setDragged] = useState<{ range: ChartRange; of: string } | null>(null)
  const drawn = `${resetKey}:${weekly ? 'weeks' : 'days'}`
  if (dragged && dragged.of !== drawn) setDragged(null)

  const until: Record<RangePick, number> = weekly
    ? {
        openings: OPENING_WEEKS,
        sofar: Math.floor((today ?? 0) / 7) + 1 + WEEKS_AHEAD,
        all: last,
      }
    : { openings: OPENING_WEEKS * 7 - 1, sofar: (today ?? 0) + WEEKS_AHEAD * 7, all: last }
  const offered: RangePick[] =
    today !== null && until.sofar < last ? ['openings', 'sofar', 'all'] : ['openings', 'all']
  const picked = offered.includes(pick) ? pick : 'all'
  const own = dragged?.of === drawn ? dragged.range : null
  const [from, to] = own ?? [first, Math.min(until[picked], last)]
  // The charts are memoised: the same stretch stays the same array, or pointing at one would draw it again
  const range = useMemo<ChartRange>(() => [from, to], [from, to])
  const drag = useCallback(
    (dragTo: ChartRange) => setDragged({ range: dragTo, of: drawn }),
    [drawn]
  )
  const named = (at: number) => (weekly ? `Wk ${String(at)}` : seasonDate(start, at))

  return {
    range,
    /** The lit button; null while a dragged stretch shows. */
    picked: own ? null : picked,
    options: offered.map((value) => ({ value, label: LABEL[value] })),
    pick: (value: RangePick) => {
      setPick(value)
      setDragged(null)
    },
    drag,
    undo: () => setDragged(null),
    /** The dragged stretch in words. */
    own: own && `${named(own[0])} to ${named(own[1])}`,
    /** The axis closes in on the figures, no longer from 0. */
    fit: !weekly && own !== null && own[0] > 0,
  }
}
