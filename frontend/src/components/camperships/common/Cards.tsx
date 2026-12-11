import { RED_STRIPES, STRIPES, SWATCH, TRACK } from '../../../kit/kitStyles'

export interface MeterSegment {
  readonly tone: 'r1' | 'r2' | 'r3' | 'over'
  /** % of the track. */
  readonly left: number
  readonly width: number
}

/** A meter (mock `.cf-meter`): committed against allocated, one fill per round, amber stripes past 100%. */
export function AidMeter({
  segments,
  title,
}: {
  readonly segments: readonly MeterSegment[]
  readonly title?: string | undefined
}) {
  return (
    <span
      title={title}
      className={`relative block h-2.5 min-w-0 overflow-hidden rounded-full ${TRACK}`}
    >
      {segments.map((s) => (
        <i
          key={`${s.tone}-${String(s.left)}`}
          className={`absolute inset-y-0 ${s.tone === 'over' ? STRIPES : SWATCH[s.tone]}`}
          style={{ left: `${String(s.left)}%`, width: `${String(s.width)}%` }}
        />
      ))}
    </span>
  )
}

export interface ShareSegment {
  readonly key: string
  /** Flex-grow: the part's share. */
  readonly grow: number
  /** The fill, 0 to 100 of its own segment. */
  readonly fill: number
  /** Amber stripes at the end, 0 to 100 of its own segment. */
  readonly over: number
  /** `red`: the season's overage segment past its total. */
  readonly tone: 'p0' | 'p1' | 'p2' | 'red'
  readonly title?: string | undefined
}

/** The shares bar (mock `.cf-sbar`): one segment per part, grown by its share; amber stripes past 100%. */
export function AidShareBar({ segments }: { readonly segments: readonly ShareSegment[] }) {
  return (
    <div className="flex h-2.5 gap-[3px]">
      {segments.map((s) => (
        <span
          key={s.key}
          title={s.title}
          className={`relative min-w-1.5 overflow-hidden rounded-full ${TRACK}`}
          style={{ flex: `${String(s.grow)} 1 0` }}
        >
          <i
            className={`absolute inset-y-0 left-0 ${s.tone === 'red' ? RED_STRIPES : SWATCH[s.tone]}`}
            style={{ width: `${String(Math.min(s.fill, 100))}%` }}
          />
          {s.over > 0 && (
            <i
              className={`absolute inset-y-0 right-0 ${STRIPES}`}
              style={{ width: `${String(Math.min(s.over, 100))}%` }}
            />
          )}
        </span>
      ))}
    </div>
  )
}
