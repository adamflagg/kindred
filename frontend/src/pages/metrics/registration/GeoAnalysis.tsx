/**
 * GeoAnalysis - Geographic breakdown of registration data.
 *
 * Shows city, school, and synagogue distribution simultaneously with
 * layer toggle checkboxes. Cities display on the map; all three categories
 * show in stacked collapsible detail lists below.
 *
 * Supports year-over-year comparison mode: hides map and shows
 * GeoComparisonDetailList tables when compareYear is active.
 */

import { useState, useMemo, useCallback } from 'react'
import { Globe } from 'lucide-react'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useDrilldown } from '../../../hooks/useDrilldown'
import {
  GeoMap,
  GeoSummaryCards,
  GeoDetailList,
  GeoLayerToggles,
  GeoComparisonDetailList,
  type GeoCategoryExtended,
  type GeoDataItem,
  type GeoMapLayer,
} from '../../../components/metrics/geo'
import { useGeoOverrideCoords } from '../../../hooks/useGeoOverrideCoords'
import { MetricsQueryGuard } from '../../../components/metrics/MetricsQueryGuard'
import { DefinitionNotes, DefRef } from '../../../components/camperships/kit/DefinitionNotes'
import { describeGeoCompareBasis, samePointUnavailable } from './overviewCompareBasis'
import { aggregateCityCountsByRegion, REGION_DISPLAY_NAMES } from '../../../utils/regionUtils'

/** Default status filter for enrolled campers */
const DEFAULT_STATUS_FILTER = ['enrolled']

export default function GeoAnalysis() {
  const { currentYear } = useCurrentYear()
  const { data: overrideCoords } = useGeoOverrideCoords(currentYear)
  const [activeLayers, setActiveLayers] = useState<Set<GeoCategoryExtended>>(
    new Set(['city', 'school', 'synagogue', 'region'])
  )
  const [showRegions, setShowRegions] = useState(true)
  const [selectedItem, setSelectedItem] = useState<string | null>(null)
  const [expandedCategories, setExpandedCategories] = useState<Set<GeoCategoryExtended>>(new Set())

  // Get session filter from context (unified selector is in MetricsTypeTabs)
  const {
    selectedSessionCmId,
    activeSessionTypes,
    compareYear,
    isComparing,
    durationParam,
    filterOptions,
  } = useMetricsSession()

  // Drilldown hook for modal functionality
  const { setFilter, DrilldownModal } = useDrilldown({
    year: currentYear,
    sessionCmId: selectedSessionCmId ?? undefined,
    sessionTypes: [...activeSessionTypes],
    statusFilter: DEFAULT_STATUS_FILTER,
    duration: durationParam,
  })

  // Fetch registration data with geographic breakdowns + optional comparison
  // PM-8 A: the compare year is read at the same registration day while this season is live, at its
  // final after (Overview's rule and grammar)
  const { primary, comparison } = useComparisonRegistrationData(
    currentYear,
    compareYear,
    { ...filterOptions, statuses: 'enrolled' },
    { samePoint: true }
  )
  const { data, isLoading, error, refetch, isPlaceholderData } = primary
  // MG-8: a season whose registration dates can't be used has no comparison, never a quiet final
  const { line: unavailableLine, comparison: compData } = samePointUnavailable(
    currentYear,
    comparison?.data
  )
  const compareBasis = describeGeoCompareBasis(compareYear, compData)
  // With no comparison to show (MG-8) the page reads as one year: the map stays
  const comparing = isComparing && unavailableLine === null
  // On the priority date itself the changes wait a day (ruling 9), as on Overview and Cancellations.
  const pending = compareBasis?.pending ?? false
  // The compare query keeps its previous result too, so a new compare year gets the busy cue
  // as well: its label must not sit over the last compare year's numbers (D-UNCOVERED, #3207).
  const busy = isPlaceholderData || comparison?.isPlaceholderData === true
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

  // Get top location across all categories
  const topLocation = useMemo(() => {
    const allItems = [
      ...geoData.city.map((d) => ({ ...d, category: 'city' as const })),
      ...geoData.school.map((d) => ({ ...d, category: 'school' as const })),
      ...geoData.synagogue.map((d) => ({
        ...d,
        category: 'synagogue' as const,
      })),
    ]

    if (allItems.length === 0) return undefined

    return allItems.reduce((max, item) => (item.count > max.count ? item : max))
  }, [geoData])

  // Compute visible categories for row-pair expand sync
  const visibleCategories = useMemo(
    () =>
      (['city', 'school', 'synagogue', 'region'] as const).filter(
        (cat) => activeLayers.has(cat) && geoData[cat].length > 0
      ),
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-foreground flex items-center gap-2 text-2xl font-bold">
          <Globe className="text-primary h-6 w-6" />
          Geographic Analysis
        </h1>
        <p className="text-muted-foreground mt-1">Explore where your campers come from</p>
      </div>

      <MetricsQueryGuard
        onRetry={() => void refetch()}
        isPlaceholderData={busy}
        loadingLabel={String(busyYear)}
        isLoading={isLoading}
        error={error}
        data={data}
        label="geographic"
      >
        {(_queryData) => {
          const anyData =
            geoData.city.length > 0 || geoData.school.length > 0 || geoData.synagogue.length > 0

          if (!anyData) {
            return (
              <div className="card-lodge p-8 text-center">
                <Globe className="text-muted-foreground mx-auto mb-4 h-12 w-12" />
                <h2 className="text-foreground mb-2 text-lg font-semibold">No Geographic Data</h2>
                <p className="text-muted-foreground">
                  Geographic breakdown data is not yet available for {currentYear}.
                </p>
                <p className="text-muted-foreground mt-2 text-sm">
                  Make sure person records have school and address information populated.
                </p>
              </div>
            )
          }

          return (
            <>
              {unavailableLine && (
                <p className="text-muted-foreground -mb-3 text-sm">{unavailableLine}</p>
              )}
              {compareBasis && (
                <p className="text-muted-foreground -mb-3 text-sm">
                  <span className="text-foreground font-medium">{compareBasis.label}</span>
                  {': '}
                  <span>{compareBasis.text}</span>
                  {compareBasis.notes.map((note) => (
                    <DefRef key={note.n} n={note.n} />
                  ))}
                </p>
              )}

              {/* Summary Cards */}
              <GeoSummaryCards
                cityCount={geoData.city.length}
                schoolCount={geoData.school.length}
                synagogueCount={geoData.synagogue.length}
                topLocation={topLocation}
              />

              {/* Layer Toggles */}
              <div data-tour="reg-geo-layers" data-app-chrome>
                <GeoLayerToggles
                  activeLayers={activeLayers}
                  onToggleLayer={handleToggleLayer}
                  counts={{
                    city: geoData.city.length,
                    school: geoData.school.length,
                    synagogue: geoData.synagogue.length,
                    region: geoData.region.length,
                  }}
                  showRegions={showRegions}
                  onToggleRegions={() => setShowRegions((v) => !v)}
                />
              </div>

              {/* Map - hidden in comparison mode */}
              <div data-tour="reg-geo-map">
                {comparing ? (
                  <div className="card-lodge p-6 text-center">
                    <p className="text-muted-foreground text-sm">
                      Map view is available in single-year mode. Showing comparison tables below.
                    </p>
                  </div>
                ) : (
                  <GeoMap
                    layers={(['city', 'school', 'synagogue'] as const)
                      .filter((cat) => activeLayers.has(cat) && geoData[cat].length > 0)
                      .map((cat): GeoMapLayer => ({ category: cat, data: geoData[cat] }))}
                    selectedItem={selectedItem}
                    onMarkerClick={handleItemClick}
                    onDrilldown={setFilter}
                    height={575}
                    showRegions={showRegions}
                    overrideCoords={overrideCoords}
                  />
                )}
              </div>

              {/* Detail Lists - comparison or single year */}
              {compareYear !== null && compGeoData ? (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-tour="reg-geo-details">
                  {activeLayers.has('city') &&
                    (geoData.city.length > 0 || compGeoData.city.length > 0) && (
                      <GeoComparisonDetailList
                        category="city"
                        primaryData={geoData.city}
                        compareData={compGeoData.city}
                        primaryYear={currentYear}
                        compareYear={compareYear}
                        isOpen={expandedCategories.has('city')}
                        onToggle={() => handleDetailToggle('city')}
                        pending={pending}
                      />
                    )}
                  {activeLayers.has('school') &&
                    (geoData.school.length > 0 || compGeoData.school.length > 0) && (
                      <GeoComparisonDetailList
                        category="school"
                        primaryData={geoData.school}
                        compareData={compGeoData.school}
                        primaryYear={currentYear}
                        compareYear={compareYear}
                        isOpen={expandedCategories.has('school')}
                        onToggle={() => handleDetailToggle('school')}
                        pending={pending}
                      />
                    )}
                  {activeLayers.has('synagogue') &&
                    (geoData.synagogue.length > 0 || compGeoData.synagogue.length > 0) && (
                      <GeoComparisonDetailList
                        category="synagogue"
                        primaryData={geoData.synagogue}
                        compareData={compGeoData.synagogue}
                        primaryYear={currentYear}
                        compareYear={compareYear}
                        isOpen={expandedCategories.has('synagogue')}
                        onToggle={() => handleDetailToggle('synagogue')}
                        pending={pending}
                      />
                    )}
                  {activeLayers.has('region') &&
                    (geoData.region.length > 0 || compGeoData.region.length > 0) && (
                      <GeoComparisonDetailList
                        category="region"
                        primaryData={geoData.region}
                        compareData={compGeoData.region}
                        primaryYear={currentYear}
                        compareYear={compareYear}
                        isOpen={expandedCategories.has('region')}
                        onToggle={() => handleDetailToggle('region')}
                        pending={pending}
                      />
                    )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-tour="reg-geo-details">
                  {activeLayers.has('city') && geoData.city.length > 0 && (
                    <GeoDetailList
                      data={geoData.city}
                      year={currentYear}
                      category="city"
                      selectedItem={selectedItem}
                      onItemClick={handleItemClick}
                      onDrilldown={setFilter}
                      isOpen={expandedCategories.has('city')}
                      onToggle={() => handleDetailToggle('city')}
                    />
                  )}
                  {activeLayers.has('school') && geoData.school.length > 0 && (
                    <GeoDetailList
                      data={geoData.school}
                      year={currentYear}
                      category="school"
                      selectedItem={selectedItem}
                      onItemClick={handleItemClick}
                      onDrilldown={setFilter}
                      isOpen={expandedCategories.has('school')}
                      onToggle={() => handleDetailToggle('school')}
                    />
                  )}
                  {activeLayers.has('synagogue') && geoData.synagogue.length > 0 && (
                    <GeoDetailList
                      data={geoData.synagogue}
                      year={currentYear}
                      category="synagogue"
                      selectedItem={selectedItem}
                      onItemClick={handleItemClick}
                      onDrilldown={setFilter}
                      isOpen={expandedCategories.has('synagogue')}
                      onToggle={() => handleDetailToggle('synagogue')}
                    />
                  )}
                  {activeLayers.has('region') && geoData.region.length > 0 && (
                    <GeoDetailList
                      data={geoData.region}
                      year={currentYear}
                      category="region"
                      isOpen={expandedCategories.has('region')}
                      onToggle={() => handleDetailToggle('region')}
                    />
                  )}
                </div>
              )}

              {compareBasis && compareBasis.notes.length > 0 && (
                <DefinitionNotes notes={compareBasis.notes} />
              )}
            </>
          )
        }}
      </MetricsQueryGuard>

      {/* Drilldown Modal */}
      <DrilldownModal />
    </div>
  )
}
