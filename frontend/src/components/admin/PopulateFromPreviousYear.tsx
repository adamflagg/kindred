import { Spinner } from '../../kit/States'
import { useState, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  AlertTriangle,
} from 'lucide-react'
import toast from '../../kit/toast'
import { pb } from '../../lib/pocketbase'
import { useCurrentYear } from '../../hooks/useCurrentYear'
import { useSeasonFacts, useSetSessionPrices } from '../../hooks/useSeasonFacts'
import { useSessionLineages } from '../../hooks/useSessionLineages'
import { LoadError } from '../../kit/QueryGuard'
import {
  invalidateRegistrationConfigQueries,
  queryKeys,
  userDataOptions,
} from '../../utils/queryKeys'
import { invalidateServerCaches } from '../../utils/queryClient'
import type { ConfigRecord } from '../../types/pocketbase-types'
import {
  matchSessions,
  buildPreview,
  type SessionData,
  type ConfigRecordLike,
  type PopulatePreview,
  type PreviewPriceItem,
  type PreviewRegDateItem,
  type PreviewSessionItem,
} from './populateUtils'
import { SUMMER_CAMP_TYPES } from '../../utils/sessionTypePredicates'
import { liveOnly } from '../../utils/retired'
import { TABLE_LOOK } from '../../kit/tableLooks'

const LOOK = TABLE_LOOK.populate

// A Winter-Retreat-style `teen` session carries grades and a goal under its own cm_id, like a summer session row
// (Manage > Registration edits them there), so it matches the same way. SCIT and TLI keep their `type_<name>` keys.
const GRADE_AND_GOAL_TYPES = [...SUMMER_CAMP_TYPES, 'teen'] as const

function useSummerSessions(year: number) {
  return usePopulateSessions(year, GRADE_AND_GOAL_TYPES, ['populate-sessions', year])
}

/**
 * Every session of the year, whatever its type. A session carries a price whatever its type (teen programs, Family
 * Camp weekends), but only the summer and `teen` types carry goals and grades, so only prices read this list.
 */
function useAllSessions(year: number) {
  return useQuery({
    queryKey: ['populate-sessions', 'all', year],
    queryFn: async () =>
      await pb.collection('camp_sessions').getFullList({
        filter: `year = ${year}`,
        sort: 'start_date',
      }),
    enabled: year > 0,
    ...userDataOptions,
  })
}

function usePopulateSessions(year: number, types: readonly string[], queryKey: readonly unknown[]) {
  return useQuery({
    queryKey,
    queryFn: async () => {
      const typeFilter = types.map((t) => `session_type = "${t}"`).join(' || ')
      return await pb.collection('camp_sessions').getFullList({
        // Unfiltered: last year's sessions are a source to copy from, retired or not. This year's destinations
        // hide a session CampMinder no longer returns where the preview is built (PERSON-RETIRE, OD-08 "the mix").
        filter: `year = ${year} && (${typeFilter})`,
        sort: 'start_date',
      })
    },
    enabled: year > 0,
    ...userDataOptions,
  })
}

function useConfigByCategory(category: string, year: number, extraFilter?: string) {
  const filterParts = [`category = "${category}"`, `subcategory = "${year}"`]
  if (extraFilter) filterParts.push(extraFilter)
  const filter = filterParts.join(' && ')

  return useQuery({
    queryKey: queryKeys.populateConfig(category, year, extraFilter ?? ''),
    queryFn: async () => {
      return await pb.collection('config').getFullList<ConfigRecord>({ filter })
    },
    enabled: year > 0,
    ...userDataOptions,
  })
}

// ── Component ────────────────────────────────────────────────────────

export function PopulateFromPreviousYear() {
  const { currentYear } = useCurrentYear()
  const previousYear = currentYear - 1
  const queryClient = useQueryClient()

  const [expanded, setExpanded] = useState(false)
  const [isApplying, setIsApplying] = useState(false)

  // Previous year data
  const { data: prevSessions } = useSummerSessions(previousYear)
  const { data: prevRegDates } = useConfigByCategory('registration', previousYear)
  const { data: prevGradeConfig } = useConfigByCategory('session_availability', previousYear)
  const { data: prevBudgetConfig } = useConfigByCategory('budget', previousYear)

  // Current year data
  const { data: curSessions } = useSummerSessions(currentYear)
  // Prices (#3048): read from each year's season facts; written to this year's through the prices endpoint.
  const { data: prevAllSessions } = useAllSessions(previousYear)
  const { data: curAllSessions } = useAllSessions(currentYear)
  const { data: prevFacts } = useSeasonFacts(previousYear)
  const { data: curFacts } = useSeasonFacts(currentYear)
  const setPrices = useSetSessionPrices(currentYear)
  const { data: curRegDates } = useConfigByCategory('registration', currentYear)
  const { data: curGradeConfig } = useConfigByCategory('session_availability', currentYear)
  const { data: curBudgetConfig } = useConfigByCategory('budget', currentYear)
  // Which of last year's sessions each of this year's is (`matchSessions`); the preview waits for it,
  // and says so with Try again if it fails (never an empty preview, never pairing by name)
  const { data: lineages, error: lineagesError, refetch: refetchLineages } = useSessionLineages()

  // Determine if we have prior-year data worth showing
  const hasPrevData = useMemo(() => {
    if (!prevSessions?.length) return false
    const hasConfig =
      (prevFacts?.prices.some(
        (r) => r.price !== null || r.family_rate_standard !== null || r.family_rate_infant !== null
      ) ??
        false) ||
      (prevRegDates?.length ?? 0) > 0 ||
      (prevGradeConfig?.length ?? 0) > 0 ||
      (prevBudgetConfig?.length ?? 0) > 0
    return hasConfig
  }, [prevSessions, prevFacts, prevRegDates, prevGradeConfig, prevBudgetConfig])

  // Build preview when expanded
  const preview = useMemo<PopulatePreview | null>(() => {
    if (!expanded) return null
    if (!curSessions || !prevSessions || !lineages) return null

    // This year's destinations: a session CampMinder no longer returns is not offered config.
    const curSessionData: SessionData[] = liveOnly(curSessions).map((s) => {
      const rec = s as Record<string, unknown>
      return {
        cm_id: rec['cm_id'] as number,
        name: rec['name'] as string,
        session_type: rec['session_type'] as string,
        year: rec['year'] as number,
      }
    })

    const prevSessionData: SessionData[] = prevSessions.map((s) => {
      const rec = s as Record<string, unknown>
      return {
        cm_id: rec['cm_id'] as number,
        name: rec['name'] as string,
        session_type: rec['session_type'] as string,
        year: rec['year'] as number,
      }
    })

    const matches = matchSessions(curSessionData, prevSessionData, lineages)

    // Prices live on every session, so they match over more than the summer list: last year's sessions of every
    // type (retired or not, as a source) against this year's live sessions that Manage › Registration lets take a
    // fee (not a holder, not running or cancelled). They pair through the same lineage map as the session match
    // above, so a renamed session's fee follows its lineage row and never its name. buildPreview shapes each
    // carried row by the target's type.
    const sessionData = (rows: readonly unknown[]): SessionData[] =>
      rows.map((s) => {
        const rec = s as Record<string, unknown>
        return {
          cm_id: rec['cm_id'] as number,
          name: rec['name'] as string,
          session_type: rec['session_type'] as string,
          year: rec['year'] as number,
        }
      })
    const noFeeThisYear = new Set(
      (curFacts?.prices ?? [])
        .filter((p) => p.not_running || p.cancelled || p.placeholder)
        .map((p) => p.cm_id)
    )
    // An AG session's fee is its parent's (owner, 2026-12-18), and AG sessions are never lineages: they take no fee
    // of their own, so they are no fee target (nor an unmatched one).
    const priceTargets = sessionData(liveOnly(curAllSessions ?? [])).filter(
      (s) => !noFeeThisYear.has(s.cm_id) && s.session_type !== 'ag'
    )
    const priceMatches = matchSessions(priceTargets, sessionData(prevAllSessions ?? []), lineages)

    return buildPreview(
      matches,
      (prevRegDates ?? []) as ConfigRecordLike[],
      (prevGradeConfig ?? []) as ConfigRecordLike[],
      (prevBudgetConfig ?? []) as ConfigRecordLike[],
      (curRegDates ?? []) as ConfigRecordLike[],
      (curGradeConfig ?? []) as ConfigRecordLike[],
      (curBudgetConfig ?? []) as ConfigRecordLike[],
      currentYear,
      {
        matches: priceMatches,
        previous: prevFacts?.prices ?? [],
        current: curFacts?.prices ?? [],
        // Until this year's facts arrive the lock is unknown, so nothing is offered to write.
        locked: curFacts?.locked ?? true,
      }
    )
  }, [
    expanded,
    curSessions,
    prevSessions,
    lineages,
    prevRegDates,
    prevGradeConfig,
    prevBudgetConfig,
    curRegDates,
    curGradeConfig,
    curBudgetConfig,
    curAllSessions,
    prevAllSessions,
    prevFacts,
    curFacts,
    currentYear,
  ])

  // Hidden state: no prior data
  if (!hasPrevData) return null

  const noCurrentSessions = !curSessions?.length

  const handleApply = async () => {
    if (!preview || preview.summary.toCreate === 0) return
    setIsApplying(true)

    try {
      let created = 0

      // Create registration dates
      for (const item of preview.registrationDates) {
        if (item.existingValue !== null) continue
        await pb.collection('config').create({
          category: 'registration',
          subcategory: String(currentYear),
          config_key: item.key,
          value: item.newValue,
          metadata: {
            business_category: 'registration',
            component_type: 'date',
            friendly_name: item.label,
            source: 'default_config',
          },
          description: `Registration date for ${item.key}`,
        })
        created++
      }

      // Create or update grade config
      for (const item of preview.gradeItems) {
        if (item.existingValue !== null) continue
        if (item.existingRecordId) {
          await pb.collection('config').update(item.existingRecordId, {
            value: item.writeValue,
          })
        } else {
          await pb.collection('config').create({
            category: 'session_availability',
            subcategory: String(currentYear),
            config_key: item.newConfigKey,
            value: item.writeValue,
          })
        }
        created++
      }

      // Create threshold
      if (preview.threshold?.existingValue === null) {
        await pb.collection('config').create({
          category: 'session_availability',
          subcategory: String(currentYear),
          config_key: 'limited_threshold',
          value: preview.threshold.newValue,
        })
        created++
      }

      // Create or update budget config
      for (const item of preview.budgetItems) {
        if (item.existingValue !== null) continue
        if (item.existingRecordId) {
          // A row holding only the old fee takes the goal in place and keeps the fee (`writeValue` merges them).
          await pb.collection('config').update(item.existingRecordId, {
            value: item.writeValue,
          })
        } else {
          await pb.collection('config').create({
            category: 'budget',
            subcategory: String(currentYear),
            config_key: item.newConfigKey,
            value: item.writeValue,
          })
        }
        created++
      }

      // Forecast reads the budget + registration config written above and sits
      // in the API's 2 h server-side metrics_cache, so clear it BEFORE the
      // invalidations below trigger a refetch, or the refetch reads the stale
      // cached body. Best-effort: a failed clear must not fail the populate.
      await invalidateServerCaches()

      // Invalidate all registration config queries
      await Promise.all([
        // Every read of these rows: the page's tables and this preview's own copy.
        invalidateRegistrationConfigQueries(queryClient, currentYear),
        // Grade ranges/thresholds populated above live under the same
        // `session_availability` config category the Session Availability
        // metrics endpoint reads. Without this, the board can show stale
        // data for up to that query's staleTime after a populate.
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionAvailabilityRoot(),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.forecastRoot() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.todayRoot() }),
      ])

      // Prices go through the prices endpoint (one PUT, all or nothing), never into config rows. The server clears
      // its own metrics cache on that write, and the hook refreshes every read of a price. It goes last so a refused
      // price (the season locked between the preview and Apply) leaves the config above already saved and refreshed.
      const newPrices = preview.priceItems.filter((item) => !item.existing)
      if (newPrices.length > 0) {
        await setPrices.mutateAsync(
          newPrices.map((item) => ({ cm_id: item.targetCmId, ...item.previous }))
        )
        created += newPrices.length
      }

      toast.success(`Populated ${created} config values from ${previousYear}`)
    } catch (error) {
      toast.error(`Failed to populate: ${error instanceof Error ? error.message : 'Unknown error'}`)
    } finally {
      setIsApplying(false)
    }
  }

  return (
    <div className="border-border mb-6 rounded-xl border p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ClipboardCopy className="text-forest-600 dark:text-forest-400 h-5 w-5" />
          <div>
            <h3 className="text-base font-semibold">Populate from {previousYear}</h3>
            <p className="text-muted-foreground text-sm">
              Copy registration dates, grade ranges, goals, and session fees from last year as a
              starting point.
            </p>
          </div>
        </div>
        <button
          onClick={() => setExpanded(!expanded)}
          disabled={noCurrentSessions}
          className="bg-forest-600 hover:bg-forest-700 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50"
          aria-label={noCurrentSessions ? 'Run a sync first' : 'Preview & Populate'}
        >
          {noCurrentSessions ? (
            'Run a sync first'
          ) : (
            <>
              Preview
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </>
          )}
        </button>
      </div>

      {noCurrentSessions && (
        <p className="text-muted-foreground mt-2 text-sm">
          No sessions found for {currentYear}. Run a sync to import session data first.
        </p>
      )}

      {expanded && !lineages && lineagesError && (
        <LoadError
          label="session pairing"
          error={lineagesError}
          onRetry={() => void refetchLineages()}
        />
      )}

      {expanded && preview && (
        <div className="mt-4 space-y-4">
          {/* Registration Dates */}
          {preview.registrationDates.length > 0 && (
            <PreviewSection title="Registration Dates">
              <table className={LOOK.table}>
                <thead>
                  <tr className={LOOK.headRow}>
                    <th className={LOOK.thFirst}>Date</th>
                    <th className={LOOK.th}>{previousYear}</th>
                    <th className={LOOK.thBare} />
                    <th className={LOOK.th}>{currentYear}</th>
                    <th className={LOOK.th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.registrationDates.map((item) => (
                    <RegDateRow key={item.key} item={item} />
                  ))}
                </tbody>
              </table>
            </PreviewSection>
          )}

          {/* Grade Config */}
          {preview.gradeItems.length > 0 && (
            <PreviewSection title="Session Grade Config">
              <SessionItemsTable>
                {preview.gradeItems.map((item) => (
                  <SessionConfigRow key={item.newConfigKey} item={item} type="grade" />
                ))}
              </SessionItemsTable>
            </PreviewSection>
          )}

          {/* Budget Config */}
          {preview.budgetItems.length > 0 && (
            <PreviewSection title="Session Budget Config">
              <SessionItemsTable>
                {preview.budgetItems.map((item) => (
                  <SessionConfigRow key={item.newConfigKey} item={item} type="budget" />
                ))}
              </SessionItemsTable>
            </PreviewSection>
          )}

          {/* Prices */}
          {preview.pricesLocked && curFacts?.locked === true && (
            <p className="text-muted-foreground text-sm">
              Session fees are locked: Round 1 has posted, so none are imported. A session with no
              fee yet takes its first in the table below.
            </p>
          )}
          {preview.priceSkipped.length > 0 && (
            <div className="text-sm text-amber-600 dark:text-amber-400">
              <AlertTriangle className="mr-1 inline h-3 w-3" />
              Not imported, set these fees in the table below:
              <ul className="text-muted-foreground mt-1 ml-5 list-disc text-xs">
                {preview.priceSkipped.map((s) => (
                  <li key={s.sessionName}>
                    {s.sessionName}: {s.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {preview.priceItems.length > 0 && (
            <PreviewSection title="Session Fees">
              <SessionItemsTable>
                {preview.priceItems.map((item) => (
                  <PriceRow key={item.targetCmId} item={item} />
                ))}
              </SessionItemsTable>
            </PreviewSection>
          )}

          {/* Threshold */}
          {preview.threshold && (
            <div className="text-muted-foreground text-sm">
              Limited Space Threshold: {preview.threshold.previousValue}%
              {preview.threshold.existingValue !== null ? ' (already set)' : ' (will be created)'}
            </div>
          )}

          {/* Summary */}
          <div className="border-border flex items-center justify-between border-t pt-4">
            <div className="text-sm">
              <span className="font-medium">{preview.summary.toCreate} to create</span>
              {preview.summary.alreadySet > 0 && (
                <span className="text-muted-foreground ml-3">
                  {preview.summary.alreadySet} already set
                </span>
              )}
              {preview.summary.unmatchedSessions > 0 && (
                <span className="ml-3 text-amber-600 dark:text-amber-400">
                  {preview.summary.unmatchedSessions} unmatched session
                  {preview.summary.unmatchedSessions > 1 ? 's' : ''}
                  {preview.summary.unmatchedSessionNames.length > 0 && (
                    <span className="text-muted-foreground ml-1 text-xs">
                      ({preview.summary.unmatchedSessionNames.join(', ')})
                    </span>
                  )}
                </span>
              )}
            </div>

            <button
              onClick={handleApply}
              disabled={isApplying || preview.summary.toCreate === 0}
              className="bg-forest-600 hover:bg-forest-700 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50"
              aria-label={preview.summary.toCreate === 0 ? 'Nothing to populate' : 'Apply'}
            >
              {isApplying ? (
                <>
                  <Spinner size="4" /> Applying...
                </>
              ) : preview.summary.toCreate === 0 ? (
                'Nothing to populate'
              ) : (
                <>
                  <Check className="h-4 w-4" /> Apply {preview.summary.toCreate} values
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Sub-components ───────────────────────────────────────────────────

function PreviewSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="mb-2 text-sm font-semibold">{title}</h4>
      {children}
    </div>
  )
}

function RegDateRow({ item }: { item: PreviewRegDateItem }) {
  const isExisting = item.existingValue !== null
  return (
    <tr className={`${LOOK.row} ${isExisting ? 'opacity-50' : ''}`}>
      <td className={LOOK.tdFirst}>{item.label}</td>
      <td className={LOOK.tdMuted}>{item.previousValue}</td>
      <td className={LOOK.td}>
        <ArrowRight className="text-muted-foreground h-3 w-3" />
      </td>
      <td className={LOOK.td}>{isExisting ? item.existingValue : item.newValue}</td>
      <td className={LOOK.td}>
        {isExisting ? (
          <span className="text-muted-foreground text-xs">already set</span>
        ) : (
          <span className="text-forest-600 dark:text-forest-400 text-xs">new</span>
        )}
      </td>
    </tr>
  )
}

function SessionConfigRow({ item, type }: { item: PreviewSessionItem; type: 'grade' | 'budget' }) {
  const isExisting = item.existingValue !== null
  return (
    <tr className={`${LOOK.row} ${isExisting ? 'opacity-50' : ''}`}>
      <td className={LOOK.tdFirst}>
        {item.sessionName}
        {item.matchType === 'alias' && item.previousSessionName && (
          <div className="text-muted-foreground text-xs font-normal">
            (was {item.previousSessionName})
          </div>
        )}
      </td>
      <td className={LOOK.td}>
        {item.matchType === 'alias' && (
          <span className="text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangle className="mr-1 inline h-3 w-3" />
            alias
          </span>
        )}
        {item.matchType === 'cm_id' && (
          <span className="text-forest-600 dark:text-forest-400 text-xs">exact</span>
        )}
      </td>
      <td className={LOOK.tdNote}>
        {type === 'grade'
          ? formatGradeValue(item.previousValue)
          : formatBudgetValue(item.previousValue)}
      </td>
      <td className={LOOK.td}>
        {isExisting ? (
          <span className="text-muted-foreground text-xs">already set</span>
        ) : (
          <span className="text-forest-600 dark:text-forest-400 text-xs">new</span>
        )}
      </td>
    </tr>
  )
}

/** The grade, budget and price previews share one table: a session, how it matched, its value, and its status. */
function SessionItemsTable({ children }: { children: React.ReactNode }) {
  return (
    <table className={LOOK.table}>
      <thead>
        <tr className={LOOK.headRow}>
          <th className={LOOK.thFirst}>Session</th>
          <th className={LOOK.th}>Match</th>
          <th className={LOOK.th}>Value</th>
          <th className={LOOK.th}>Status</th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  )
}

function PriceRow({ item }: { item: PreviewPriceItem }) {
  const p = item.previous
  const value =
    p.family_rate_standard !== null || p.family_rate_infant !== null
      ? `Fee $${String(p.family_rate_standard ?? '?')}, infant fee $${String(p.family_rate_infant ?? '?')}`
      : `$${String(p.price ?? '?')}`
  return (
    <tr className={`${LOOK.row} ${item.existing ? 'opacity-50' : ''}`}>
      <td className={LOOK.tdFirst}>
        {item.sessionName}
        {item.matchType === 'alias' && item.previousSessionName && (
          <div className="text-muted-foreground text-xs font-normal">
            (was {item.previousSessionName})
          </div>
        )}
      </td>
      <td className={LOOK.td}>
        {item.matchType === 'alias' ? (
          <span className="text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangle className="mr-1 inline h-3 w-3" />
            alias
          </span>
        ) : (
          <span className="text-forest-600 dark:text-forest-400 text-xs">exact</span>
        )}
      </td>
      <td className={LOOK.tdNote}>{value}</td>
      <td className={LOOK.td}>
        {item.existing ? (
          <span className="text-muted-foreground text-xs">already set</span>
        ) : (
          <span className="text-forest-600 dark:text-forest-400 text-xs">new</span>
        )}
      </td>
    </tr>
  )
}

function formatGradeValue(value: unknown): string {
  if (!value || typeof value !== 'object') return '-'
  const v = value as Record<string, unknown>
  const min = v['min_grade'] ?? '?'
  const max = v['max_grade'] ?? '?'
  return `Grades ${String(min)}–${String(max)}`
}

function formatBudgetValue(value: unknown): string {
  if (!value || typeof value !== 'object') return '-'
  const v = value as Record<string, unknown>
  const goal = v['participant_goal'] ?? '?'
  return `Goal: ${String(goal)}`
}
