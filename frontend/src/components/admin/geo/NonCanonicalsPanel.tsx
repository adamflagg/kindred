import { useMemo } from 'react'
import { AlertCircle } from 'lucide-react'
import { AlertFold, AlertFoldDone } from '../../../kit/CardSurface'
import type { GapItem } from '../../../services/geoService'

export interface NonCanonicalsPanelProps {
  grouped: GapItem[]
  ungrouped: GapItem[]
  onResolve: (name: string, gapType: string) => void
  isOpen: boolean
  onToggle: () => void
}

interface TaggedGap extends GapItem {
  id: string
  gapType: 'non_canonical_grouped' | 'non_canonical_ungrouped'
}

export function NonCanonicalsPanel({
  grouped,
  ungrouped,
  onResolve,
  isOpen,
  onToggle,
}: NonCanonicalsPanelProps) {
  const merged = useMemo<TaggedGap[]>(() => {
    const items: TaggedGap[] = [
      ...grouped.map((g) => ({ ...g, id: g.name, gapType: 'non_canonical_grouped' as const })),
      ...ungrouped.map((g) => ({ ...g, id: g.name, gapType: 'non_canonical_ungrouped' as const })),
    ]
    return items.sort((a, b) => b.count - a.count)
  }, [grouped, ungrouped])

  const totalCount = merged.length

  if (totalCount === 0) {
    return <AlertFoldDone testId="section-non-canonicals">All resolved</AlertFoldDone>
  }

  return (
    <AlertFold
      tone="red"
      icon={AlertCircle}
      title="Resolve Non-Canonicals"
      count={totalCount}
      open={isOpen}
      onToggle={onToggle}
      testId="section-non-canonicals"
    >
      {merged.map((item) => {
        const isGrouped = item.gapType === 'non_canonical_grouped'
        return (
          <div
            key={item.id}
            className="hover:bg-muted/50 flex items-center gap-2 px-3 py-2 transition-colors"
          >
            <span
              data-testid="gap-indicator"
              className={`h-2 w-2 shrink-0 rounded-full ${isGrouped ? 'bg-red-500' : 'bg-stone-400'}`}
            />
            <span
              data-testid="gap-name"
              className="text-foreground min-w-0 flex-1 truncate text-sm"
            >
              {item.name}
            </span>
            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
              {item.count}
            </span>
            {/* State distribution tags */}
            {Object.keys(item.state_distribution).length > 0 && (
              <span className="text-xs text-stone-400">
                {Object.entries(item.state_distribution)
                  .sort(([, a], [, b]) => b - a)
                  .map(([st, ct]) => `${st}\u00a0(${ct})`)
                  .join(' \u00b7 ')}
              </span>
            )}
            <button
              onClick={() => onResolve(item.name, item.gapType)}
              className="text-forest-700 hover:text-forest-900 dark:text-forest-400 dark:hover:text-forest-200 shrink-0 text-xs font-medium transition-colors"
            >
              Resolve
            </button>
          </div>
        )
      })}
    </AlertFold>
  )
}
