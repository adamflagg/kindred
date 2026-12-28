/**
 * MergeDialog -- Dialog for merging one canonical into another.
 *
 * Lets the user search for a target canonical and merge the source into it.
 * The merge counts from the season before `year` on (`saves_for` in api/services/geo_saved_names.py).
 */

import { KIT_BTN, KIT_BTN2 } from '../../../kit/tokens'
import { useState, useCallback, useMemo } from 'react'
import { Search, MapPin } from 'lucide-react'
import { Chip } from '../../../kit/Chip'
import { LoadError } from '../../../kit/QueryGuard'
import { StateLine } from '../../../kit/States'
import { Modal } from '../../../kit/Modal'
import { Checkbox } from '../../../kit/Checkbox'
import { SearchPickList, SearchPickRow } from '../../../kit/SearchPanel'
import { useAllCanonicals, useMergeCanonical } from '../../../hooks/useGeoData'
import { sourceLabel, geoSourceTone, formatLocation, type GeoCategory } from '../geoConstants'
import type { CanonicalEntry } from '../../../services/geoService'
import { KIT_FIELD_GLYPH, KIT_FIELD_SEARCH } from '../../../kit/tokens'

interface MergeDialogProps {
  open: boolean
  onClose: () => void
  sourceCanonical: string
  category: GeoCategory
  year: number
  /** "Active enrollees only": whose campers the numbers count. */
  activeOnly?: boolean
}

export function MergeDialog({
  open,
  onClose,
  sourceCanonical,
  category,
  year,
  activeOnly = true,
}: MergeDialogProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedEntry, setSelectedEntry] = useState<CanonicalEntry | null>(null)
  const [searchAll, setSearchAll] = useState(false)

  const {
    data: allCanonicals,
    isLoading,
    isLoadingError,
    error,
    refetch,
  } = useAllCanonicals(category, year, !searchAll, activeOnly)
  const mergeMutation = useMergeCanonical(category, year)

  // Client-side filtering: exclude the source canonical and filter by query
  const filteredResults = useMemo(() => {
    const results = allCanonicals?.results ?? []
    const withoutSource = results.filter((entry) => entry.canonical_name !== sourceCanonical)
    const q = searchQuery.trim().toLowerCase()

    // In search-all mode, require 3+ characters before showing results
    if (searchAll && q.length < 3) return []

    if (!q) return withoutSource
    return withoutSource.filter(
      (entry) =>
        entry.canonical_name.toLowerCase().includes(q) ||
        entry.city.toLowerCase().includes(q) ||
        entry.state.toLowerCase().includes(q)
    )
  }, [allCanonicals, searchQuery, sourceCanonical, searchAll])

  const resetForm = useCallback(() => {
    setSearchQuery('')
    setSelectedEntry(null)
    setSearchAll(false)
  }, [])

  const handleClose = useCallback(() => {
    resetForm()
    onClose()
  }, [resetForm, onClose])

  const handleSelectCanonical = useCallback((entry: CanonicalEntry) => {
    setSelectedEntry(entry)
  }, [])

  const handleMerge = useCallback(async () => {
    if (!selectedEntry) return
    try {
      await mergeMutation.mutateAsync({
        canonicalName: sourceCanonical,
        target: selectedEntry.canonical_name,
      })
    } catch {
      return // `useMergeCanonical` said so; the box stays open with the target picked.
    }
    handleClose()
  }, [sourceCanonical, selectedEntry, mergeMutation, handleClose])

  return (
    <Modal isOpen={open} onClose={handleClose} title={`Merge: ${sourceCanonical}`} size="md">
      <div className="space-y-4">
        {/* Description */}
        <p className="text-muted-foreground text-sm">
          {`Everyone counted as “${sourceCanonical}” will count as the name you pick, from ${year} on, and in ${year - 1} while that season is still synced.`}
        </p>

        {/* Search input */}
        <div className="relative">
          <Search className={KIT_FIELD_GLYPH} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setSelectedEntry(null)
            }}
            placeholder="Search canonicals..."
            className={`${KIT_FIELD_SEARCH} w-full`}
            // Deliberate: this dialog's entire purpose is searching for a merge target, so
            // taking focus on open lets the user start typing immediately.
          />
        </div>

        {/* Search all toggle */}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            look="lodge"
            checked={searchAll}
            onChange={(e) => {
              setSearchAll(e.target.checked)
              setSelectedEntry(null)
            }}
            aria-label="Search all"
          />
          <span className="text-muted-foreground">Search all</span>
        </label>

        {/* Results list */}
        {filteredResults.length > 0 && (
          <SearchPickList>
            {filteredResults.map((entry) => {
              const isSelected = selectedEntry
                ? selectedEntry.canonical_name === entry.canonical_name &&
                  selectedEntry.city === entry.city &&
                  selectedEntry.state === entry.state
                : false
              return (
                <SearchPickRow
                  key={`${entry.canonical_name}-${entry.city}-${entry.state}`}
                  picked={isSelected}
                  onClick={() => handleSelectCanonical(entry)}
                  disabled={mergeMutation.isPending}
                >
                  <MapPin className="text-forest-600 dark:text-forest-400 h-4 w-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-foreground font-medium">{entry.canonical_name}</div>
                    {(entry.city || entry.state || entry.country) && (
                      <div className="text-muted-foreground text-xs">
                        {formatLocation(
                          entry.city,
                          entry.state,
                          entry.country,
                          entry.canonical_name
                        )}
                      </div>
                    )}
                  </div>
                  <Chip shape="pill" tone={geoSourceTone(entry.source)}>
                    {sourceLabel(entry.source)}
                  </Chip>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                    {entry.camper_count}
                  </span>
                </SearchPickRow>
              )
            })}
          </SearchPickList>
        )}

        {isLoading && <StateLine className="px-2">Loading entries...</StateLine>}
        {isLoadingError && (
          <LoadError label="entry" error={error} onRetry={() => void refetch()} frame={false} />
        )}

        {allCanonicals &&
          filteredResults.length === 0 &&
          searchAll &&
          searchQuery.trim().length > 0 &&
          searchQuery.trim().length < 3 && (
            <StateLine className="px-2">Type 3+ characters to search all entries.</StateLine>
          )}

        {allCanonicals &&
          filteredResults.length === 0 &&
          (!searchAll || searchQuery.trim().length >= 3) &&
          searchQuery.trim() && <StateLine className="px-2">No matching entries found.</StateLine>}

        {/* Cancel + Merge */}
        <div className="border-border flex items-center justify-end gap-3 border-t pt-3">
          <button className={KIT_BTN2} onClick={handleClose}>
            Cancel
          </button>
          <button
            className={KIT_BTN}
            onClick={() => void handleMerge()}
            disabled={!selectedEntry || mergeMutation.isPending}
          >
            {mergeMutation.isPending ? 'Merging...' : 'Merge'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default MergeDialog
