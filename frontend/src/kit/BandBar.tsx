import type { ReactNode } from 'react'

/**
 * Who pays a whole, as one bar along the foot of a page's green band, with every figure in words under it (owner,
 * 2026-12-26, look review 4: "Draw it"). Each part is as wide as its amount; a small one keeps a smallest width, so it
 * never vanishes. The page computes and words every figure. A figure belongs under the bar even when it has no part on
 * it: "$0" and "—" are answers too. With nothing to size, only the figures are drawn.
 */

/** `aid` is an outlined pale green until it is done (posted), then solid; `open` is dashed, for a part nobody has settled yet. */
export type BandBarTone = 'aid' | 'aidDone' | 'grants' | 'family' | 'open'

export interface BandBarPart {
  readonly key: string
  /** Its amount. 0 draws no piece, except for an `open` part, which still waits. */
  readonly size: number
  readonly tone: Exclude<BandBarTone, 'aidDone'>
  /** How much of `size` is done, drawn brighter from the left. */
  readonly done?: number
}

export interface BandBarFigure {
  readonly key: string
  /** The colour of its part. A figure that is the whole has none. */
  readonly tone?: BandBarTone
  readonly value: string
  /** The figure people look for: amber instead of white. */
  readonly answer?: boolean
  readonly label: ReactNode
  /** At the right end of the line: the whole itself. */
  readonly end?: boolean
}

// The band is the same green in both themes, so each colour is too.
const FILL: Readonly<Record<BandBarTone, string>> = {
  aid: 'border border-forest-300/70 bg-forest-400/40 dark:border-forest-300/70 dark:bg-forest-400/40',
  aidDone: 'bg-forest-300 dark:bg-forest-300',
  grants: 'bg-sky-300/80 dark:bg-sky-300/80',
  family: 'bg-amber-300 dark:bg-amber-300',
  open: 'border border-dashed border-white/50',
}

export function BandBar({
  parts,
  figures,
  notes = [],
}: {
  readonly parts: readonly BandBarPart[]
  readonly figures: readonly BandBarFigure[]
  /** A line each under the figures. */
  readonly notes?: readonly string[]
}) {
  const drawn = parts.filter((part) => part.size > 0 || part.tone === 'open')
  return (
    <div>
      {drawn.length > 0 && (
        <div data-testid="band-bar" className="mb-2 flex h-3.5 gap-[3px]">
          {drawn.map(({ key, size, tone, done = 0 }) => (
            <span
              key={key}
              data-testid="band-bar-part"
              data-key={key}
              className={`min-w-1.5 overflow-hidden rounded-[5px] ${FILL[tone]}`}
              style={{ flexGrow: size, flexShrink: 1, flexBasis: 0 }}
            >
              {done > 0 && (
                <span
                  data-testid="band-bar-done"
                  className={`block h-full min-w-1 ${FILL.aidDone}`}
                  style={{ width: `${String(Math.min(done / size, 1) * 100)}%` }}
                />
              )}
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-baseline gap-x-7 gap-y-1">
        {figures.map((figure) => (
          <span
            key={figure.key}
            data-testid="band-bar-figure"
            data-key={figure.key}
            className={`flex items-baseline gap-1.5 whitespace-nowrap ${figure.end ? 'ml-auto' : ''}`}
          >
            {figure.tone && (
              <i
                data-testid="band-bar-swatch"
                className={`size-2.5 self-center rounded-[3px] ${FILL[figure.tone]}`}
              />
            )}
            <b
              className={`font-display text-xl tabular-nums ${figure.answer ? 'text-amber-300 dark:text-amber-300' : 'text-white'}`}
            >
              {figure.value}
            </b>{' '}
            <span className="text-forest-100 text-sm">{figure.label}</span>
          </span>
        ))}
      </div>
      {notes.map((note) => (
        <p key={note} className="text-forest-200 mt-0.5 text-xs">
          {note}
        </p>
      ))}
    </div>
  )
}
