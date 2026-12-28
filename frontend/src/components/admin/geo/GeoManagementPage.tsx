import { useState, useCallback, useEffect, useRef } from 'react'
import { SplitPane } from '../../../kit/SplitPane'
import { Checkbox } from '../../../kit/Checkbox'
import { FailedLine } from '../../../kit/QueryGuard'
import { KIT_BTN } from '../../../kit/tokens'
import { ErrorPanel, LoadingBlock } from '../../../kit/States'
import { PageTab, PAGE_TAB_BAR } from '../../../kit/PageTab'
import { useLocation, useNavigate } from 'react-router'
import { SUB_TABS, SUB_TAB_TO_CATEGORY, getActiveSubTab, geoBasePath } from '../geoConstants'
import {
  useGeoGaps,
  useBatchResolveCoords,
  useGeoPagePrefetch,
  useApproveSuggested,
  useRejectSuggested,
} from '../../../hooks/useGeoData'
import type { CanonicalEntry } from '../../../services/geoService'
import { GeoGapLists } from './GeoGapLists'
import { GeoProgress } from './GeoProgress'
import { CanonicalReferenceList } from './CanonicalReferenceList'
import { ResolveDialog } from './ResolveDialog'
import { MergeDialog } from './MergeDialog'
import { SavedNamesPanel } from './SavedNamesPanel'
import { useYear } from '../../../hooks/useCurrentYear'
import { keepSeason } from '../../../utils/programUrls'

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
  const [savedOpen, setSavedOpen] = useState(false)
  const [prevCategory, setPrevCategory] = useState(category)
  if (prevCategory !== category) {
    setPrevCategory(category)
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

  const unmappedRef = useRef<HTMLElement>(null)
  const showUnmapped = useCallback(() => {
    unmappedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [])

  const handleOpenResolve = useCallback((gapName: string, gapType: string) => {
    setResolveDialog({ open: true, gapName, gapType })
  }, [])

  const handleCloseResolve = useCallback(() => {
    setResolveDialog({ open: false, gapName: '', gapType: '' })
  }, [])

  const handleBatchResolve = useCallback(() => {
    batchResolve.mutate(
      activeOnly ? gaps?.canonical_no_coords.map((known) => known.name) : undefined
    )
  }, [batchResolve, activeOnly, gaps])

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
      void navigate(keepSeason(`${basePath}/cities`, location.search), { replace: true })
    }
  }, [location.pathname, location.search, navigate, basePath])

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
        <h2 className="font-display text-foreground text-xl font-bold">Geographic data</h2>
        <div data-testid="category-tabs" className={PAGE_TAB_BAR['sub-well']}>
          {SUB_TABS.map((tab) => {
            const isActive = activeSubTab === tab.id
            return (
              <PageTab
                key={tab.id}
                look="sub"
                to={keepSeason(`${basePath}/${tab.slug}`, location.search)}
                active={isActive}
                data-active={isActive}
                icon={tab.icon}
              >
                {tab.label}
              </PageTab>
            )
          })}
        </div>
        <label className="text-muted-foreground ml-auto flex items-center gap-2 text-sm">
          <Checkbox
            look="lodge"
            checked={activeOnly}
            onChange={(e) => setActiveOnly(e.target.checked)}
            aria-label="Active enrollees only"
          />
          Active enrollees only
        </label>
      </div>

      {/* Only counts that are read: no bar before the first answer, or when that one failed */}
      {gaps && (
        <div className="px-4 pt-1 pb-3">
          <GeoProgress gaps={gaps} category={category} onShowUnmapped={showUnmapped} />
        </div>
      )}

      {/* Split panels */}
      <SplitPane
        leftTestId="left-panel"
        rightTestId="right-panel"
        left={
          <>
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
                <GeoGapLists
                  gaps={gaps}
                  category={category}
                  filling={batchResolve.isPending}
                  onResolve={handleOpenResolve}
                  onFillAll={handleBatchResolve}
                  unmappedRef={unmappedRef}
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
            activeOnly={activeOnly}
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

      {/* Resolve dialog */}
      <ResolveDialog
        open={resolveDialog.open}
        onClose={handleCloseResolve}
        gapName={resolveDialog.gapName}
        gapType={resolveDialog.gapType}
        category={category}
        year={year}
        activeOnly={activeOnly}
      />

      {/* Merge dialog */}
      <MergeDialog
        open={mergeDialog.open}
        onClose={() => setMergeDialog({ open: false, sourceCanonical: '' })}
        sourceCanonical={mergeDialog.sourceCanonical}
        category={category}
        year={year}
        activeOnly={activeOnly}
      />
    </div>
  )
}
