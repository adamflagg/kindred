/**
 * Day1Page - First-24-hour registration analysis per tier opening.
 *
 * Each phase counts the campers who applied from its opening date until 9am the next
 * morning (owner, 2026-12-22), by when the family sent the application in, not when they
 * started it (owner, 2026-12-23): everyone who applied, each once, whatever happened to the
 * application since. A numbered note under the table says so.
 *
 * Honors the shared metrics session picker (like every other registration
 * page): the picker's session_types, single session and duration flow into the
 * Day 1 query, so "All Summer" includes teens, "Teens" scopes to SCIT/TLI, and a
 * single session shows its own first-24-hour sign-ups against the matching
 * session in prior years (renames matched server-side), plus the embedded
 * sessions added to it, which a line above the cards names.
 *
 * Shows:
 * - Loud cards (one per tier: priority/early/open) with current year totals
 * - Comparison table with a row per program in scope, then Total, across tiers and years. The
 *   server lists only the programs in scope: one outside it has no row (a 0 there read as "no
 *   sign-ups"), and one in scope with none shows 0
 * - Delta indicators vs prior year
 * - Approximate count indicators when data is reconstructed
 */

import { formatShortDate } from '../../../kit/dates'
import { TABLE_LOOK, startsGroup } from '../../../kit/tableLooks'
import { KIT_TH_GREY } from '../../../kit/tokens'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import { formatCount, formatSignedCount } from '../../../utils/numberFormat'
import { useMemo, type ComponentProps } from 'react'
import { LoudCard, type LoudTone } from '../../../kit/Tiles'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useDay1 } from '../../../hooks/useDay1'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { usePickedName } from '../../../hooks/useAddedIn'
import { FileNotes } from '../../../components/metrics/fileNotes'
import { NotComparedLine } from '../../../components/metrics/NotComparedLine'
import { notComparedInFiles, notComparedNote } from '../../../utils/notCompared'
import { AddedInSeasonsLine } from '../../../components/metrics/AddedInLine'
import { QueryGuard } from '../../../kit/QueryGuard'
import { DefinitionNotes, DefRef, type DefinitionNote } from '../../../kit/DefinitionNotes'
import type { Day1Response, Day1TierData, Day1YearData } from '../../../types/day1'

const LOOK = TABLE_LOOK.figures
const THIS_YEAR = LOOK.thNum
  .replace(KIT_TH_GREY, 'text-foreground')
  .replace('font-semibold', 'font-bold')
const PAST_YEAR = LOOK.thNum.replace('font-semibold', 'font-normal')
/** The years of one phase are a group: its first column takes the firmer line. */
const group = (classes: string, column: number) => (column === 0 ? startsGroup(classes) : classes)

const DAY1_NOTE =
  'Counts each camper who applied from the opening day until 9am the next morning, by when the family sent the application in, not when they started the form. Waitlisted and not yet approved campers are included; an unfinished registration is not. A camper in two programs counts in both rows and once in Total.'
const DAY1_NOTES: readonly DefinitionNote[] = [{ n: 1, text: DAY1_NOTE }]

/** Each phase's colour on the kit's loud card. */
const TIER_TONE: Record<string, LoudTone> = {
  priority: 'purple',
  early: 'blue',
  open: 'emerald',
}

/** Find a tier in a year's data by tier name */
function findTier(tiers: Day1TierData[], tier: string): Day1TierData | undefined {
  return tiers.find((t) => t.tier === tier)
}

/** Get count for a category within a tier, or null if missing */
function getCategoryCount(tier: Day1TierData | undefined, category: string): number | null {
  if (!tier) return null
  const cat = tier.categories.find((c) => c.category === category)
  return cat ? cat.count : null
}

/** Format a count value */
function fmtCount(value: number | null): string {
  if (value === null) return 'n/a'
  return formatCount(value)
}

/** Check if a tier's registration window hasn't started yet */
function isFutureTier(tier: Day1TierData): boolean {
  return new Date(tier.window_start).getTime() > Date.now()
}

/** Format date as "Mon DD" (e.g., "Jan 15") */
function fmtDate(dateStr: string): string {
  return formatShortDate(dateStr)
}

/** The change on the prior year, an arrow and a signed count; empty when either side is missing. */
function formatDelta(current: number | null, prior: number | null): string {
  if (current === null || prior === null) return ''
  const diff = current - prior
  if (diff === 0) return '0'
  return `${diff > 0 ? '\u25B2' : '\u25BC'} ${formatSignedCount(diff)}`
}

/** The words and numbers of one phase's loud card; the kit's `LoudCard` draws them. */
function loudCardProps(
  tier: Day1TierData,
  priorYears: Day1YearData[]
): ComponentProps<typeof LoudCard> {
  const upcoming = isFutureTier(tier)
  const atCamp = getCategoryCount(tier, 'at_camp')
  const quest = getCategoryCount(tier, 'quest')
  const teen = getCategoryCount(tier, 'teen')

  // Find prior year data for delta
  const priorYear = priorYears.length > 0 ? priorYears[0] : undefined
  const priorTier = priorYear ? findTier(priorYear.tiers, tier.tier) : undefined
  const priorTotal = priorTier?.total.count ?? null
  // Without what that season cancelled, which this one's own figure keeps
  const comparedTier = priorYear?.this_year ? findTier(priorYear.this_year, tier.tier) : tier
  const delta = formatDelta(comparedTier?.total.count ?? null, priorTotal)

  // Build prior year summary string
  const priorSummaries = priorYears
    .map((py) => {
      const pt = findTier(py.tiers, tier.tier)
      if (!pt) return null
      return `${py.year}: ${formatCount(pt.total.count)}`
    })
    .filter(Boolean)

  const breakdown: Array<{ label: string; value: string }> = []
  if (atCamp !== null) breakdown.push({ label: 'At Camp', value: fmtCount(atCamp) })
  if (quest !== null) breakdown.push({ label: 'Quest', value: fmtCount(quest) })
  if (teen !== null) breakdown.push({ label: 'Teens', value: fmtCount(teen) })

  // Delta vs prior year
  const change = delta && priorYear ? `${delta} vs ${String(priorYear.year)}` : undefined

  return {
    tone: TIER_TONE[tier.tier] ?? 'emerald',
    title: tier.tier_label,
    date: fmtDate(tier.date),
    chip: 'First 24 hours',
    upcoming: upcoming ? { title: 'Upcoming', note: 'Registration not yet open' } : undefined,
    figure: fmtCount(tier.total.count),
    breakdown,
    change,
    footnote: priorSummaries.length > 0 ? priorSummaries.join(' \u00B7 ') : undefined,
  }
}

/** Column header labels for the comparison table */
const TIER_LABELS: Array<{ tier: string; label: string }> = [
  { tier: 'priority', label: 'Priority' },
  { tier: 'early', label: 'Early' },
  { tier: 'open', label: 'Open' },
]

interface ComparisonTableProps {
  data: Day1Response
  currentYear: number
}

function ComparisonTable({ data, currentYear }: ComparisonTableProps) {
  const csvFile = useCsvFilename()
  // A row per program the server lists, which is the picked scope (every tier and year lists the same).
  const rowCategories = useMemo(
    () => [
      ...(data.tiers[0]?.categories ?? []).map((c) => ({ key: c.category, label: c.label })),
      { key: 'total', label: 'Total' },
    ],
    [data.tiers]
  )

  // Build ordered year list: current year first, then prior years
  const years = useMemo(() => {
    const result = [currentYear]
    for (const py of data.prior_years) {
      result.push(py.year)
    }
    return result
  }, [currentYear, data.prior_years])

  // Build a lookup: { [tier]: { [year]: Day1TierData } }
  const tierByYear = useMemo(() => {
    const lookup: Record<string, Record<number, Day1TierData>> = {}
    for (const tl of TIER_LABELS) {
      const tierMap: Record<number, Day1TierData> = {}
      // Current year
      const currentTier = findTier(data.tiers, tl.tier)
      if (currentTier) tierMap[currentYear] = currentTier
      // Prior years
      for (const py of data.prior_years) {
        const pyTier = findTier(py.tiers, tl.tier)
        if (pyTier) tierMap[py.year] = pyTier
      }
      lookup[tl.tier] = tierMap
    }
    return lookup
  }, [data, currentYear])

  /** Get cell value for a row/tier/year combination */
  function getCellValue(
    rowKey: string,
    tierKey: string,
    year: number
  ): { display: string; isCurrentYear: boolean } {
    const tier = tierByYear[tierKey]?.[year]
    const isCurrentYear = year === currentYear

    if (!tier) return { display: 'n/a', isCurrentYear }

    // Check if future tier (only for current year)
    if (isCurrentYear && isFutureTier(tier)) {
      return { display: 'Upcoming', isCurrentYear }
    }

    if (rowKey === 'total') {
      return { display: fmtCount(tier.total.count), isCurrentYear }
    }

    const count = getCategoryCount(tier, rowKey)
    return { display: fmtCount(count), isCurrentYear }
  }

  // The CSV is the matrix flattened: one row per tier and year, a column per category (#3207 PR 10).
  const csvRows = TIER_LABELS.flatMap((tl) =>
    years.map((year) => {
      const tier = tierByYear[tl.tier]?.[year]
      const state = !tier ? '' : year === currentYear && isFutureTier(tier) ? 'Upcoming' : null
      return [
        tl.label,
        year,
        ...rowCategories.map((row) =>
          state !== null || !tier
            ? state
            : row.key === 'total'
              ? tier.total.count
              : getCategoryCount(tier, row.key)
        ),
      ]
    })
  )

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <TableExportButtons
          filename={csvFile(currentYear, 'Day 1 registration')}
          headers={['Tier', 'Year', ...rowCategories.map((row) => row.label)]}
          rows={csvRows}
        />
      </div>
      <div className={LOOK.frame}>
        <table className={LOOK.table}>
          <thead>
            {/* Tier group headers */}
            <tr>
              <th className={LOOK.th} />
              {TIER_LABELS.map((tl) => (
                <th key={tl.tier} colSpan={years.length} className={startsGroup(LOOK.thMid)}>
                  {tl.label}
                </th>
              ))}
            </tr>
            {/* Year sub-headers */}
            <tr>
              <th className={LOOK.th} />
              {TIER_LABELS.map((tl) =>
                years.map((year, yi) => (
                  <th
                    key={`${tl.tier}-${year}`}
                    className={group(year === currentYear ? THIS_YEAR : PAST_YEAR, yi)}
                  >
                    {year}
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {rowCategories.map((row) => (
              <tr key={row.key} className={LOOK.rowMid}>
                <td className={row.key === 'total' ? LOOK.totalCell : LOOK.tdWrap}>{row.label}</td>
                {TIER_LABELS.map((tl) =>
                  years.map((year, yi) => {
                    const { display, isCurrentYear } = getCellValue(row.key, tl.tier, year)
                    return (
                      <td
                        key={`${tl.tier}-${year}-${row.key}`}
                        className={group(
                          row.key === 'total'
                            ? `${LOOK.totalNum} ${isCurrentYear ? '' : 'text-muted-foreground'}`
                            : `${LOOK.tdNum} ${isCurrentYear ? 'font-bold' : 'text-muted-foreground'}`,
                          yi
                        )}
                      >
                        {display}
                      </td>
                    )
                  })
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** The cards and the table show one phase at a time; the server counts what was added over all of them. */
const ADDED_IN_NOTE = 'Numbers in brackets count all three phases together.'

/** With one session picked: names what each earlier season added to it. */
function AddedInBySeason({ data }: { data: Day1Response }) {
  const name = usePickedName()
  if (name === null) return null
  const seasons = data.prior_years.map((py) => ({ year: py.year, added: py.added_in ?? [] }))
  return <AddedInSeasonsLine name={name} year={data.year} seasons={seasons} note={ADDED_IN_NOTE} />
}

/** A season of which a cancellation leaves nothing has no figure here, never 0. */
const withoutNothing = (data: Day1Response): Day1Response => ({
  ...data,
  prior_years: data.prior_years.map((py) =>
    py.not_compared?.nothing_left ? { ...py, tiers: [] } : py
  ),
})

/** What is in no change, in one note: last year's facts, and the year before's where this season cancelled it too. */
function notComparedIn({ year, prior_years: [last, older] }: Day1Response) {
  return notComparedNote(
    'day1',
    last?.not_compared && { ...last.not_compared, two_year: older?.not_compared?.prior ?? [] },
    { year, otherYear: year - 1 }
  )
}

export default function Day1Page() {
  const { currentYear } = useCurrentYear()
  const { sessionTypesParam, pickedSessions, durationParam } = useMetricsSession()
  const { data, isLoading, error, refetch, isPlaceholderData } = useDay1(
    currentYear,
    sessionTypesParam,
    {
      sessionCmId: pickedSessions ?? undefined,
      duration: durationParam,
    }
  )

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Day 1 Registration</h2>
        <p className="text-muted-foreground text-sm">
          Campers who applied in the first 24 hours of each registration phase
          <DefRef n={1} title={DAY1_NOTE} />
        </p>
      </div>

      <QueryGuard
        onRetry={() => void refetch()}
        isPlaceholderData={isPlaceholderData}
        loadingLabel={String(currentYear)}
        isLoading={isLoading}
        error={error}
        data={data}
        label="Day 1 registration"
        emptyMessage="No Day 1 registration data available"
      >
        {(read) => {
          const day1Data = withoutNothing(read)
          return (
            <div className="space-y-6">
              <NotComparedLine note={notComparedIn(read)} />
              {day1Data.prior_years.some((py) => (py.added_in?.length ?? 0) > 0) && (
                <AddedInBySeason data={day1Data} />
              )}

              {/* Loud cards: this page's alone (rule 31) */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3" data-tour="reg-day1-summary">
                {day1Data.tiers.map((tier) => (
                  <LoudCard key={tier.tier} {...loudCardProps(tier, day1Data.prior_years)} />
                ))}
              </div>

              {/* Comparison table */}
              {day1Data.tiers.length > 0 && (
                <div>
                  <h3 className="text-muted-foreground mb-3 text-sm font-semibold uppercase">
                    Year-over-Year Comparison
                  </h3>
                  <FileNotes value={notComparedInFiles(notComparedIn(read))}>
                    <ComparisonTable data={day1Data} currentYear={currentYear} />
                  </FileNotes>
                </div>
              )}

              <DefinitionNotes notes={DAY1_NOTES} />
            </div>
          )
        }}
      </QueryGuard>
    </div>
  )
}
