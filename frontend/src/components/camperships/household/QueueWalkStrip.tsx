import type { MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { FailedLine } from '../../../kit/QueryGuard'
import type { WalkStop } from './queueWalk'
import type { QueueWalk, WalkProblem } from './useQueueWalk'

const START = 'start of the list'
/** The end of the walk (owner 2026-12-27): it says so, rather than leave a gap where Next was. */
const LAST = 'this is the last one'
/** The end of a list whose order only stands in for the walk's: others may still wait. */
const END = 'end of the list'
const WAS_LAST = 'that was the last one'

/** `stale`: the app's own words for a refresh that failed. */
const PROBLEM_WORDS: Readonly<Record<WalkProblem['kind'], string | undefined>> = {
  stale: undefined,
  list: "This list couldn't be read, so there is no Next.",
  order: "The oldest-first order couldn't be read, so this is the list's own order.",
}

function Neighbour({
  stop,
  side,
  edge,
  hrefOf,
  onLeave,
}: {
  stop: WalkStop | null
  side: 'previous' | 'next'
  /** What stands here when there is no family on this side. */
  edge: string
  hrefOf: (stop: WalkStop) => string
  onLeave: (href: string) => (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  if (stop === null) {
    return <span className="text-muted-foreground">{edge}</span>
  }
  // N1: the family's name bold, its reason not.
  const reason = stop.reason === '' ? '' : ` · ${stop.reason}`
  return (
    <Link to={hrefOf(stop)} onClick={onLeave(hrefOf(stop))} className="hover:underline">
      {side === 'previous' && '‹ '}
      <b className="text-foreground">{stop.familyName}</b>
      {reason}
      {side === 'next' && ' ›'}
    </Link>
  )
}

/** D21 + N1: the mock's bare muted line, 13px, no box. */
const STRIP = 'text-muted-foreground flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px]'

/**
 * The queue-walk strip (§3.5; D14; decision-panel.html): "‹ Garcia · placeholder income · ← Back to
 * Holds · 3 of 7 families · Sam · tier change ›". `[` and `]` step (useQueueWalk). Its Back is the
 * page's only Back link, a plain link: after stepping, history-back would land on the last family.
 */
export function QueueWalkStrip({
  walk,
  beforeLeave,
}: {
  walk: QueueWalk
  /** A page-owned exit (owner F2 4): a plain click waits for it; a modified click is the browser's. */
  beforeLeave?: ((go: () => void) => void) | undefined
}) {
  const { position, name, remembered } = walk
  const navigate = useNavigate()
  const onLeave = (href: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (!beforeLeave) return
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    beforeLeave(() => void navigate(href))
  }
  const back = (
    <Link
      to={walk.backHref}
      onClick={onLeave(walk.backHref)}
      className="text-forest-700 dark:text-forest-300 font-semibold hover:underline"
    >
      {`← Back to ${name}`}
    </Link>
  )
  const problem = walk.problem && (
    <FailedLine className="basis-full" onRetry={walk.problem.retry}>
      {PROBLEM_WORDS[walk.problem.kind]}
    </FailedLine>
  )
  // No place in the view (the read is loading or failed, or the family has left it): Back, and the neighbours it had.
  // Without those, `[`/`]` do nothing (I2).
  if (position === null) {
    // No start words once the view is empty: only that this family was the last one.
    const empty = remembered?.previous === null && remembered.next === null
    return (
      <div className={STRIP}>
        {remembered && !empty && (
          <Neighbour
            stop={remembered.previous}
            side="previous"
            edge={START}
            hrefOf={walk.hrefOf}
            onLeave={onLeave}
          />
        )}
        {back}
        {walk.absent && (
          <span className="text-muted-foreground">{`not in ${walk.leftName} now`}</span>
        )}
        {remembered && (
          <Neighbour
            stop={remembered.next}
            side="next"
            edge={walk.problem?.kind === 'order' ? END : WAS_LAST}
            hrefOf={walk.hrefOf}
            onLeave={onLeave}
          />
        )}
        {problem}
      </div>
    )
  }
  return (
    <div className={`${STRIP} justify-between`}>
      <Neighbour
        stop={position.previous}
        side="previous"
        edge={START}
        hrefOf={walk.hrefOf}
        onLeave={onLeave}
      />
      <span className="text-muted-foreground">
        {back}
        {` · ${String(position.index + 1)} of ${String(position.total)} families`}
      </span>
      <Neighbour
        stop={position.next}
        side="next"
        edge={walk.problem?.kind === 'order' ? END : LAST}
        hrefOf={walk.hrefOf}
        onLeave={onLeave}
      />
      {problem}
    </div>
  )
}
