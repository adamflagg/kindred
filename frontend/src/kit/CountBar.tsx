import type { ReactNode } from 'react'

import { formatCount } from '../utils/numberFormat'

/**
 * How far along a pile is, as one bar with its counts in words under it (owner, 2026-12-26, look review 4: "Draw it").
 * Each part is as wide as its count; one with only a few in it keeps a smallest width, so it never vanishes. Pass counts
 * that are read: a 0 here is a real zero, and before the first answer (or when it failed) the page draws no bar.
 */

/** `done`: nothing to do. `ask`: waits on a yes or no. `open`: the work itself. */
export type CountBarTone = 'done' | 'ask' | 'open'

export interface CountBarPart {
  readonly key: string
  readonly count: number
  /** The words after the count: "matched". */
  readonly label: string
  readonly tone: CountBarTone
}

const FILL: Readonly<Record<CountBarTone, string>> = {
  done: 'bg-forest-500 dark:bg-forest-400',
  ask: 'bg-amber-400 dark:bg-amber-400/90',
  open: 'bg-red-400 dark:bg-red-400/90',
}

export function CountBar({
  parts,
  aside,
}: {
  readonly parts: readonly CountBarPart[]
  /** Something beside the counts that is not a part of the bar, at the right end of their line. */
  readonly aside?: ReactNode
}) {
  if (parts.every((part) => part.count === 0)) return null
  return (
    <div>
      <div className="flex h-4 gap-[3px]">
        {parts
          .filter((part) => part.count > 0)
          .map((part) => (
            <span
              key={part.key}
              data-testid="count-bar-part"
              className={`min-w-1.5 rounded ${FILL[part.tone]}`}
              style={{ flex: `${String(part.count)} 1 0px` }}
            />
          ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-7 gap-y-1 text-sm">
        {parts.map((part) => (
          <span key={part.key} data-testid="count-bar-key" className="flex items-center gap-1.5">
            <i className={`size-2.5 rounded-[3px] ${FILL[part.tone]}`} />
            <span>
              <b className="tabular-nums">{formatCount(part.count)}</b> {part.label}
            </span>
          </span>
        ))}
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
    </div>
  )
}
