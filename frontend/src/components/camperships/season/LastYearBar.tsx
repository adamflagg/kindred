import { SWATCH, TRACK } from '../../../kit/kitStyles'
import { KIT_PMETA } from '../../../kit/tokens'
import { lastYearWords, type LastYearPart } from './lastYearSplit'

/** The thin "last year" bar above a pool's own bar (#3034): reference only, so no amber and no red, and the words sit on its face. */
export function LastYearBar({
  poolKey,
  split,
}: {
  readonly poolKey: string
  readonly split: readonly LastYearPart[]
}) {
  const words = lastYearWords(split)
  let left = 0
  return (
    <div data-testid={`last-year-split-${poolKey}`} className="mb-1">
      <span className={`relative block h-1 min-w-0 overflow-hidden rounded-full ${TRACK}`}>
        {split.map((p) => {
          const at = left
          left += p.pct
          return (
            <i
              key={p.round}
              className={`absolute inset-y-0 ${SWATCH[`r${String(p.round)}` as 'r1' | 'r2' | 'r3']}`}
              style={{ left: `${String(at)}%`, width: `${String(p.pct)}%` }}
            />
          )
        })}
      </span>
      <div className={`${KIT_PMETA} mt-0.5 truncate tabular-nums`}>
        <span>last year</span> · {words}
      </div>
    </div>
  )
}
