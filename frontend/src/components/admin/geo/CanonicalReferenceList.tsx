/**
 * CanonicalReferenceList -- Searchable, sortable list of canonical entries.
 *
 * Replaces the old CanonicalBrowser with a compact row layout, sort toggle,
 * lazy-loaded source variants, and [Fix] buttons for fuzzy matches.
 */
import { useState, useMemo } from 'react'
import {
  Search,
  Compass,
  ArrowDownWideNarrow,
  ArrowDownAZ,
  Wrench,
  Check,
  X,
  GitMerge,
} from 'lucide-react'
import { Chip } from '../../../kit/Chip'
import { FailedLine } from '../../../kit/QueryGuard'
import { EmptyPanel, ErrorPanel, LoadingBlock } from '../../../kit/States'
import { Segmented } from '../../../kit/Segmented'
import { ToolbarSearch } from '../../../kit/ToolbarSearch'
import { useAllCanonicals, useCanonicalSources } from '../../../hooks/useGeoData'
import type { CanonicalEntry, SourcesResponse } from '../../../services/geoService'
import { sourceLabel, geoSourceTone, formatLocation, type GeoCategory } from '../geoConstants'
import { KIT_BTN, KIT_BTN_DANGER2, KIT_GLYPH_BTN, KIT_LINK_SM } from '../../../kit/tokens'

export interface CanonicalReferenceListProps {
  category: GeoCategory
  year: number
  /** "Active enrollees only": whose campers the numbers count. */
  activeOnly?: boolean
  onReassignSource: (originalValue: string) => void
  onApprove?: (entry: CanonicalEntry) => void
  onReject?: (entry: CanonicalEntry) => void
  onMerge?: (entry: CanonicalEntry) => void
  approvePending?: boolean | undefined
  rejectPending?: boolean | undefined
}

type SortMode = 'popular' | 'alpha'

export function CanonicalReferenceList({
  category,
  year,
  activeOnly = true,
  onReassignSource,
  onApprove,
  onReject,
  onMerge,
  approvePending,
  rejectPending,
}: CanonicalReferenceListProps) {
  const [searchInput, setSearchInput] = useState('')
  const [sortMode, setSortMode] = useState<SortMode>('popular')
  const [expandedName, setExpandedName] = useState<string | null>(null)

  const { data, isLoading, isError, refetch } = useAllCanonicals(category, year, true, activeOnly)

  // Client-side filter + sort
  const results = useMemo(() => {
    const all = data?.results ?? []
    const q = searchInput.trim().toLowerCase()

    const filtered = q
      ? all.filter(
          (entry) =>
            entry.canonical_name.toLowerCase().includes(q) ||
            entry.city.toLowerCase().includes(q) ||
            entry.state.toLowerCase().includes(q)
        )
      : all

    const sorted = [...filtered]
    if (sortMode === 'popular') {
      sorted.sort((a, b) => b.camper_count - a.camper_count)
    } else {
      sorted.sort((a, b) => a.canonical_name.localeCompare(b.canonical_name))
    }

    return sorted
  }, [data, searchInput, sortMode])

  function handleToggleExpand(name: string) {
    setExpandedName((prev) => (prev === name ? null : name))
  }

  const hasData = (data?.results ?? []).length > 0

  return (
    <div className="space-y-3">
      {/* Header -- shown when there is data or loading */}
      {(hasData || isLoading) && (
        <div className="bg-forest-500/8 border-forest-500/20 flex items-center gap-2 rounded-xl border px-3 py-2.5">
          <Compass className="text-forest-500 h-4 w-4" />
          <span className="text-foreground text-sm font-medium">Canonical Entries</span>
          {data?.results && (
            <Chip shape="pill" tone="ok">
              {data.results.length}
            </Chip>
          )}
          <div className="flex-1" />
          {/* Sort toggle */}
          <Segmented
            label="Sort"
            value={sortMode}
            options={[
              { value: 'popular', label: 'Popular', icon: ArrowDownWideNarrow },
              { value: 'alpha', label: 'A-Z', icon: ArrowDownAZ },
            ]}
            onChange={setSortMode}
          />
        </div>
      )}

      {/* Search input -- shown when there is data */}
      {hasData && (
        <ToolbarSearch
          variant="canonical"
          type="search"
          placeholder="Search entries..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          glyph={
            searchInput ? (
              <Search className="text-forest-500 dark:text-forest-400 h-4 w-4" />
            ) : (
              <Compass className="h-4 w-4 text-stone-400 dark:text-stone-500" />
            )
          }
        />
      )}

      {isError && data && <FailedLine className="" onRetry={() => void refetch()} />}

      {/* Results */}
      {isLoading ? (
        <LoadingBlock>Loading entries...</LoadingBlock>
      ) : isError && !data ? (
        <ErrorPanel
          title="Failed to load entries"
          action={
            <button type="button" className={KIT_BTN} onClick={() => void refetch()}>
              Try again
            </button>
          }
        />
      ) : results.length > 0 ? (
        <div>
          {results.map((entry) => (
            <CanonicalRow
              key={entry.canonical_name}
              entry={entry}
              category={category}
              year={year}
              activeOnly={activeOnly}
              isExpanded={expandedName === entry.canonical_name}
              onToggle={() => handleToggleExpand(entry.canonical_name)}
              onReassignSource={onReassignSource}
              onApprove={onApprove}
              onReject={onReject}
              onMerge={onMerge}
              approvePending={approvePending}
              rejectPending={rejectPending}
            />
          ))}
        </div>
      ) : !hasData ? (
        <EmptyPanel title="No entries for this category" />
      ) : (
        <EmptyPanel title="No results found" />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// CanonicalRow -- single collapsed/expanded row
// ---------------------------------------------------------------------------

interface CanonicalRowProps {
  entry: CanonicalEntry
  category: GeoCategory
  year: number
  activeOnly: boolean
  isExpanded: boolean
  onToggle: () => void
  onReassignSource: (originalValue: string) => void
  onApprove?: ((entry: CanonicalEntry) => void) | undefined
  onReject?: ((entry: CanonicalEntry) => void) | undefined
  onMerge?: ((entry: CanonicalEntry) => void) | undefined
  approvePending?: boolean | undefined
  rejectPending?: boolean | undefined
}

function CanonicalRow({
  entry,
  category,
  year,
  activeOnly,
  isExpanded,
  onToggle,
  onReassignSource,
  onApprove,
  onReject,
  onMerge,
  approvePending,
  rejectPending,
}: CanonicalRowProps) {
  const { data: sourcesData } = useCanonicalSources(
    category,
    entry.canonical_name,
    year,
    isExpanded,
    activeOnly
  )

  const dimmed = entry.camper_count === 0

  return (
    <div
      data-testid="canonical-row"
      className={`border-border/60 border-b ${dimmed ? 'opacity-50' : ''}`}
    >
      {/* Collapsed row — the toggle affordance is a real <button> wrapping the
          name/badges (kindred#2063 pattern), not a click handler on this
          `<div>`. The Merge button is a sibling rather than nested inside it,
          since a <button> can't contain another button. */}
      <div className="hover:bg-muted/50 flex w-full items-center gap-2 transition-colors">
        <button
          type="button"
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2 pr-3 pl-1.5 text-left"
        >
          <span
            data-testid="canonical-name"
            className="text-foreground min-w-0 flex-1 truncate text-sm"
          >
            {entry.canonical_name}
          </span>

          {/* Location badge */}
          {(entry.city || entry.state || entry.country) && (
            <Chip shape="pill" tone="stone">
              <span className={entry.source === 'suggested' ? 'italic' : undefined}>
                {formatLocation(entry.city, entry.state, entry.country, entry.canonical_name) ||
                  entry.state}
              </span>
            </Chip>
          )}

          {/* Source badge */}
          <Chip data-testid="source-badge" shape="pill" tone={geoSourceTone(entry.source)}>
            {sourceLabel(entry.source)}
          </Chip>
        </button>

        {/* Merge button */}
        {onMerge && (
          <button
            type="button"
            className={KIT_GLYPH_BTN}
            onClick={() => {
              onMerge(entry)
            }}
            aria-label="Merge canonical"
          >
            <GitMerge className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Camper count */}
        <span className="text-muted-foreground shrink-0 pr-3 text-xs tabular-nums">
          {entry.camper_count}
        </span>
      </div>

      {/* Expanded: source variants */}
      {isExpanded && sourcesData?.sources && (
        <ExpandedSources
          entry={entry}
          category={category}
          sourcesData={sourcesData}
          onReassignSource={onReassignSource}
          onApprove={onApprove}
          onReject={onReject}
          approvePending={approvePending}
          rejectPending={rejectPending}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// ExpandedSources -- source variant list inside an expanded row
// ---------------------------------------------------------------------------

/**
 * What a family typed is the name it stands under, so there is nothing to take out of it. A saved name
 * ignores capitals. A city's name has its state, which families type in a box of its own.
 */
function isTheNameItself(typed: string, entry: CanonicalEntry, category: GeoCategory): boolean {
  const name = entry.canonical_name.toLowerCase()
  const spelling = typed.trim().toLowerCase()
  return spelling === name || (category === 'city' && spelling === name.replace(/, [a-z]{2}$/, ''))
}

interface ExpandedSourcesProps {
  entry: CanonicalEntry
  category: GeoCategory
  sourcesData: SourcesResponse
  onReassignSource: (originalValue: string) => void
  onApprove?: ((entry: CanonicalEntry) => void) | undefined
  onReject?: ((entry: CanonicalEntry) => void) | undefined
  approvePending?: boolean | undefined
  rejectPending?: boolean | undefined
}

function ExpandedSources({
  entry,
  category,
  sourcesData,
  onReassignSource,
  onApprove,
  onReject,
  approvePending,
  rejectPending,
}: ExpandedSourcesProps) {
  if (!sourcesData.sources.length) return null

  return (
    <div className="border-border border-t px-3 py-2">
      <div className="text-muted-foreground mb-1.5 text-xs font-medium tracking-wide uppercase">
        Source Variants
      </div>
      <div className="space-y-1">
        {sourcesData.sources.map((src) => {
          const canFix = src.confidence < 1 || !isTheNameItself(src.original_value, entry, category)
          return (
            <div
              key={src.original_value}
              className="bg-muted/30 flex items-center gap-2 rounded px-3 py-1.5 text-sm"
            >
              <span className="min-w-0 flex-1 truncate">{src.original_value}</span>
              <span className="shrink-0 font-medium">{src.count}</span>
              <span className="text-muted-foreground shrink-0 text-xs">
                {Math.round(src.confidence * 100)}%
              </span>
              {/* State distribution tags */}
              {Object.keys(src.state_distribution).length > 0 && (
                <span className="ml-1.5 text-xs text-stone-400">
                  {Object.entries(src.state_distribution)
                    .sort(([, a], [, b]) => b - a)
                    .map(([st, ct]) => `${st}\u00a0(${ct})`)
                    .join(' \u00b7 ')}
                </span>
              )}
              {canFix && (
                <button
                  type="button"
                  className={`${KIT_LINK_SM} ml-1 inline-flex shrink-0 items-center gap-1`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onReassignSource(src.original_value)
                  }}
                >
                  <Wrench className="h-3 w-3" />
                  Fix
                </button>
              )}
            </div>
          )
        })}
      </div>

      {/* Approve/Reject for suggested canonicals */}
      {entry.source === 'suggested' && (
        <div className="mt-2 flex items-center gap-2 border-t border-stone-100 pt-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onApprove?.(entry)
            }}
            disabled={approvePending}
            className={KIT_BTN}
            aria-label="Approve suggested canonical"
          >
            <Check className="h-3 w-3" />
            {approvePending ? 'Approving...' : 'Approve'}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onReject?.(entry)
            }}
            disabled={rejectPending}
            className={KIT_BTN_DANGER2}
            aria-label="Reject suggested canonical"
          >
            <X className="h-3 w-3" />
            {rejectPending ? 'Rejecting...' : 'Reject'}
          </button>
          {(entry.city || entry.state || entry.country) && (
            <span className="text-xs text-stone-400 italic">
              Inferred: {formatLocation(entry.city, entry.state, entry.country)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
