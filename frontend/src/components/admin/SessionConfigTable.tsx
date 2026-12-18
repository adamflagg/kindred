import { useState, useEffect, useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Grid2x2, Save } from 'lucide-react'
import { Spinner, LoadingBlock } from '../../kit/States'
import { NativeSelect } from '../../kit/NativeSelect'
import toast from '../../kit/toast'
import { pb } from '../../lib/pocketbase'
import { formatGradeOrdinal } from '../../utils/gradeUtils'
import { useCurrentYear } from '../../hooks/useCurrentYear'
import { useAdminSessions } from '../../hooks/useAdminSessions'
import { useSeasonFacts, useSetSessionPrices } from '../../hooks/useSeasonFacts'
import {
  invalidateRegistrationConfigQueries,
  queryKeys,
  userDataOptions,
} from '../../utils/queryKeys'
import { invalidateServerCaches } from '../../utils/queryClient'
import type { ConfigRecord } from '../../types/pocketbase-types'
import { StatusPill } from '../../kit/Pills'
import { isTeenProgramType, type RegistrationSection } from '../../utils/sessionTypePredicates'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { KIT_FIELD_LOOKS } from '../../kit/fieldLooks'

const LOOK = TABLE_LOOK.sessionConfig

interface GradeConfig {
  min_grade: number | null
  max_grade: number | null
  capacity_override: number | null
}

interface BudgetValue {
  participant_goal: number | null
}

interface SessionRow {
  rowKey: string // 'session_<cmId>' for normal rows, 'type_<sType>' for teen rows
  cm_id: number
  name: string
  session_type: string
  min_grade: number | null
  max_grade: number | null
  capacity_override: number | null
  participant_goal: number | null
  /** A session's price: prices live on camp_sessions and save through Manage's prices endpoint, not config. */
  price: number | null
  /** Family Camp rates (per person): a Family Camp session takes both, or neither. Null on every other section. */
  family_rate_standard: number | null
  family_rate_infant: number | null
  /** The sessions these prices belong to: the row's own, or every session of a teen type (CIT and SIT share one). */
  priceCmIds: number[]
  /** The section this row is listed under (utils/sessionTypePredicates `registrationSection`). */
  section: RegistrationSection
  /** A teen row whose sessions hold different stored prices: it shows the first, and a save writes it to all. */
  pricesDiffer: boolean
  /**
   * Shown read-only, never written on Save: the lodging board cancelled it, or the approved aid rules list it as not
   * running (owner, round 5: "hide retired, read only cancelled"; a not-running session is not retired either).
   */
  readOnly: ReadOnlyReason | null
  /** A locked season (Round 1 has posted) and the row already holds a fee: its fees are read-only. */
  feesLocked: boolean
  /**
   * An AG session's fee is its parent's (owner, 2026-12-18): the box is read-only, shows the parent's fee, and Save
   * never writes it. Null on every other row; `rowKey` is the parent's row (null when the AG session has none).
   */
  feeFrom: { rowKey: string | null; name: string | null } | null
}

type ReadOnlyReason = 'cancelled' | 'notRunning'
const READ_ONLY_WORDS: Record<ReadOnlyReason, [string, string]> = {
  cancelled: ['Cancelled', 'Cancelled on the lodging board: shown read-only, and never saved.'],
  notRunning: [
    'Not running',
    'The approved aid rules list this session as not running: shown read-only, and never saved.',
  ],
}

type PriceField = 'price' | 'family_rate_standard' | 'family_rate_infant'
const PRICE_FIELDS: readonly PriceField[] = ['price', 'family_rate_standard', 'family_rate_infant']

/** What is wrong with a row's fees, in staff's words (the server refuses the same cases). */
function priceProblem(row: SessionRow): string | null {
  if (PRICE_FIELDS.some((f) => row[f] !== null && row[f] <= 0)) return 'A fee must be more than 0'
  // Owner, round 5: "everything is whole dollars, including session fees".
  if (PRICE_FIELDS.some((f) => row[f] !== null && !Number.isInteger(row[f])))
    return 'A fee is whole dollars'
  if ((row.family_rate_standard === null) !== (row.family_rate_infant === null))
    return 'Family Camp needs a fee and an infant fee, or neither'
  return null
}

/** Summer (main, embedded, AG), quest and teen rows carry grades, a cap and a goal as well as a fee. */
const hasGradesAndGoal = (section: RegistrationSection) =>
  section === 'summer' || section === 'quest' || section === 'teen'

/** Whether a stored price row holds any fee. */
const holdsAFee = (p: SessionPriceLike | undefined) =>
  p !== undefined && PRICE_FIELDS.some((f) => (p[f] ?? null) !== null)

interface SessionPriceLike {
  price: number | null
  family_rate_standard: number | null
  family_rate_infant: number | null
}

/** A teen-program row collapsed over every session of its type (SCIT, TLI), keyed `type_<sType>`. */
const isTypeRow = (row: { rowKey: string }) => row.rowKey.startsWith('type_')

/** Columns in the table: the graded part's six (name, min grade, max grade, cap, goal, fee). */
const TABLE_COLUMNS = 6
/** Cells a fee-only row leaves empty to the right of its name and `feeColumns` fee inputs, so it spans the table. */
const feeFill = (feeColumns: number) => TABLE_COLUMNS - 1 - feeColumns

const DEFAULT_THRESHOLD = 80

const TEEN_DISPLAY_NAMES: Record<string, string> = { scit: 'SCIT', tli: 'TLI' }

function useGradeConfig(year: number) {
  return useQuery({
    queryKey: queryKeys.gradeEligibilityConfig(year),
    ...userDataOptions,
    queryFn: async () => {
      return await pb.collection('config').getFullList<ConfigRecord>({
        filter: `category = "session_availability" && subcategory = "${year}" && config_key != "limited_threshold"`,
        sort: 'config_key',
      })
    },
  })
}

function useThresholdConfig(year: number) {
  return useQuery({
    queryKey: queryKeys.gradeEligibilityThreshold(year),
    ...userDataOptions,
    queryFn: async () => {
      return await pb.collection('config').getFullList<ConfigRecord>({
        filter: `category = "session_availability" && subcategory = "${year}" && config_key = "limited_threshold"`,
      })
    },
  })
}

function useBudgetConfig(year: number) {
  return useQuery({
    queryKey: queryKeys.sessionBudgetConfig(year),
    ...userDataOptions,
    queryFn: async () => {
      return await pb.collection('config').getFullList<ConfigRecord>({
        filter: `category = "budget" && subcategory = "${year}"`,
        sort: 'config_key',
      })
    },
  })
}

export function SessionConfigTable() {
  const { currentYear } = useCurrentYear()
  const queryClient = useQueryClient()
  // The season read says which sessions are holders (hidden), not running or cancelled on the lodging board (both
  // read-only), all read server-side, so a registrar without the aid or lodging permissions sees what finance sees.
  const { data: facts, isLoading: factsLoading, error: factsError } = useSeasonFacts(currentYear)
  const hiddenIds = useMemo(
    () =>
      facts === undefined
        ? undefined
        : new Set(facts.prices.filter((p) => p.placeholder).map((p) => p.cm_id)),
    [facts]
  )
  const {
    data: sessions,
    isLoading: sessionsLoading,
    error: sessionsError,
  } = useAdminSessions(currentYear, hiddenIds)
  const setPrices = useSetSessionPrices(currentYear)
  // A locked season (Round 1 has posted) keeps every fee already set read-only; a session with no fee yet can still
  // take its first (owner, scan decision 3). The registration figures never lock.
  const pricesLocked = facts?.locked === true
  const pricesEditable = facts !== undefined
  const {
    data: gradeRecords,
    isLoading: gradeLoading,
    error: gradeError,
  } = useGradeConfig(currentYear)
  const {
    data: thresholdRecords,
    isLoading: thresholdLoading,
    error: thresholdError,
  } = useThresholdConfig(currentYear)
  const {
    data: budgetRecords,
    isLoading: budgetLoading,
    error: budgetError,
  } = useBudgetConfig(currentYear)

  const [rows, setRows] = useState<SessionRow[]>([])
  const [threshold, setThreshold] = useState<number>(DEFAULT_THRESHOLD)
  const [isSaving, setIsSaving] = useState(false)

  const buildRows = useCallback(
    (
      sessionData: typeof sessions,
      gradeData: typeof gradeRecords,
      budgetData: typeof budgetRecords,
      factsData: typeof facts
    ): SessionRow[] => {
      if (!sessionData) return []

      const priceOf = (cmId: number) => factsData?.prices.find((p) => p.cm_id === cmId)
      const readOnlyOf = (cmId: number): ReadOnlyReason | null => {
        const p = priceOf(cmId)
        if (p?.cancelled) return 'cancelled'
        if (p?.not_running) return 'notRunning'
        return null
      }
      const locked = factsData?.locked === true

      const result: SessionRow[] = []
      const teenTypesSeen = new Set<string>()

      for (const s of sessionData) {
        const cmId = s.cm_id
        const name = s.name
        const sType = s.session_type
        const section = s.section

        // In-window SCIT and TLI collapse to one row per type, keyed on `type_<sType>`.
        if (section === 'teen' && isTeenProgramType(sType)) {
          if (teenTypesSeen.has(sType)) continue
          teenTypesSeen.add(sType)
          // CIT and SIT share one price (owner ruling): the row shows the first session's and writes to them all.
          // A read-only member (not running, cancelled) is never written; the row is read-only only when all are.
          const all = sessionData
            .filter((x) => x.session_type === sType && x.section === 'teen')
            .map((x) => x.cm_id)
          const writable = all.filter((m) => readOnlyOf(m) === null)
          const members = writable.length > 0 ? writable : all
          // In a locked season the fee already set can't change, so the row shows it even when the first member has
          // none yet; Save then gives it to the members with no fee (owner, scan decision 3 on #3549).
          const shownFrom = locked ? members.find((m) => holdsAFee(priceOf(m))) : undefined
          const first = priceOf(shownFrom ?? members[0] ?? cmId)
          const pricesDiffer = members.some(
            (m) => (priceOf(m)?.price ?? null) !== (first?.price ?? null)
          )

          const gradeRec = gradeData?.find((r) => r.config_key === `type_${sType}`)
          const gradeVal = gradeRec?.value as GradeConfig | null
          const budgetRec = budgetData?.find((r) => r.config_key === `type_${sType}`)
          const budgetVal = budgetRec?.value as BudgetValue | null

          result.push({
            rowKey: `type_${sType}`,
            cm_id: 0,
            name: TEEN_DISPLAY_NAMES[sType] ?? sType.toUpperCase(),
            session_type: sType,
            min_grade: gradeVal?.min_grade ?? null,
            max_grade: gradeVal?.max_grade ?? null,
            capacity_override: gradeVal?.capacity_override ?? null,
            participant_goal: budgetVal?.participant_goal ?? null,
            price: first?.price ?? null,
            family_rate_standard: null,
            family_rate_infant: null,
            priceCmIds: members,
            section,
            pricesDiffer,
            readOnly: writable.length > 0 ? null : readOnlyOf(members[0] ?? cmId),
            feesLocked: locked && members.some((m) => holdsAFee(priceOf(m))),
            feeFrom: null,
          })
          continue
        }

        const gradeRec = gradeData?.find((r) => r.config_key === String(cmId))
        const gradeVal = gradeRec?.value as GradeConfig | null
        const budgetRec = budgetData?.find((r) => r.config_key === `session_${cmId}`)
        const budgetVal = budgetRec?.value as BudgetValue | null

        // Family Camp holds the two per-person rates and no price; every other section holds a price and no rates
        // (the server refuses the other shapes).
        const own = priceOf(cmId)
        const isFamily = section === 'family'
        // The server serves an AG row with its parent's fee and names the parent (`inherits_from`); the session's own
        // `parent_id` stands in until it does.
        const ownParent =
          typeof s['parent_id'] === 'number' && s['parent_id'] > 0 ? s['parent_id'] : null
        const parentId = sType === 'ag' ? (own?.inherits_from ?? ownParent) : null
        const parentName =
          parentId === null ? null : (sessionData.find((x) => x.cm_id === parentId)?.name ?? null)
        result.push({
          rowKey: `session_${cmId}`,
          cm_id: cmId,
          name,
          session_type: sType,
          min_grade: gradeVal?.min_grade ?? null,
          max_grade: gradeVal?.max_grade ?? null,
          capacity_override: gradeVal?.capacity_override ?? null,
          participant_goal: budgetVal?.participant_goal ?? null,
          price: isFamily ? null : (own?.price ?? null),
          family_rate_standard: isFamily ? (own?.family_rate_standard ?? null) : null,
          family_rate_infant: isFamily ? (own?.family_rate_infant ?? null) : null,
          priceCmIds: [cmId],
          section,
          pricesDiffer: false,
          readOnly: readOnlyOf(cmId),
          feesLocked: locked && holdsAFee(own),
          feeFrom:
            sType === 'ag'
              ? { rowKey: parentId === null ? null : `session_${parentId}`, name: parentName }
              : null,
        })
      }

      return result
    },
    []
  )

  useEffect(() => {
    setRows(buildRows(sessions, gradeRecords, budgetRecords, facts))
  }, [sessions, gradeRecords, budgetRecords, facts, buildRows])

  useEffect(() => {
    const rec = thresholdRecords?.[0]
    setThreshold(rec && typeof rec.value === 'number' ? rec.value : DEFAULT_THRESHOLD)
  }, [thresholdRecords])

  type EditableField =
    'min_grade' | 'max_grade' | 'capacity_override' | 'participant_goal' | PriceField

  const handleChange = (rowKey: string, field: EditableField, value: string) => {
    // A price of 0 is no price (blank = 0 ruling): it reads as blank, as the server stores it.
    const isPrice = (PRICE_FIELDS as readonly string[]).includes(field)
    const parsed = value === '' || (isPrice && Number(value) === 0) ? null : Number(value)
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, [field]: parsed } : r)))
  }

  // Prices that differ from what is stored, as the endpoint takes them: one entry per session, all in one PUT.
  // An edited row writes to every session it covers; a teen row whose sessions disagree writes its shown price to
  // the sessions that differ, so saving without retyping resolves the "prices differ" note.
  const priceChanges = useMemo(() => {
    if (!pricesEditable) return []
    const origRows = buildRows(sessions, gradeRecords, budgetRecords, facts)
    return rows.flatMap((r) => {
      // An AG fee is its parent's: never written (the server refuses one).
      if (r.readOnly !== null || r.feeFrom !== null) return []
      // A locked row keeps the fee already set; a member with no fee yet takes the row's shown fee (a teen row's
      // CIT/SIT share one fee), which the server accepts as a first fee after Round 1.
      if (r.feesLocked) {
        if (!r.pricesDiffer || PRICE_FIELDS.every((f) => r[f] === null)) return []
        return r.priceCmIds
          .filter((cmId) => !holdsAFee(facts.prices.find((p) => p.cm_id === cmId)))
          .map((cmId) => ({
            cm_id: cmId,
            price: r.price,
            family_rate_standard: r.family_rate_standard,
            family_rate_infant: r.family_rate_infant,
          }))
      }
      const orig = origRows.find((o) => o.rowKey === r.rowKey)
      const edited = PRICE_FIELDS.some((f) => r[f] !== orig?.[f])
      if (!edited && !r.pricesDiffer) return []
      // Auto-unify only writes a price the row actually shows; a blank one must never wipe a stored price.
      if (!edited && PRICE_FIELDS.every((f) => r[f] === null)) return []
      return r.priceCmIds
        .filter((cmId) => {
          if (edited) return true
          const stored = facts.prices.find((p) => p.cm_id === cmId)
          return PRICE_FIELDS.some((f) => (stored?.[f] ?? null) !== r[f])
        })
        .map((cmId) => ({
          cm_id: cmId,
          price: r.price,
          family_rate_standard: r.family_rate_standard,
          family_rate_infant: r.family_rate_infant,
        }))
    })
  }, [pricesEditable, buildRows, sessions, gradeRecords, budgetRecords, facts, rows])

  const hasChanges = useMemo(() => {
    const origRows = buildRows(sessions, gradeRecords, budgetRecords, facts)
    const rowsChanged = rows.some((r) => {
      const orig = origRows.find((o) => o.rowKey === r.rowKey)
      return (
        r.min_grade !== orig?.min_grade ||
        r.max_grade !== orig?.max_grade ||
        r.capacity_override !== orig?.capacity_override ||
        r.participant_goal !== orig?.participant_goal ||
        PRICE_FIELDS.some((f) => r[f] !== orig?.[f])
      )
    })
    const origThreshold = thresholdRecords?.[0]?.value as number | undefined
    const thresholdChanged = threshold !== (origThreshold ?? DEFAULT_THRESHOLD)
    return rowsChanged || thresholdChanged || priceChanges.length > 0
  }, [
    buildRows,
    sessions,
    gradeRecords,
    budgetRecords,
    facts,
    rows,
    threshold,
    thresholdRecords,
    priceChanges,
  ])
  const hasProblems = rows.some((r) => priceProblem(r) !== null)

  const handleSave = async () => {
    setIsSaving(true)
    try {
      // Prices first, in one PUT that is all or nothing. A refusal (the season locked since the page loaded) stops
      // the save here, with the server's own sentence, before any goal is written.
      if (priceChanges.length > 0) await setPrices.mutateAsync(priceChanges)

      // Save grade eligibility config
      for (const row of rows) {
        // Fee-only sections never create or touch config rows, and a read-only row is never written.
        if (!hasGradesAndGoal(row.section) || row.readOnly !== null) continue
        const gradeKey = isTypeRow(row) ? row.rowKey : String(row.cm_id)
        const existingGrade = gradeRecords?.find((r) => r.config_key === gradeKey)

        // Skip rows with no grade values set
        if (
          row.min_grade === null &&
          row.max_grade === null &&
          row.capacity_override === null &&
          !existingGrade
        )
          continue

        const gradePayload = {
          category: 'session_availability',
          subcategory: String(currentYear),
          config_key: gradeKey,
          value: {
            min_grade: row.min_grade,
            max_grade: row.max_grade,
            capacity_override: row.capacity_override,
          },
        }
        if (existingGrade?.id) {
          await pb.collection('config').update(existingGrade.id, gradePayload)
        } else {
          await pb.collection('config').create(gradePayload)
        }
      }

      // Save threshold
      const thresholdPayload = {
        category: 'session_availability',
        subcategory: String(currentYear),
        config_key: 'limited_threshold',
        value: threshold,
      }
      const existingThresholdId = thresholdRecords?.[0]?.id
      if (existingThresholdId) {
        await pb.collection('config').update(existingThresholdId, thresholdPayload)
      } else {
        await pb.collection('config').create(thresholdPayload)
      }

      // Save budget config
      for (const row of rows) {
        if (!hasGradesAndGoal(row.section) || row.readOnly !== null) continue
        const budgetKey = isTypeRow(row) ? row.rowKey : `session_${row.cm_id}`
        const existingBudget = budgetRecords?.find((r) => r.config_key === budgetKey)

        if (row.participant_goal === null && !existingBudget) continue

        const stored = existingBudget?.value
        const budgetPayload = {
          category: 'budget',
          subcategory: String(currentYear),
          config_key: budgetKey,
          // Merge, never replace: the row may still hold keys this screen does not edit (the old
          // `session_fee`, until the season carry drops it on the owner's say-so).
          value: {
            ...(stored !== null && typeof stored === 'object'
              ? (stored as Record<string, unknown>)
              : {}),
            participant_goal: row.participant_goal,
          },
        }
        if (existingBudget?.id) {
          await pb.collection('config').update(existingBudget.id, budgetPayload)
        } else {
          await pb.collection('config').create(budgetPayload)
        }
      }

      // Forecast also sits in the API's 2 h server-side metrics_cache, so clear
      // it BEFORE the invalidations below trigger a refetch, or the refetch
      // reads the stale cached body. Best-effort: a failed clear must not turn
      // a saved config into a reported failure.
      await invalidateServerCaches()
      await Promise.all([
        // This table's own reads, and Import from last year's copy of the same rows.
        invalidateRegistrationConfigQueries(queryClient, currentYear),
        // Metrics views read this config server-side; refetch them so edits show
        // without a hard refresh (prefix-match across all years/params).
        queryClient.invalidateQueries({ queryKey: queryKeys.forecastRoot() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.todayRoot() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sessionAvailabilityRoot() }),
      ])
      toast.success('Session config saved')
    } catch (error) {
      toast.error(`Failed to save: ${error instanceof Error ? error.message : 'Unknown error'}`)
    } finally {
      setIsSaving(false)
    }
  }

  // The table waits for the season facts too: they say which sessions are not running, so listing before they
  // arrive would show sessions that then disappear (or, on a failed read, every session).
  if (sessionsLoading || gradeLoading || thresholdLoading || budgetLoading || factsLoading) {
    return <LoadingBlock variant="admin">Loading session config...</LoadingBlock>
  }

  const queryError = sessionsError ?? gradeError ?? thresholdError ?? budgetError ?? factsError
  if (queryError) {
    return (
      <div className="flex items-center justify-center py-8 text-red-600 dark:text-red-400">
        <AlertCircle className="mr-2 h-5 w-5" />
        <span className="text-sm">Failed to load session config: {queryError.message}</span>
      </div>
    )
  }

  const inSection = (section: RegistrationSection) => rows.filter((r) => r.section === section)
  const summerRows = inSection('summer')
  const questRows = inSection('quest')
  const teenRows = inSection('teen')
  const familyRows = inSection('family')
  const adultRows = inSection('adult')
  const dtmRows = inSection('downTheMountain')

  /** The fee a row shows: its own, or for an AG row its parent row's as it stands (typed edits included). */
  const shownFee = (row: SessionRow, field: PriceField): number | null => {
    if (row.feeFrom === null) return row[field]
    const parent = rows.find((r) => r.rowKey === row.feeFrom?.rowKey)
    return parent === undefined ? row[field] : parent[field]
  }

  const priceInput = (row: SessionRow, field: PriceField, idBase: string, column: string) => (
    <div className="flex items-center justify-center gap-1">
      <span className="text-muted-foreground text-sm">$</span>
      <input
        type="number"
        min={0}
        step={1}
        value={shownFee(row, field) ?? ''}
        disabled={
          !pricesEditable || row.readOnly !== null || row.feesLocked || row.feeFrom !== null
        }
        onChange={(e) => handleChange(row.rowKey, field, e.target.value)}
        aria-labelledby={`${idBase} ${column}`}
        className={`${KIT_FIELD_LOOKS.adminCell} w-24`}
      />
    </div>
  )

  /** The row header: the name, and any mark (read-only reason, teen fees that differ) and fee problem under it. */
  const rowHeader = (row: SessionRow, idBase: string) => (
    <th scope="row" className={LOOK.thFirst}>
      {/* The inputs' names read the session's name alone (aria-labelledby), never its mark or problem. */}
      <span id={idBase}>{row.name}</span>
      {row.readOnly !== null && (
        <span className="ml-2">
          <StatusPill tone="muted" title={READ_ONLY_WORDS[row.readOnly][1]}>
            {READ_ONLY_WORDS[row.readOnly][0]}
          </StatusPill>
        </span>
      )}
      {row.feeFrom !== null && (
        <div
          className="text-muted-foreground text-xs font-normal"
          title="An AG session's fee is always its parent session's: it is shown here and never saved."
        >
          {row.feeFrom.name === null ? 'fee from its parent: none' : `fee from ${row.feeFrom.name}`}
        </div>
      )}
      {row.pricesDiffer && (
        <div>
          <StatusPill
            tone="amber"
            title="These sessions hold different fees. The row shows the first; a save writes it to them all."
          >
            fees differ
          </StatusPill>
        </div>
      )}
      {priceProblem(row) !== null && (
        <p className="text-xs font-normal text-red-600 dark:text-red-400">{priceProblem(row)}</p>
      )}
    </th>
  )

  // Each input cell centres its box under the centred column heading.
  const CELL = `${LOOK.td} text-center`

  const renderRow = (row: SessionRow) => {
    const idBase = isTypeRow(row) ? `session-${row.rowKey}` : `session-${row.cm_id}`
    const readOnly = row.readOnly !== null
    return (
      <tr key={row.rowKey} className={LOOK.row}>
        {rowHeader(row, idBase)}
        <td className={CELL}>
          <NativeSelect
            value={row.min_grade ?? ''}
            disabled={readOnly}
            onChange={(e) => handleChange(row.rowKey, 'min_grade', e.target.value)}
            aria-labelledby={`${idBase} col-min-grade`}
            look="gradeCell"
            className="w-20"
          >
            <option value="" />
            {Array.from({ length: 11 }, (_, i) => i + 2).map((g) => (
              <option key={g} value={g}>
                {formatGradeOrdinal(g)}
              </option>
            ))}
          </NativeSelect>
        </td>
        <td className={CELL}>
          <NativeSelect
            value={row.max_grade ?? ''}
            disabled={readOnly}
            onChange={(e) => handleChange(row.rowKey, 'max_grade', e.target.value)}
            aria-labelledby={`${idBase} col-max-grade`}
            look="gradeCell"
            className="w-20"
          >
            <option value="" />
            {Array.from({ length: 11 }, (_, i) => i + 2).map((g) => (
              <option key={g} value={g}>
                {formatGradeOrdinal(g)}
              </option>
            ))}
          </NativeSelect>
        </td>
        <td className={CELL}>
          <input
            type="number"
            min={0}
            value={row.capacity_override ?? ''}
            disabled={readOnly}
            onChange={(e) => handleChange(row.rowKey, 'capacity_override', e.target.value)}
            aria-labelledby={`${idBase} col-cap-override`}
            className={`${KIT_FIELD_LOOKS.adminCell} w-16`}
          />
        </td>
        <td className={CELL}>
          <input
            type="number"
            min={0}
            value={row.participant_goal ?? ''}
            disabled={readOnly}
            onChange={(e) => handleChange(row.rowKey, 'participant_goal', e.target.value)}
            aria-labelledby={`${idBase} col-participant-goal`}
            className={`${KIT_FIELD_LOOKS.adminCell} w-24`}
          />
        </td>
        <td className={CELL}>{priceInput(row, 'price', idBase, 'col-fee')}</td>
      </tr>
    )
  }

  /** A fee-only row (Family Camp, Adult Programs, Down the Mountain): the fee inputs sit right after the name. */
  const renderFeeRow = (row: SessionRow, columns: Array<[PriceField, string]>) => {
    const idBase = `session-${row.cm_id}`
    return (
      <tr key={row.rowKey} className={LOOK.row}>
        {rowHeader(row, idBase)}
        {columns.map(([field, column]) => (
          <td key={field} className={CELL}>
            {priceInput(row, field, idBase, column)}
          </td>
        ))}
        <td colSpan={feeFill(columns.length)} />
      </tr>
    )
  }

  const SECTION_HEADING = LOOK.groupCell
  /** A graded section's heading row (Summer, Quests, Teen Programs): it spans the table under the column heads. */
  const gradedSection = (label: string, sectionRows: SessionRow[]) =>
    sectionRows.length > 0 && (
      <>
        <tr>
          <td colSpan={TABLE_COLUMNS} className={SECTION_HEADING}>
            {label}
          </td>
        </tr>
        {sectionRows.map(renderRow)}
      </>
    )
  const feeHeader = (id: string, label: string) => (
    <th key={id} id={id} className="px-2 pt-4 pb-2 text-center font-medium">
      {label}
    </th>
  )
  const feeSection = (
    label: string,
    sectionRows: SessionRow[],
    headers: Array<[string, string]>,
    columns: Array<[PriceField, string]>
  ) =>
    sectionRows.length > 0 && (
      <>
        <tr>
          <td className={SECTION_HEADING}>{label}</td>
          {headers.map(([id, text]) => feeHeader(id, text))}
          <td colSpan={feeFill(headers.length)} />
        </tr>
        {sectionRows.map((r) => renderFeeRow(r, columns))}
      </>
    )

  return (
    <div className="border-border mt-6 rounded-xl border p-4 sm:p-6">
      <div className="mb-4 flex items-center gap-3">
        <Grid2x2 className="text-forest-600 dark:text-forest-400 h-5 w-5" />
        <div>
          <h3 className="text-base font-semibold">Session Config — {currentYear}</h3>
          <p className="text-muted-foreground text-sm">
            Grades and goals for camp and teens; fees for every running session.
          </p>
        </div>
      </div>

      {pricesLocked && (
        <p className="text-muted-foreground mb-4 text-xs">
          Round 1 has posted: fees already set are read-only, and a session with no fee yet can take
          its first. Goals and grades still edit.
        </p>
      )}

      {/* Threshold */}
      <div className="mb-6 flex items-center gap-3">
        <label htmlFor="threshold" className="text-sm font-medium">
          Limited Space Threshold (%)
        </label>
        <input
          id="threshold"
          type="number"
          min={0}
          max={100}
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          className={`${KIT_FIELD_LOOKS.adminMuted} w-20`}
        />
      </div>

      {/* Combined table */}
      <div className="overflow-x-auto">
        <table className={LOOK.table}>
          <thead>
            <tr className={LOOK.headRow}>
              <th className={LOOK.thFirst}>Session</th>
              <th id="col-min-grade" className={LOOK.th}>
                Min Grade
              </th>
              <th id="col-max-grade" className={LOOK.th}>
                Max Grade
              </th>
              <th id="col-cap-override" className={LOOK.th}>
                Cap. Override
              </th>
              <th id="col-participant-goal" className={LOOK.th}>
                Participant Goal
              </th>
              <th id="col-fee" className={LOOK.th}>
                Fee
              </th>
            </tr>
          </thead>
          <tbody>
            {gradedSection('Summer', summerRows)}
            {gradedSection('Quests', questRows)}
            {gradedSection('Teen Programs', teenRows)}
            {feeSection(
              'Family Camp',
              familyRows,
              [
                ['col-family-fee', 'Fee'],
                ['col-family-infant-fee', 'Infant fee'],
              ],
              [
                ['family_rate_standard', 'col-family-fee'],
                ['family_rate_infant', 'col-family-infant-fee'],
              ]
            )}
            {feeSection(
              'Adult Programs',
              adultRows,
              [['col-adult-fee', 'Fee']],
              [['price', 'col-adult-fee']]
            )}
            {feeSection(
              'Down the Mountain',
              dtmRows,
              [['col-dtm-fee', 'Fee']],
              [['price', 'col-dtm-fee']]
            )}
          </tbody>
        </table>
      </div>

      {hasChanges && (
        <div className="mt-4 flex justify-end">
          <button
            onClick={handleSave}
            disabled={isSaving || hasProblems}
            className="bg-forest-600 hover:bg-forest-700 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors"
          >
            {isSaving ? (
              <>
                <Spinner size="4" /> Saving...
              </>
            ) : (
              <>
                <Save className="h-4 w-4" /> Save Config
              </>
            )}
          </button>
        </div>
      )}
    </div>
  )
}
