/**
 * The names that need staff, open: first the ones that match nothing yet, then the known ones with no spot on the map.
 * The bar over them (GeoProgress) has their counts.
 */
import { useMemo, type Ref } from 'react'
import { CheckCircle, MapPin } from 'lucide-react'
import { StateLine } from '../../../kit/States'
import { KIT_CARD_HEADING, KIT_LINK_SM } from '../../../kit/tokens'
import type { GapItem, GapsResponse } from '../../../services/geoService'
import { formatCount } from '../../../utils/numberFormat'
import type { GeoCategory } from '../geoConstants'

type GapType = 'non_canonical_grouped' | 'non_canonical_ungrouped' | 'canonical_no_coords'

interface TypedGap extends GapItem {
  type: GapType
}

const typed = (items: GapItem[], type: GapType): TypedGap[] =>
  items.map((item) => ({ ...item, type }))

function statesOf(item: GapItem): string {
  return Object.entries(item.state_distribution)
    .sort(([, a], [, b]) => b - a)
    .map(([state, count]) => `${state} ${formatCount(count)}`)
    .join(', ')
}

function GapRows({
  items,
  unit,
  action,
  onPick,
}: {
  items: TypedGap[]
  unit: string
  action: string
  onPick: (name: string, type: GapType) => void
}) {
  return (
    <ul>
      {items.map((item) => (
        <li
          key={item.name}
          className="border-border/60 hover:bg-muted/60 flex min-h-9 items-center gap-3 border-b px-1.5 py-1.5 text-sm"
        >
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
            <span data-testid="gap-name" className="font-medium [overflow-wrap:anywhere]">
              {item.name}
            </span>
            {item.type === 'non_canonical_grouped' && (
              <span className="text-muted-foreground text-xs">several spellings</span>
            )}
          </span>
          <span className="text-muted-foreground max-w-[40%] text-right text-xs tabular-nums">
            {statesOf(item)}
          </span>
          <span className="text-muted-foreground w-20 shrink-0 text-right text-xs tabular-nums">
            {formatCount(item.count)} {item.count === 1 ? unit : `${unit}s`}
          </span>
          <button
            type="button"
            onClick={() => onPick(item.name, item.type)}
            className={`${KIT_LINK_SM} w-11 shrink-0 cursor-pointer text-right`}
          >
            {action}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function GeoGapLists({
  gaps,
  category,
  activeOnly,
  filling,
  onResolve,
  onFillAll,
  unmappedRef,
}: {
  gaps: GapsResponse
  category: GeoCategory
  /** Only campers enrolled now. Otherwise every sign-up of the season is in, a camper once per session. */
  activeOnly: boolean
  /** The known names are being given their spots right now. */
  filling: boolean
  onResolve: (name: string, type: string) => void
  onFillAll: () => void
  unmappedRef?: Ref<HTMLElement>
}) {
  const unit = activeOnly ? 'camper' : 'sign-up'
  const open = useMemo(
    () =>
      [
        ...typed(gaps.non_canonical_grouped, 'non_canonical_grouped'),
        ...typed(gaps.non_canonical_ungrouped, 'non_canonical_ungrouped'),
      ].sort((a, b) => b.count - a.count),
    [gaps]
  )
  const unmapped = typed(gaps.canonical_no_coords, 'canonical_no_coords')

  return (
    <>
      <section data-testid="names-to-match">
        {open.length > 0 ? (
          <GapRows items={open} unit={unit} action="Resolve" onPick={onResolve} />
        ) : gaps.matched > 0 ? (
          <p className="flex items-center gap-2 px-1.5 py-1 text-sm text-emerald-700 dark:text-emerald-300">
            <CheckCircle className="h-4 w-4" />
            Every {category} name is matched
          </p>
        ) : (
          <StateLine className="px-1.5 py-1">No {category} names to match</StateLine>
        )}
      </section>
      {unmapped.length > 0 && (
        <section ref={unmappedRef} data-testid="not-on-the-map">
          <div className="mb-1 flex items-center px-1.5">
            <h3 className={`${KIT_CARD_HEADING} text-foreground`}>Not on the map yet</h3>
            <button
              type="button"
              onClick={onFillAll}
              disabled={filling}
              className={`${KIT_LINK_SM} ml-auto inline-flex cursor-pointer items-center gap-1 disabled:cursor-not-allowed disabled:opacity-45`}
            >
              <MapPin className="h-3 w-3" />
              {filling ? 'Filling...' : 'Fill them all in'}
            </button>
          </div>
          <GapRows items={unmapped} unit={unit} action="Add" onPick={onResolve} />
        </section>
      )}
    </>
  )
}
