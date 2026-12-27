/**
 * GeoAnalysis - Geographic breakdown of registration data.
 *
 * One season is a map and, beside it, a ranking: the switch over the ranking picks cities, schools,
 * synagogues or regions and carries their counts, so no box repeats them (owner, 2026-12-26, look
 * review 4: "The list says it"). The tick boxes on the title's line choose what the map draws.
 *
 * A comparison has no map: its tick boxes choose which GeoComparisonDetailList tables show.
 */

import { CompareBasisLine } from './CompareBasisLine'
import { useState, useMemo, useCallback } from 'react'
import { Globe } from 'lucide-react'
import { PageTitle } from '../../../kit/PageTitle'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { usePickedParts } from '../../../hooks/usePickedParts'
import { useAddedIn } from '../../../hooks/useAddedIn'
import { useDrilldown } from '../../../hooks/useDrilldown'
import {
  GeoMap,
  GeoRanking,
  GeoLayerToggles,
  GeoComparisonDetailList,
  type GeoCategoryExtended,
  type GeoDataItem,
  type GeoMapLayer,
} from '../../../components/metrics/geo'
import { GEO_CATEGORIES } from '../../../components/metrics/geo/geoCategory'
import { useGeoOverrideCoords } from '../../../hooks/useGeoOverrideCoords'
import { failedRefresh } from '../../../utils/failedRefresh'
import { QueryGuard } from '../../../kit/QueryGuard'
import { DefinitionNotes } from '../../../kit/DefinitionNotes'
import { describeGeoCompareBasis, samePointUnavailable } from './overviewCompareBasis'
import { aggregateCityCountsByRegion, REGION_DISPLAY_NAMES } from '../../../utils/regionUtils'
import { EmptyPanel } from '../../../kit/States'
import { noProgramIn } from '../../../utils/noProgramIn'

/** Default status filter for enrolled campers */
const DEFAULT_STATUS_FILTER = ['enrolled']

/** The map's height in pixels, and the ranking's beside it */
const MAP_HEIGHT = 600

export default function GeoAnalysis() {
  const { currentYear } = useCurrentYear()
  const { data: overrideCoords } = useGeoOverrideCoords(currentYear)
  const [activeLayers, setActiveLayers] = useState<Set<GeoCategoryExtended>>(
    new Set(['city', 'school', 'synagogue', 'region'])
  )
  const [showRegions, setShowRegions] = useState(true)
  const [selectedItem, setSelectedItem] = useState<string | null>(null)
  // What the ranking lists; until staff pick, the first category with any place
  const [pickedCategory, setPickedCategory] = useState<GeoCategoryExtended | null>(null)
  const [expandedCategories, setExpandedCategories] = useState<Set<GeoCategoryExtended>>(new Set())

  // Get session filter from context (unified selector is in MetricsTypeTabs)
  const { selectedSessionCmId, activeSessionTypes, compareYear, durationParam, filterOptions } =
    useMetricsSession()

  // A picked session that runs in parts (a split) counts every part, as on Overview and Today
  const allParts = selectedSessionCmId === null ? {} : { allParts: true }
  const pickedParts = usePickedParts()

  // Drilldown hook for modal functionality
  const { setFilter, drilldownModal } = useDrilldown({
    year: currentYear,
    sessionCmId: selectedSessionCmId ?? undefined,
    sessionTypes: [...activeSessionTypes],
    statusFilter: DEFAULT_STATUS_FILTER,
    duration: durationParam,
    ...allParts,
    countedTogether: pickedParts ?? undefined,
  })

  // Fetch registration data with geographic breakdowns + optional comparison
  // PM-8 A: the compare year is read at the same registration day while this season is live, at its
  // final after (Overview's rule and grammar)
  const { primary, comparison } = useComparisonRegistrationData(
    currentYear,
    compareYear,
    { ...filterOptions, ...allParts, statuses: 'enrolled' },
    { samePoint: true }
  )
  const { data, isLoading, error, refetch, isPlaceholderData } = primary
  const beside = failedRefresh(comparison)
  // MG-8: a season whose registration dates can't be used has no comparison, never a quiet final
  const { line: unavailableLine, comparison: compData } = samePointUnavailable(
    currentYear,
    comparison?.data,
    { duration: durationParam, primary: data, compareYear }
  )
  const compareBasis = describeGeoCompareBasis(compareYear, compData)
  const addedIn = useAddedIn(compData)
  // The compare query keeps its previous result too, so a new compare year gets the busy cue
  // as well: its label must not sit over the last compare year's numbers (D-UNCOVERED, #3207).
  // A compare year read for the first time has no last result: this season's page waits, dimmed.
  const busy =
    isPlaceholderData || comparison?.isPlaceholderData === true || comparison?.isLoading === true
  const busyYear = isPlaceholderData || compareYear === null ? currentYear : compareYear

  // Transform data for display
  const geoData = useMemo(() => {
    if (!data) {
      return {
        city: [] as GeoDataItem[],
        school: [] as GeoDataItem[],
        synagogue: [] as GeoDataItem[],
        region: [] as GeoDataItem[],
      }
    }

    const sortByCount = (a: GeoDataItem, b: GeoDataItem) => b.count - a.count

    const regionData = aggregateCityCountsByRegion(data.by_city ?? []).map((r) => ({
      name: REGION_DISPLAY_NAMES[r.region] ?? r.region,
      count: r.count,
      percentage: r.percentage,
    }))

    return {
      city: (data.by_city ?? [])
        .map((c) => ({
          name: c.city,
          count: c.count,
          percentage: c.percentage,
        }))
        .sort(sortByCount),
      school: (data.by_school ?? [])
        .map((s) => ({
          name: s.school,
          count: s.count,
          percentage: s.percentage,
        }))
        .sort(sortByCount),
      synagogue: (data.by_synagogue ?? [])
        .map((s) => ({
          name: s.synagogue,
          count: s.count,
          percentage: s.percentage,
        }))
        .sort(sortByCount),
      region: regionData,
    }
  }, [data])

  // Build comparison geo data
  const compGeoData = useMemo(() => {
    if (!compData) return null
    const sortByCount = (a: GeoDataItem, b: GeoDataItem) => b.count - a.count
    const regionData = aggregateCityCountsByRegion(compData.by_city ?? []).map((r) => ({
      name: REGION_DISPLAY_NAMES[r.region] ?? r.region,
      count: r.count,
      percentage: r.percentage,
    }))
    return {
      city: (compData.by_city ?? [])
        .map((c) => ({ name: c.city, count: c.count, percentage: c.percentage }))
        .sort(sortByCount),
      school: (compData.by_school ?? [])
        .map((s) => ({ name: s.school, count: s.count, percentage: s.percentage }))
        .sort(sortByCount),
      synagogue: (compData.by_synagogue ?? [])
        .map((s) => ({ name: s.synagogue, count: s.count, percentage: s.percentage }))
        .sort(sortByCount),
      region: regionData,
    }
  }, [compData])

  // With no comparison to show (MG-8) the page reads as one year: the map stays
  const comparing = compareYear !== null && compGeoData !== null
  const anyData =
    geoData.city.length > 0 || geoData.school.length > 0 || geoData.synagogue.length > 0
  // Another year never read fails the page and is named: this season alone would pass for the comparison. A later
  // refresh of either season that fails keeps the page under QueryGuard's one line.
  const unreadYear =
    !isLoading && (data || !error) && !comparison?.data ? (comparison?.error ?? null) : null
  const category = pickedCategory ?? GEO_CATEGORIES.find((c) => geoData[c].length > 0) ?? 'city'

  // Compute visible categories for row-pair expand sync
  const visibleCategories = useMemo(
    () => GEO_CATEGORIES.filter((cat) => activeLayers.has(cat) && geoData[cat].length > 0),
    [activeLayers, geoData]
  )

  // Find row partner (items at index 0,1 share row 1; items at 2,3 share row 2)
  const getRowPartner = useCallback(
    (cat: GeoCategoryExtended): GeoCategoryExtended | undefined => {
      const idx = visibleCategories.indexOf(cat)
      if (idx === -1) return undefined
      const partnerIdx = idx % 2 === 0 ? idx + 1 : idx - 1
      return visibleCategories[partnerIdx]
    },
    [visibleCategories]
  )

  const handleDetailToggle = useCallback(
    (category: GeoCategoryExtended) => {
      setExpandedCategories((prev) => {
        const next = new Set(prev)
        const partner = getRowPartner(category)
        const isOpening = !prev.has(category)
        if (isOpening) {
          next.add(category)
          if (partner) next.add(partner)
        } else {
          next.delete(category)
          if (partner) next.delete(partner)
        }
        return next
      })
    },
    [getRowPartner]
  )

  // Toggle a data layer on/off
  const handleToggleLayer = useCallback((category: GeoCategoryExtended) => {
    setActiveLayers((prev) => {
      const next = new Set(prev)
      if (next.has(category)) {
        next.delete(category)
      } else {
        next.add(category)
      }
      return next
    })
  }, [])

  // Handle marker/row click
  const handleItemClick = (name: string) => {
    setSelectedItem((prev) => (prev === name ? null : name))
  }

  const layerToggles = (
    <div data-tour="reg-geo-layers" data-app-chrome>
      <GeoLayerToggles
        activeLayers={activeLayers}
        onToggleLayer={handleToggleLayer}
        {...(comparing && {
          counts: {
            city: geoData.city.length,
            school: geoData.school.length,
            synagogue: geoData.synagogue.length,
            region: geoData.region.length,
          },
        })}
        showRegions={showRegions}
        onToggleRegions={() => setShowRegions((v) => !v)}
      />
    </div>
  )

  const compareBasisLine = (
    <CompareBasisLine
      basis={compareBasis}
      unavailableLine={unavailableLine}
      addedIn={addedIn}
      year={currentYear}
      compareYear={compareYear}
    />
  )

  return (
    <div className="space-y-3">
      {/* Beside one season's map the tick boxes hold no count, so they sit out here, clear of the busy cue */}
      <PageTitle
        variant="geo"
        icon={Globe}
        title="Where campers come from"
        action={anyData && !comparing && !isLoading && !unreadYear && layerToggles}
      />

      <QueryGuard
        onRetry={() => {
          if (error || unreadYear) void refetch()
          if (unreadYear) void comparison?.refetch()
          beside.retry()
        }}
        isPlaceholderData={busy}
        loadingLabel={String(busyYear)}
        isLoading={isLoading}
        error={unreadYear ?? error ?? beside.error}
        data={unreadYear ? undefined : data}
        label={unreadYear ? `${String(compareYear)} geographic` : 'geographic'}
      >
        {(_queryData) => {
          if (!anyData) {
            return (
              <EmptyPanel
                icon={Globe}
                title="No Geographic Data"
                detail={
                  data?.length_not_run && durationParam ? (
                    <>{noProgramIn(durationParam, currentYear, data.length_teens_only)}.</>
                  ) : (
                    <>Geographic breakdown data is not yet available for {currentYear}.</>
                  )
                }
                note="Make sure person records have school and address information populated."
              />
            )
          }

          if (!comparing) {
            return (
              <div className="space-y-3">
                {compareBasisLine}
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_404px]">
                  <div data-tour="reg-geo-map" className="min-w-0">
                    <GeoMap
                      layers={(['city', 'school', 'synagogue'] as const)
                        .filter((cat) => activeLayers.has(cat) && geoData[cat].length > 0)
                        .map((cat): GeoMapLayer => ({ category: cat, data: geoData[cat] }))}
                      selectedItem={selectedItem}
                      onMarkerClick={handleItemClick}
                      onDrilldown={setFilter}
                      height={MAP_HEIGHT}
                      showRegions={showRegions}
                      overrideCoords={overrideCoords}
                    />
                  </div>
                  <div data-tour="reg-geo-details" className="min-w-0">
                    <GeoRanking
                      data={geoData}
                      year={currentYear}
                      category={category}
                      onCategory={setPickedCategory}
                      selectedItem={selectedItem}
                      onItemClick={handleItemClick}
                      onDrilldown={setFilter}
                      mapHeight={MAP_HEIGHT}
                    />
                  </div>
                </div>
              </div>
            )
          }

          return (
            <div className="space-y-6">
              {compareBasisLine}

              {layerToggles}

              <div data-tour="reg-geo-map" className="card-lodge p-6 text-center">
                <p className="text-muted-foreground text-sm">
                  Map view is available in single-year mode. Showing comparison tables below.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-tour="reg-geo-details">
                {GEO_CATEGORIES.filter(
                  (cat) =>
                    activeLayers.has(cat) &&
                    (geoData[cat].length > 0 || compGeoData[cat].length > 0)
                ).map((cat) => (
                  <GeoComparisonDetailList
                    key={cat}
                    category={cat}
                    primaryData={geoData[cat]}
                    compareData={compGeoData[cat]}
                    primaryYear={currentYear}
                    compareYear={compareYear}
                    isOpen={expandedCategories.has(cat)}
                    onToggle={() => handleDetailToggle(cat)}
                  />
                ))}
              </div>

              {compareBasis && compareBasis.notes.length > 0 && (
                <DefinitionNotes notes={compareBasis.notes} />
              )}
            </div>
          )
        }}
      </QueryGuard>

      {/* Drilldown Modal */}
      {drilldownModal}
    </div>
  )
}
