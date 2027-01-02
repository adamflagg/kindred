/**
 * ParseAnalysisTab - Main container for parse analysis debugging
 *
 * Camper-selection model: click a camper to see all their fields (respecting filters).
 * Uses fallback pattern: shows debug results if available, otherwise production.
 */

import { KIT_CARD_HEADING } from '../../kit/tokens'
import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from '../../kit/toast'

import { useYear } from '../../hooks/useCurrentYear'
import { useApiWithAuth } from '../../hooks/useApiWithAuth'
import { Chip } from '../../kit/Chip'
import { LoadError, FailedLine } from '../../kit/QueryGuard'
import { StateLine } from '../../kit/States'
import {
  useGroupedRequests,
  useParsePhase1Only,
  useClearParseAnalysis,
  useClearSingleParseAnalysis,
  useParseResultsBatchDual,
} from '../../hooks/useParseAnalysis'
import { ApiError } from '../../services/apiError'
import { queryKeys, syncDataOptions } from '../../utils/queryKeys'
import {
  filterByRequesterName,
  getDebugDropdownSessions,
  buildAgSessionCmIdMap,
  getEffectiveCmIds,
} from '../../utils/debugParserUtils'

import { ParseAnalysisFilters } from './ParseAnalysisFilters'
import { ParseAnalysisGroupedList } from './ParseAnalysisGroupedList'
import { ParseAnalysisDetail } from './ParseAnalysisDetail'
import { formatSourceField, SOURCE_FIELD_LABELS } from './types'
import type { CamperGroupedRequests, SourceFieldType, FieldParseResult } from './types'
import { askConfirm } from '../../kit/confirm'
import { RUNNING_FILTER } from '../../utils/cancelled'

interface Session {
  id: string
  cm_id: number
  name: string
  session_type?: string
  parent_id?: number | null
}

/** Once each, as the server reads them: one AI call per answer. */
const answerIdsOf = (campers: CamperGroupedRequests[]) => [
  ...new Set(campers.flatMap((camper) => camper.fields.map((f) => f.original_request_id))),
]

const FAILED_NAMED = 10

/** The camper and the field of each answer that failed, one a line, the first ten. */
const failedLines = (campers: CamperGroupedRequests[], failed: Set<string>) => {
  const lines = new Map(
    campers.flatMap((camper) =>
      camper.fields
        .filter((f) => failed.has(f.original_request_id))
        .map((f) => [
          f.original_request_id,
          `${camper.requester_name}: ${formatSourceField(f.source_field)}`,
        ])
    )
  )
  const named = [...lines.values()].slice(0, FAILED_NAMED)
  const more = lines.size - named.length
  return [...named, ...(more > 0 ? [`and ${more} more`] : [])].join('\n')
}

export function ParseAnalysisTab() {
  const currentYear = useYear()
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()

  // Filter state
  const [sessionCmId, setSessionCmId] = useState<number | null>(null)
  const [sourceField, setSourceField] = useState<SourceFieldType | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  // Selection state - now camper-level instead of field-level
  const [selectedCamperCmId, setSelectedCamperCmId] = useState<number | null>(null)

  // Operation tracking state - now at camper level
  const [reparsingCmIds, setReparsingCmIds] = useState<Set<number>>(new Set())
  const [clearingCmIds, setClearingCmIds] = useState<Set<number>>(new Set())

  // Fetch all summer camp sessions (main + ag + embedded)
  const { data: allSessions = [] } = useQuery<Session[]>({
    queryKey: [...queryKeys.sessions(currentYear), 'debug-filter'],
    queryFn: async () => {
      const filter = encodeURIComponent(
        `(session_type = "main" || session_type = "ag" || session_type = "embedded") && year = ${currentYear} && ${RUNNING_FILTER}`
      )
      const res = await fetchWithAuth(
        `/api/collections/camp_sessions/records?filter=${filter}&sort=name`
      )
      if (!res.ok) throw new ApiError('Failed to fetch sessions', res.status)
      const data = await res.json()
      return data.items ?? []
    },
    enabled: isAuthenticated,
    ...syncDataOptions,
  })

  // Filter sessions for dropdown (main + embedded only, AG excluded)
  const dropdownSessions = useMemo(() => getDebugDropdownSessions(allSessions), [allSessions])

  // Build AG session cm_id mapping (main cm_id -> [ag cm_ids])
  const agSessionMap = useMemo(() => buildAgSessionCmIdMap(allSessions), [allSessions])

  // Get effective cm_ids for API call (includes AG children for main sessions)
  const effectiveCmIds = useMemo(
    () => getEffectiveCmIds(sessionCmId, agSessionMap),
    [sessionCmId, agSessionMap]
  )

  // Fetch grouped requests (campers with their fields)
  const {
    data: groupedData,
    isLoading: isLoadingGrouped,
    error: groupedError,
    isLoadingError: groupedFailed,
    isRefetchError: groupedStale,
    refetch: refetchGrouped,
  } = useGroupedRequests({
    year: currentYear,
    session_cm_ids: effectiveCmIds,
    source_field: sourceField ?? undefined,
  })

  // Mutations
  const parsePhase1Mutation = useParsePhase1Only()
  const clearMutation = useClearParseAnalysis()
  const clearSingleMutation = useClearSingleParseAnalysis()

  // The campers whose answers are being read: by a run of this page, or by one it lost sight of
  const { serverReads, unseen, cannotAsk } = parsePhase1Mutation
  const readingCmIds = useMemo(() => {
    const reads = new Set(serverReads)
    const campers = groupedData?.items ?? []
    return new Set([
      ...reparsingCmIds,
      ...campers
        .filter((c) => c.fields.some((f) => reads.has(f.original_request_id)))
        .map((c) => c.requester_cm_id),
    ])
  }, [reparsingCmIds, serverReads, groupedData?.items])

  // Before the server's first answer too, and while a Clear runs: it would delete what a run saves
  const locked = parsePhase1Mutation.unknown || clearMutation.isPending

  // Get the selected camper's data
  const selectedCamper = useMemo(() => {
    if (!selectedCamperCmId || !groupedData?.items) return null
    return groupedData.items.find((c) => c.requester_cm_id === selectedCamperCmId) ?? null
  }, [selectedCamperCmId, groupedData?.items])

  // Get filtered fields for selected camper (respects sourceField filter)
  const selectedCamperFields: FieldParseResult[] = useMemo(() => {
    if (!selectedCamper) return []
    // Note: groupedData already filtered by sourceField from API,
    // so selectedCamper.fields should already be filtered
    return selectedCamper.fields
  }, [selectedCamper])

  // Get original request IDs for the selected camper's visible fields
  const selectedFieldIds = useMemo(
    () => selectedCamperFields.map((f) => f.original_request_id),
    [selectedCamperFields]
  )

  // Fetch parse results for all visible fields of selected camper (batch call with dual sources)
  const {
    data: batchResults,
    isLoading: isLoadingDetail,
    error: detailError,
    isLoadingError: detailFailed,
    isRefetchError: detailStale,
    refetch: refetchDetail,
  } = useParseResultsBatchDual(selectedFieldIds)

  // Map batch results to match the expected format (array aligned with selectedCamperFields)
  const parseResults = useMemo(() => {
    if (!batchResults) return selectedFieldIds.map(() => null)
    // The batch endpoint returns results in the same order as input IDs
    return batchResults
  }, [batchResults, selectedFieldIds])

  // Handle camper selection
  const handleCamperSelect = (cmId: number) => {
    setSelectedCamperCmId(cmId)
  }

  // Asked at the click: the page can't know of a run that somebody else started since it opened
  const stillReading = async (so: string, ids?: string[]) => {
    const reads = await parsePhase1Mutation.askMayStillRead(ids)
    if (reads) toast.error(`The server may still be reading answers, so ${so}`)
    return reads
  }

  // Reads these answers again and says how many were read, and how many were not. The server leaves the rest
  // out when the AI is away, so a failed one is any that did not come back read.
  const reparse = async (campers: CamperGroupedRequests[], noun: 'field' | 'request') => {
    const cmIds = campers.map((c) => c.requester_cm_id)
    const ids = answerIdsOf(campers)
    if (ids.length === 0) return

    setReparsingCmIds((prev) => new Set([...prev, ...cmIds]))
    try {
      if (await stillReading('nothing was sent', ids)) return
      const { results } = await parsePhase1Mutation.mutateAsync({
        original_request_ids: ids,
        force_reparse: true,
      })
      const good = new Set(results.filter((r) => r.is_valid).map((r) => r.original_request_id))
      const failed = new Set(ids.filter((id) => !good.has(id)))
      const read = ids.length - failed.size
      const words = `Reparsed ${read} ${noun}${read !== 1 ? 's' : ''}`
      if (failed.size > 0) {
        // Until it is closed: a list takes longer to read than a toast stays
        toast.error(`${words}, ${failed.size} failed:\n${failedLines(campers, failed)}`, {
          duration: Infinity,
          style: { whiteSpace: 'pre-line' },
        })
      } else toast.success(words)
      await refetchGrouped()
    } catch {
      toast.error(
        parsePhase1Mutation.mayStillRead(ids)
          ? 'The connection broke before the server was done reading'
          : `Failed to reparse ${noun}s`
      )
    } finally {
      setReparsingCmIds((prev) => new Set([...prev].filter((id) => !cmIds.includes(id))))
    }
  }

  // Handle camper-level reparse (reparses all visible fields for that camper)
  const handleReparseCamper = async (cmId: number) => {
    const camper = groupedData?.items.find((c) => c.requester_cm_id === cmId)
    if (camper) await reparse([camper], 'field')
  }

  // Handle camper-level clear (clears all debug results for that camper's visible fields)
  const handleClearCamper = async (cmId: number) => {
    const camper = groupedData?.items.find((c) => c.requester_cm_id === cmId)
    if (!camper) return

    // Get field IDs with debug results to clear
    const fieldsWithDebug = camper.fields.filter((f) => f.has_debug_result)
    if (fieldsWithDebug.length === 0) return

    setClearingCmIds((prev) => new Set(prev).add(cmId))

    try {
      const ids = fieldsWithDebug.map((f) => f.original_request_id)
      if (await stillReading('nothing was cleared', ids)) return
      // Clear each field's debug result
      await Promise.all(ids.map((id) => clearSingleMutation.mutateAsync(id)))
      toast.success(
        `Cleared ${fieldsWithDebug.length} debug result${fieldsWithDebug.length !== 1 ? 's' : ''}`
      )
      await refetchGrouped()
    } catch {
      toast.error('Failed to clear debug results')
    } finally {
      setClearingCmIds((prev) => {
        const next = new Set(prev)
        next.delete(cmId)
        return next
      })
    }
  }

  // What the list shows, and so what Reparse All reads: each answer costs an AI call
  const listedCampers = useMemo(
    () => filterByRequesterName(groupedData?.items ?? [], searchQuery),
    [groupedData?.items, searchQuery]
  )
  // The number of AI calls, for the button and the question
  const listedCount = useMemo(() => answerIdsOf(listedCampers).length, [listedCampers])

  // Handle bulk reparse (the answers of the campers listed). It asks first: with nothing picked that is the whole season
  const handleReparseAll = async () => {
    const search = searchQuery.trim()
    const picked = [
      sessionCmId === null
        ? 'All Sessions'
        : (dropdownSessions.find((s) => s.cm_id === sessionCmId)?.name ?? 'the session picked'),
      sourceField === null ? 'All Fields' : SOURCE_FIELD_LABELS[sourceField],
      ...(search ? [`search “${search}”`] : []),
    ].join(', ')
    const yes = await askConfirm({
      title: `Reparse ${listedCount} answer${listedCount !== 1 ? 's' : ''}?`,
      message: `For ${currentYear}: ${picked}. The AI reads each answer again, one AI call per answer.`,
      confirmLabel: 'Reparse Answers',
    })
    if (!yes) return

    await reparse(listedCampers, 'request')
  }

  // Handle scoped clear (visible items only)
  const handleClearAll = async () => {
    const hasFilters = effectiveCmIds !== undefined || sourceField !== null || searchQuery !== ''
    const scopedFilters = hasFilters
      ? {
          year: currentYear,
          session_cm_ids: effectiveCmIds,
          source_field: sourceField ?? undefined,
          search: searchQuery,
        }
      : undefined

    const yes = await askConfirm({
      ...(hasFilters
        ? {
            title: 'Clear debug results?',
            message: 'This clears the debug results for the current filtered view.',
          }
        : {
            title: 'Clear ALL debug results?',
            message: 'This clears every parse analysis result.',
          }),
      confirmLabel: 'Clear Results',
      danger: true,
    })
    if (!yes || (await stillReading('nothing was cleared'))) return

    try {
      const result = await clearMutation.mutateAsync(scopedFilters)
      toast.success(`Cleared ${result.deleted_count} debug results`)
      await refetchGrouped()
    } catch {
      toast.error('Failed to clear results')
    }
  }

  // Handle reparse from detail panel header
  const handleDetailReparse = async () => {
    if (!selectedCamperCmId) return
    await handleReparseCamper(selectedCamperCmId)
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <ParseAnalysisFilters
        sessions={dropdownSessions}
        selectedSessionCmId={sessionCmId}
        onSessionChange={setSessionCmId}
        selectedSourceField={sourceField}
        onSourceFieldChange={setSourceField}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onReparseSelected={handleReparseAll}
        onClearAll={handleClearAll}
        isReparsing={parsePhase1Mutation.isPending}
        isClearing={clearMutation.isPending}
        locked={locked}
        selectedCount={listedCount}
      />
      {unseen &&
        (cannotAsk ? (
          <FailedLine className="" onRetry={parsePhase1Mutation.askServer}>
            The server can't be reached, so this page can't tell whether it is still reading
            answers. Reparse and Clear are off until it can.
          </FailedLine>
        ) : (
          <StateLine loading>
            {`The server is still reading ${serverReads.length} answer${serverReads.length !== 1 ? 's' : ''}. Reparse All and Clear All are off until it is done.`}
          </StateLine>
        ))}

      {/* Two-panel layout: Camper list (left) + Detail (right) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left panel: Camper list (4 cols) */}
        <div className="lg:col-span-4">
          <div className="mb-2 flex h-[26px] items-center">
            <div className="flex items-center gap-2">
              <h3 className={KIT_CARD_HEADING}>Campers</h3>
              {groupedData && groupedData.items.length > 0 && (
                <Chip shape="pill" tone="stone">
                  {groupedData.items.length} total
                </Chip>
              )}
            </div>
          </div>
          {groupedStale && <FailedLine onRetry={() => void refetchGrouped()} />}
          {groupedFailed ? (
            <LoadError label="camper" error={groupedError} onRetry={() => void refetchGrouped()} />
          ) : (
            <ParseAnalysisGroupedList
              items={groupedData?.items ?? []}
              isLoading={isLoadingGrouped}
              reparsingCmIds={readingCmIds}
              clearingCmIds={clearingCmIds}
              locked={locked}
              onReparseCamper={handleReparseCamper}
              onClearCamper={handleClearCamper}
              searchQuery={searchQuery}
              selectedCamperCmId={selectedCamperCmId}
              onCamperSelect={handleCamperSelect}
            />
          )}
        </div>

        {/* Right panel: Multi-field detail view (8 cols) */}
        <div className="lg:col-span-8">
          {detailStale && <FailedLine onRetry={() => void refetchDetail()} />}
          {detailFailed ? (
            <LoadError label="analysis" error={detailError} onRetry={() => void refetchDetail()} />
          ) : (
            <ParseAnalysisDetail
              camperName={selectedCamper?.requester_name ?? null}
              camperCmId={selectedCamper?.requester_cm_id ?? null}
              year={currentYear}
              fields={selectedCamperFields}
              parseResults={parseResults}
              isLoading={isLoadingDetail}
              onReparse={handleDetailReparse}
              isReparsing={selectedCamperCmId ? readingCmIds.has(selectedCamperCmId) : false}
              locked={locked}
            />
          )}
        </div>
      </div>
    </div>
  )
}
