import { useState, useCallback, useEffect } from 'react'
import { SplitPane } from '../../../kit/SplitPane'
import { Checkbox } from '../../../kit/Checkbox'
import { FailedLine } from '../../../kit/QueryGuard'
import { KIT_BTN } from '../../../kit/tokens'
import { ErrorPanel, LoadingBlock } from '../../../kit/States'
import { PageTab, PAGE_TAB_BAR } from '../../../kit/PageTab'
import { IconTile } from '../../../kit/Tiles'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'
import { useLocation, useNavigate } from 'react-router'
import { AlertCircle, MapPin } from 'lucide-react'
import { SUB_TABS, SUB_TAB_TO_CATEGORY, getActiveSubTab, geoBasePath } from '../geoConstants'
import {
  useGeoGaps,
  useBatchResolveCoords,
  useGeoPagePrefetch,
  useApproveSuggested,
  useRejectSuggested,
} from '../../../hooks/useGeoData'
import type { CanonicalEntry } from '../../../services/geoService'
import { NonCanonicalsPanel } from './NonCanonicalsPanel'
import { AddCoordsPanel } from './AddCoordsPanel'
import { CanonicalReferenceList } from './CanonicalReferenceList'
import { ResolveDialog } from './ResolveDialog'
import { MergeDialog } from './MergeDialog'
import { SavedNamesPanel } from './SavedNamesPanel'
import { useYear } from '../../../hooks/useCurrentYear'

interface ResolveDialogState {
  open: boolean
  gapName: string
  gapType: string
}

export function GeoManagementPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const year = useYear()
  const basePath = geoBasePath(location.pathname)
  const activeSubTab = getActiveSubTab(location.pathname)
  const category = SUB_TAB_TO_CATEGORY[activeSubTab] ?? 'city'
  const [activeOnly, setActiveOnly] = useState(true)
  const [nonCanonicalsOpen, setNonCanonicalsOpen] = useState(false)
  const [coordsOpen, setCoordsOpen] = useState(false)
  const [savedOpen, setSavedOpen] = useState(false)
  const [prevCategory, setPrevCategory] = useState(category)
  if (prevCategory !== category) {
    setPrevCategory(category)
    setNonCanonicalsOpen(false)
    setCoordsOpen(false)
    setSavedOpen(false)
  }
  const [resolveDialog, setResolveDialog] = useState<ResolveDialogState>({
    open: false,
    gapName: '',
    gapType: '',
  })
  const [mergeDialog, setMergeDialog] = useState<{
    open: boolean
    sourceCanonical: string
  }>({ open: false, sourceCanonical: '' })

  const { data: gaps, isLoading, isError, refetch } = useGeoGaps(category, year, activeOnly)
  useGeoPagePrefetch(category, year, activeOnly)
  const batchResolve = useBatchResolveCoords(category, year)
  const approveMutation = useApproveSuggested(category, year)
  const rejectMutation = useRejectSuggested(category, year)

  const nonCanonicalsCount =
    (gaps?.non_canonical_grouped.length ?? 0) + (gaps?.non_canonical_ungrouped.length ?? 0)
  const coordsCount = gaps?.canonical_no_coords.length ?? 0

  const handleOpenResolve = useCallback((gapName: string, gapType: string) => {
    setResolveDialog({ open: true, gapName, gapType })
  }, [])

  const handleCloseResolve = useCallback(() => {
    setResolveDialog({ open: false, gapName: '', gapType: '' })
  }, [])

  const handleBatchResolve = useCallback(() => {
    batchResolve.mutate()
  }, [batchResolve])

  function handleMerge(entry: CanonicalEntry) {
    setMergeDialog({ open: true, sourceCanonical: entry.canonical_name })
  }

  function handleApprove(entry: CanonicalEntry) {
    approveMutation.mutate({
      canonicalName: entry.canonical_name,
      city: entry.city,
      state: entry.state,
      country: entry.country,
    })
  }

  function handleReject(entry: CanonicalEntry) {
    rejectMutation.mutate({ canonicalName: entry.canonical_name })
  }

  // Default redirect
  useEffect(() => {
    if (location.pathname === basePath || location.pathname === `${basePath}/`) {
      void navigate(`${basePath}/cities`, { replace: true })
    }
  }, [location.pathname, navigate, basePath])

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="bg-forest-100 dark:bg-forest-800 rounded-lg p-2">
          <MapPin className="text-forest-700 dark:text-forest-300 h-5 w-5" />
        </div>
        <div>
          <h2 className="font-display text-foreground text-lg font-bold">Geographic Data</h2>
          <p className="text-muted-foreground text-xs">
            Manage canonical names, coordinates, and normalization overrides
          </p>
        </div>
      </div>

      {/* Horizontal tab bar */}
      <div data-testid="category-tabs" className={`${PAGE_TAB_BAR['sub-rule']} px-4`}>
        <div className={PAGE_TAB_BAR['sub-well']}>
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon
            const isActive = activeSubTab === tab.id
            return (
              <PageTab
                key={tab.id}
                look="sub"
                to={`${basePath}/${tab.slug}`}
                active={isActive}
                data-active={isActive}
                icon={Icon}
              >
                {tab.label}
              </PageTab>
            )
          })}
        </div>
      </div>

      {/* Split panels */}
      <SplitPane
        leftTestId="left-panel"
        rightTestId="right-panel"
        left={
          <>
            {/* Stat summary cards */}
            <div className="grid grid-cols-2 gap-3">
              <IconTile
                variant="toggle"
                icon={AlertCircle}
                label="Unresolved"
                value={gaps ? nonCanonicalsCount : '—'}
                alert={nonCanonicalsCount > 0 ? 'red' : null}
                onClick={() => setNonCanonicalsOpen((prev) => !prev)}
                testId="stat-unresolved"
              />
              <IconTile
                variant="toggle"
                icon={MapPin}
                label="Missing Coords"
                value={gaps ? coordsCount : '—'}
                alert={coordsCount > 0 ? 'amber' : null}
                onClick={() => setCoordsOpen((prev) => !prev)}
                testId="stat-missing-coords"
              />
            </div>

            {/* Collapsible sections */}
            {isLoading ? (
              <LoadingBlock>Loading gaps...</LoadingBlock>
            ) : isError && !gaps ? (
              <ErrorPanel
                title="Failed to load gap data"
                action={
                  <button type="button" className={KIT_BTN} onClick={() => void refetch()}>
                    Try again
                  </button>
                }
              />
            ) : gaps ? (
              <>
                {isError && <FailedLine className="" onRetry={() => void refetch()} />}
                <NonCanonicalsPanel
                  grouped={gaps.non_canonical_grouped}
                  ungrouped={gaps.non_canonical_ungrouped}
                  onResolve={handleOpenResolve}
                  isOpen={nonCanonicalsOpen}
                  onToggle={() => setNonCanonicalsOpen((prev) => !prev)}
                />
                <AddCoordsPanel
                  gaps={gaps.canonical_no_coords}
                  onAdd={(name) => handleOpenResolve(name, 'canonical_no_coords')}
                  onBatchResolve={handleBatchResolve}
                  isBatchResolving={batchResolve.isPending}
                  isOpen={coordsOpen}
                  onToggle={() => setCoordsOpen((prev) => !prev)}
                />
              </>
            ) : null}
            <SavedNamesPanel
              key={category}
              category={category}
              year={year}
              isOpen={savedOpen}
              onToggle={() => setSavedOpen((prev) => !prev)}
            />
          </>
        }
        right={
          <CanonicalReferenceList
            category={category}
            year={year}
            onReassignSource={(originalValue) =>
              handleOpenResolve(originalValue, 'non_canonical_grouped')
            }
            onMerge={handleMerge}
            onApprove={handleApprove}
            onReject={handleReject}
            approvePending={approveMutation.isPending}
            rejectPending={rejectMutation.isPending}
          />
        }
      />

      {/* Global bottom bar */}
      <ToolbarRow variant="geoFooter">
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          <Checkbox
            look="lodge"
            checked={activeOnly}
            onChange={(e) => setActiveOnly(e.target.checked)}
            aria-label="Active enrollees only"
          />
          Active enrollees only
        </label>
        {gaps && (
          <ToolbarText variant="mutedSm">
            {gaps.total_gaps} {gaps.total_gaps === 1 ? 'gap' : 'gaps'} remaining
          </ToolbarText>
        )}
      </ToolbarRow>

      {/* Resolve dialog */}
      <ResolveDialog
        open={resolveDialog.open}
        onClose={handleCloseResolve}
        gapName={resolveDialog.gapName}
        gapType={resolveDialog.gapType}
        category={category}
        year={year}
      />

      {/* Merge dialog */}
      <MergeDialog
        open={mergeDialog.open}
        onClose={() => setMergeDialog({ open: false, sourceCanonical: '' })}
        sourceCanonical={mergeDialog.sourceCanonical}
        category={category}
        year={year}
      />
    </div>
  )
}
