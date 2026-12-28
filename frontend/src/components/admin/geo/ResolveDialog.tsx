/**
 * ResolveDialog — Dialog for resolving geo gaps.
 *
 * Two modes based on gapType:
 *
 * Mode A (gapType !== 'canonical_no_coords'):
 *   Typeahead search over prefetched canonicals (client-side filtering).
 *   Select an existing canonical to map the gap, or create a new canonical entry.
 *
 * Mode B (gapType === 'canonical_no_coords'):
 *   Lat/lng input fields for adding coordinates to an existing canonical.
 */

import { KIT_BTN, KIT_BTN2, KIT_LINK_CELL } from '../../../kit/tokens'
import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { Search, Plus, MapPin } from 'lucide-react'
import { Chip } from '../../../kit/Chip'
import { LoadError } from '../../../kit/QueryGuard'
import { StateLine } from '../../../kit/States'
import { Modal } from '../../../kit/Modal'
import { Checkbox } from '../../../kit/Checkbox'
import { SearchPickList, SearchPickRow } from '../../../kit/SearchPanel'
import { useAllCanonicals, useApproveSuggested, useCreateOverride } from '../../../hooks/useGeoData'
import { sourceLabel, geoSourceTone, formatLocation, type GeoCategory } from '../geoConstants'
import type { OverrideCreateData, CanonicalEntry } from '../../../services/geoService'
import { KIT_FIELD, KIT_FIELD_GLYPH, KIT_FIELD_LABEL, KIT_FIELD_SEARCH } from '../../../kit/tokens'

interface ResolveDialogProps {
  open: boolean
  onClose: () => void
  gapName: string
  gapType: string
  category: GeoCategory
  year: number
  /** "Active enrollees only": the names are listed by how many of those campers have them. */
  activeOnly?: boolean
}

export function ResolveDialog({
  open,
  onClose,
  gapName,
  gapType,
  category,
  year,
  activeOnly = true,
}: ResolveDialogProps) {
  const isCoordMode = gapType === 'canonical_no_coords'

  // Shared state
  const [showCreateForm, setShowCreateForm] = useState(false)
  // Mid-dialog focus, owned HERE and not by ui/Modal: a branch switch mounts
  // its inputs while `isOpen` never changes, so Modal's beforeEnter focus
  // cannot re-fire. The inputs' `autoFocus` used to cover this and was
  // deleted (it broke focus RESTORATION when it fired at open — see
  // ui/Modal's `initialFocusRef` doc). Skipping the first run keeps open-time
  // focus with Modal, where the opener capture ordering is load-bearing.
  const searchInputRef = useRef<HTMLInputElement>(null)
  const createNameRef = useRef<HTMLInputElement>(null)
  const skipBranchFocusRef = useRef(true)
  useEffect(() => {
    if (skipBranchFocusRef.current) {
      skipBranchFocusRef.current = false
      return
    }
    ;(showCreateForm ? createNameRef : searchInputRef).current?.focus()
  }, [showCreateForm])

  // Mode A state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchAll, setSearchAll] = useState(false)
  const [selectedEntry, setSelectedEntry] = useState<CanonicalEntry | null>(null)
  const [newCanonicalName, setNewCanonicalName] = useState('')
  const [newCity, setNewCity] = useState('')
  const [newState, setNewState] = useState('')

  // Mode B state
  const [lat, setLat] = useState('')
  const [lng, setLng] = useState('')

  const {
    data: allCanonicals,
    isLoading,
    isLoadingError,
    error,
    refetch,
  } = useAllCanonicals(category, year, !searchAll, activeOnly)
  const createOverride = useCreateOverride()
  const approve = useApproveSuggested(category, year)
  const isSaving = createOverride.isPending || approve.isPending

  // Client-side filtering of prefetched canonicals
  const filteredResults = useMemo(() => {
    const results = allCanonicals?.results ?? []
    const q = searchQuery.trim().toLowerCase()

    // In search-all mode, require 3+ characters before showing results
    if (searchAll && q.length < 3) return []

    if (!q) return results
    return results.filter(
      (entry) =>
        entry.canonical_name.toLowerCase().includes(q) ||
        entry.city.toLowerCase().includes(q) ||
        entry.state.toLowerCase().includes(q)
    )
  }, [allCanonicals, searchQuery, searchAll])

  const resetForm = useCallback(() => {
    setSearchQuery('')
    setSearchAll(false)
    setSelectedEntry(null)
    setShowCreateForm(false)
    setNewCanonicalName('')
    setNewCity('')
    setNewState('')
    setLat('')
    setLng('')
  }, [])

  const handleClose = useCallback(() => {
    resetForm()
    onClose()
  }, [resetForm, onClose])

  const handleSelectCanonical = useCallback((entry: CanonicalEntry) => {
    setSelectedEntry(entry)
  }, [])

  /** The box closes only on a save. A refused one was reported by its hook, and keeps what was typed. */
  const closeAfter = useCallback(
    async (saving: Promise<unknown>) => {
      try {
        await saving
      } catch {
        return
      }
      handleClose()
    },
    [handleClose]
  )

  const save = useCallback(
    (data: OverrideCreateData) => closeAfter(createOverride.mutateAsync(data)),
    [createOverride, closeAfter]
  )

  /** The name is right as it is. That is what Approve says, so it is saved as one: a name can't be mapped to itself. */
  const keepName = useCallback(() => {
    const own = allCanonicals?.results.find((entry) => entry.canonical_name === gapName)
    return closeAfter(
      approve.mutateAsync({
        canonicalName: gapName,
        ...(own && { city: own.city, state: own.state, country: own.country }),
      })
    )
  }, [allCanonicals, gapName, approve, closeAfter])

  const handleSaveMapping = useCallback(async () => {
    if (!selectedEntry) return
    if (selectedEntry.canonical_name === gapName) return keepName()
    const data: OverrideCreateData = {
      category,
      override_type: 'alias',
      raw_value: gapName,
      canonical_name: selectedEntry.canonical_name,
      year,
    }
    await save(data)
  }, [category, gapName, year, selectedEntry, save, keepName])

  const handleCreateNew = useCallback(async () => {
    if (!newCanonicalName.trim()) return
    if (newCanonicalName.trim() === gapName && !newCity.trim() && !newState.trim())
      return keepName()
    const data: OverrideCreateData = {
      category,
      override_type: 'canonical',
      raw_value: gapName,
      canonical_name: newCanonicalName.trim(),
      ...(newCity.trim() ? { city: newCity.trim() } : {}),
      ...(newState.trim() ? { state: newState.trim() } : {}),
      year,
    }
    await save(data)
  }, [category, gapName, year, newCanonicalName, newCity, newState, save, keepName])

  const handleSaveCoords = useCallback(async () => {
    const latNum = parseFloat(lat)
    const lngNum = parseFloat(lng)
    if (isNaN(latNum) || isNaN(lngNum)) return
    const data: OverrideCreateData = {
      category,
      override_type: 'canonical',
      canonical_name: gapName,
      lat: latNum,
      lng: lngNum,
      year,
    }
    await save(data)
  }, [category, gapName, year, lat, lng, save])

  const title = isCoordMode ? `Add Coordinates: ${gapName}` : `Resolve: ${gapName}`

  const coordsSaveDisabled =
    !lat.trim() || !lng.trim() || isNaN(parseFloat(lat)) || isNaN(parseFloat(lng)) || isSaving

  return (
    <Modal isOpen={open} onClose={handleClose} title={title} size="md">
      {isCoordMode ? (
        /* Mode B: lat/lng input */
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="latitude" className={`${KIT_FIELD_LABEL} mb-1`}>
                Latitude
              </label>
              <input
                id="latitude"
                type="text"
                inputMode="decimal"
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                placeholder="e.g. 37.7749"
                className={`${KIT_FIELD} w-full`}
              />
            </div>
            <div>
              <label htmlFor="longitude" className={`${KIT_FIELD_LABEL} mb-1`}>
                Longitude
              </label>
              <input
                id="longitude"
                type="text"
                inputMode="decimal"
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                placeholder="e.g. -122.4194"
                className={`${KIT_FIELD} w-full`}
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              className={KIT_BTN}
              onClick={() => void handleSaveCoords()}
              disabled={coordsSaveDisabled}
            >
              {isSaving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      ) : !showCreateForm ? (
        /* Mode A: Search + select */
        <div className="space-y-4">
          {/* Search input */}
          <div className="relative">
            <Search className={KIT_FIELD_GLYPH} />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setSelectedEntry(null)
              }}
              placeholder="Search existing entries..."
              className={`${KIT_FIELD_SEARCH} w-full`}
              // Open-time focus lands here via ui/Modal (first focusable in the
              // body); the "Back" return path lands here via the branch-switch
              // effect above.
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
                    disabled={isSaving}
                  >
                    <MapPin className="text-forest-600 dark:text-forest-400 h-4 w-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-foreground font-medium">{entry.canonical_name}</div>
                      {(entry.city || entry.state || entry.country) && (
                        <div className="text-muted-foreground text-xs">
                          {formatLocation(entry.city, entry.state, entry.country)}
                        </div>
                      )}
                    </div>
                    <Chip shape="pill" tone={geoSourceTone(entry.source)}>
                      {sourceLabel(entry.source)}
                    </Chip>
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
            searchQuery.trim() && (
              <StateLine className="px-2">No matching entries found.</StateLine>
            )}

          {/* Save selected + Create new */}
          <div className="border-border flex items-center justify-between border-t pt-3">
            <button
              className={`${KIT_LINK_CELL} inline-flex items-center gap-2`}
              onClick={() => {
                setShowCreateForm(true)
                setNewCanonicalName(gapName)
              }}
            >
              <Plus className="h-4 w-4" />
              Create new
            </button>

            <button
              className={KIT_BTN}
              onClick={() => void handleSaveMapping()}
              disabled={!selectedEntry || isSaving}
            >
              {isSaving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      ) : (
        /* Mode A: Create new canonical form */
        <div className="space-y-4">
          <div>
            <label htmlFor="canonical-name" className={`${KIT_FIELD_LABEL} mb-1`}>
              Name
            </label>
            <input
              ref={createNameRef}
              id="canonical-name"
              type="text"
              value={newCanonicalName}
              onChange={(e) => setNewCanonicalName(e.target.value)}
              className={`${KIT_FIELD} w-full`}
              // This form only appears once the user has chosen "Create new";
              // the branch-switch effect above puts the caret here so they can
              // start typing immediately instead of re-clicking into it.
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="city" className={`${KIT_FIELD_LABEL} mb-1`}>
                City
              </label>
              <input
                id="city"
                type="text"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                className={`${KIT_FIELD} w-full`}
              />
            </div>
            <div>
              <label htmlFor="state" className={`${KIT_FIELD_LABEL} mb-1`}>
                State
              </label>
              <input
                id="state"
                type="text"
                value={newState}
                onChange={(e) => setNewState(e.target.value)}
                className={`${KIT_FIELD} w-full`}
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button className={KIT_BTN2} onClick={() => setShowCreateForm(false)}>
              Back
            </button>
            <button
              className={KIT_BTN}
              onClick={() => void handleCreateNew()}
              disabled={!newCanonicalName.trim() || isSaving}
            >
              {isSaving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}

export default ResolveDialog
