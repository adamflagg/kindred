/**
 * The unresolved-cabin-name work queue.
 *
 * When ingest meets a cabin string with no alias it records it here rather
 * than dropping it or raising (spec §3.8). This surface turns each row into
 * one click: pick the unit(s) it means, and the real alias row is created.
 *
 * Picking two or more units denotes a MERGE — a string like "<building> 1and2"
 * means the two rooms bound into one bookable slot, not a third room.
 *
 * A row's name can already have an alias for OTHER years (a building renamed,
 * or a name reused). Mapping it then must not overlap that alias, or the
 * resolver resolves neither (aliasRules.ts, guardAliasOverlap). Such a row
 * shows editable years pre-filled to the free gap, and when the units picked
 * are the ones that alias already names, offers to extend it instead — one
 * alias per name rather than two with the same units.
 *
 * SEASONS: the one picked in the header and the one before it, with a line on top
 * that says which (kindred#2762). The number on the tab counts the same rows.
 *
 * SCOPE: this reads `lodging_ingest_issues` filtered to `kind =
 * "unresolved_alias"`. The other six kinds (ambiguous session, unknown party,
 * write failure…) are real ingest problems but none is fixable by mapping a
 * name to a unit, so offering that action against them would be a dead end.
 * They are deliberately not shown here.
 */
import { KIT_BTN, KIT_BTN2 } from '../../../kit/tokens'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Info } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import toast from '../../../kit/toast'
import { EmptyPanel, StateLine } from '../../../kit/States'

import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useLodgingAliases } from '../../../hooks/useLodgingAliases'
import { useLodgingUnits } from '../../../hooks/useLodgingUnits'
import { useUnresolvedNames } from '../../../hooks/useUnresolvedNames'
import {
  extendAliasForIssue,
  ignoreIngestIssue,
  mapUnresolvedAlias,
} from '../../../services/lodgingCrud'
import type {
  LodgingAliasRecord,
  LodgingIngestIssueRecord,
  LodgingUnitRecord,
} from '../../../types/lodging'
import { invalidateLodgingRegistryQueries } from '../../../utils/queryKeys'
import { QueryGuard } from '../../../kit/QueryGuard'
import { AliasUnitPicker } from './AliasUnitPicker'
import {
  aliasLookupKey,
  extendWindowToCover,
  findAliasConflicts,
  formatAliasYears,
  freeWindowAround,
} from './aliasRules'
import { LABEL } from './lodgingStyles'
import { Card } from '../../../kit/CardSurface'
import { KIT_FIELD_MARKS } from '../../../kit/fieldLooks'
import { KIT_FIELD } from '../../../kit/tokens'

/** Recorded on the queue row so an ignored entry says why, not just that. */
const NOT_A_CABIN_NOTE = 'Marked by an admin as not a cabin name.'

export function UnresolvedAliasQueue() {
  const queryClient = useQueryClient()
  const { currentYear } = useCurrentYear()

  // RENDER guard for the reads below, which each gate their own fetch on it. A
  // disabled TanStack query is `isLoading === false` with `data === undefined`,
  // indistinguishable from a settled empty result: a cold load would read as
  // genuinely nothing to resolve.
  const yearReady = currentYear > 0

  const queueQuery = useUnresolvedNames()
  // A name is mapped to its own season's units: an alias resolves only in a
  // season its unit has a record for.
  const rows = queueQuery.data ?? []
  const thisSeason = useLodgingUnits()
  const lastSeason = useLodgingUnits({
    year: currentYear - 1,
    enabled: yearReady && rows.some((row) => row.year !== currentYear),
  })
  const aliasesQuery = useLodgingAliases()

  // What a row's form needs stays, once here, when a later read of it fails: the
  // form keeps the pick, under one line. A first read that fails is told on the row.
  // Only what a listed row uses: a season with no row left is not read again.
  const formReads = [
    ...(rows.length > 0 ? [aliasesQuery] : []),
    ...(rows.some((row) => row.year === currentYear) ? [thisSeason] : []),
    ...(rows.some((row) => row.year !== currentYear) ? [lastSeason] : []),
  ]
  const staleRead = formReads.find((read) => read.isError && read.data !== undefined)

  const refresh = () => {
    invalidateLodgingRegistryQueries(queryClient)
  }

  const handleIgnore = async (row: LodgingIngestIssueRecord) => {
    try {
      await ignoreIngestIssue(row.id, NOT_A_CABIN_NOTE)
      toast.success('Marked as not a cabin name')
      refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update the queue')
    }
  }

  const notACabin = (row: LodgingIngestIssueRecord) => (
    <button type="button" onClick={() => void handleIgnore(row)} className={KIT_BTN2}>
      Not a cabin
    </button>
  )

  return (
    <QueryGuard
      isLoading={queueQuery.isLoading || !yearReady}
      error={queueQuery.error ?? staleRead?.error ?? null}
      data={queueQuery.data}
      label="unresolved cabin names"
      onRetry={() => {
        for (const read of [queueQuery, ...formReads]) if (read.isError) void read.refetch()
      }}
      emptyMessage="No unresolved cabin names. Other kinds of ingest issue are not shown here."
    >
      {() =>
        rows.length === 0 ? (
          // QueryGuard's emptyMessage only fires on `!data`, and an empty array
          // is truthy — without this the settled-empty case renders a blank
          // page, which reads as a broken feature rather than a clean queue.
          <EmptyPanel
            title="No unresolved cabin names."
            detail="Other kinds of ingest issue are not shown here."
          />
        ) : (
          <div className="flex flex-col gap-4">
            <p data-testid="unresolved-names-seasons" className="text-muted-foreground text-sm">
              {seasonsLine(rows, currentYear)}
            </p>
            {rows.map((row) => {
              const unitsQuery = row.year === currentYear ? thisSeason : lastSeason
              const unitsFailed = unitsQuery.isError && unitsQuery.data === undefined
              const aliasesFailed = aliasesQuery.isError && aliasesQuery.data === undefined
              return (
                <Card key={row.id} pad="4" className="flex flex-col gap-3">
                  <div>
                    <p className="text-foreground font-mono text-sm font-semibold">
                      {row.raw_value}
                    </p>
                    <p className="text-muted-foreground text-xs">{row.source_field}</p>
                    <p className="text-muted-foreground text-xs">
                      Seen {row.occurrences}× · {row.year}
                    </p>
                  </div>

                  {/* The picker is this screen's only mapping action, so a failed
                    fetch has to say so. Coerced to [], the row renders with
                    nothing to pick and a disabled button, which reads as the
                    queue being broken rather than as a fetch that failed. The
                    alias list is needed too: without it a mapping cannot be
                    checked against the name's other aliases. "Not a cabin"
                    still works — it needs neither. */}
                  {unitsFailed || aliasesFailed ? (
                    <>
                      <StateLine tone="error">
                        {unitsFailed
                          ? 'The units could not be loaded, so this name cannot be mapped right now.'
                          : 'The cabin-name aliases could not be loaded, so this name cannot be mapped right now.'}
                      </StateLine>
                      <div>{notACabin(row)}</div>
                    </>
                  ) : unitsQuery.isLoading || aliasesQuery.isLoading || !yearReady ? (
                    <>
                      <StateLine loading>Loading units…</StateLine>
                      <div>{notACabin(row)}</div>
                    </>
                  ) : (
                    <MappingControls
                      row={row}
                      openRows={rows}
                      units={unitsQuery.items}
                      aliases={aliasesQuery.data ?? []}
                      onDone={refresh}
                      secondaryAction={notACabin(row)}
                    />
                  )}
                </Card>
              )
            })}
          </div>
        )
      }
    </QueryGuard>
  )
}

/** "3 names wait: 2 from 2027 and 1 from last season, 2026." */
function seasonsLine(rows: LodgingIngestIssueRecord[], season: number): string {
  const current = rows.filter((row) => row.year === season).length
  const earlier = rows.length - current
  const last = `last season, ${String(season - 1)}`
  const wait = rows.length === 1 ? '1 name waits' : `${String(rows.length)} names wait`
  if (current > 0 && earlier > 0) {
    return `${wait}: ${String(current)} from ${String(season)} and ${String(earlier)} from ${last}.`
  }
  const all = rows.length === 1 ? '' : 'all '
  return `${wait}, ${all}from ${current > 0 ? String(season) : last}.`
}

/** Unit codes are the cross-season identity: an alias stores whichever season's ids it was written with. */
function sameCodes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')
}

/**
 * Pick units for one row, and the years to map them for.
 *
 * Mounted only once units AND aliases have loaded, so the pre-filled years
 * below are computed from the real alias list rather than an empty one.
 */
function MappingControls({
  row,
  openRows,
  units,
  aliases,
  onDone,
  secondaryAction,
}: {
  row: LodgingIngestIssueRecord
  /** Every listed row: one alias also answers the same name in another season it covers. */
  openRows: LodgingIngestIssueRecord[]
  units: LodgingUnitRecord[]
  aliases: LodgingAliasRecord[]
  onDone: () => void
  /** "Not a cabin" — sits beside the map button, as it always has. */
  secondaryAction: ReactNode
}) {
  const key = aliasLookupKey(row.raw_value)
  const sameName = aliases.filter((alias) => aliasLookupKey(alias.alias_string) === key)
  const covering = sameName.filter(
    (alias) =>
      (alias.valid_from_year <= 0 || alias.valid_from_year <= row.year) &&
      (alias.valid_to_year <= 0 || row.year <= alias.valid_to_year)
  )
  const free = freeWindowAround(aliases, row.raw_value, row.year)

  const [members, setMembers] = useState<string[]>([])
  // `year` is the camp year the string was seen in, and is the only year
  // dimension on the row: first_seen/last_seen are ingest-RUN timestamps, so
  // neither can open the alias's validity window. The end stops short of any
  // later alias for the same name.
  const [fromYear, setFromYear] = useState(String(row.year))
  const [toYear, setToYear] = useState(free && free.to > 0 ? String(free.to) : '')
  const [isSaving, setIsSaving] = useState(false)

  const codeOf = new Map(units.map((unit) => [unit.id, unit.code]))
  const pickedCodes = members.map((id) => codeOf.get(id) ?? id)
  const extendable =
    members.length === 0
      ? undefined
      : sameName.find(
          (alias) =>
            !covering.includes(alias) &&
            sameCodes(
              (alias.expand?.member_units ?? []).map((unit) => unit.code),
              pickedCodes
            )
        )
  const extendYears = extendable ? extendWindowToCover(extendable, aliases, row.year) : null

  const from = Number.parseInt(fromYear, 10) || 0
  const to = Number.parseInt(toYear, 10) || 0
  const clash = findAliasConflicts(aliases, {
    alias_string: row.raw_value,
    valid_from_year: from,
    valid_to_year: to,
  }).blocking[0]
  const inverted = from > 0 && to > 0 && from > to
  const missesRowYear = (from > 0 && from > row.year) || (to > 0 && to < row.year)
  const yearsInvalid = clash !== undefined || inverted
  const yearProblem = inverted
    ? 'The first year cannot be after the last.'
    : clash
      ? `Overlaps “${clash.alias_string}” (${formatAliasYears(clash.valid_from_year, clash.valid_to_year)}). Neither would resolve in the shared years.`
      : missesRowYear
        ? `These years leave out ${String(row.year)}, so this name would stay unresolved.`
        : ''

  /** The other listed rows of this name in the years the alias will cover. */
  const alsoAnswered = (first: number, last: number) =>
    openRows
      .filter(
        (other) =>
          other.id !== row.id &&
          aliasLookupKey(other.raw_value) === key &&
          (first <= 0 || first <= other.year) &&
          (last <= 0 || other.year <= last)
      )
      .map((other) => other.id)

  const handleMap = async () => {
    setIsSaving(true)
    const validFromYear = sameName.length > 0 ? from : row.year
    const validToYear = sameName.length > 0 ? to : 0
    try {
      await mapUnresolvedAlias(row.id, row.raw_value, members, {
        validFromYear,
        ...(validToYear > 0 ? { validToYear } : {}),
        sourceField: row.source_field,
        alsoResolve: alsoAnswered(validFromYear, validToYear),
      })
      toast.success(`Mapped “${row.raw_value}”`)
      onDone()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to map the cabin name')
    } finally {
      setIsSaving(false)
    }
  }

  const handleExtend = async (alias: LodgingAliasRecord, years: { from: number; to: number }) => {
    setIsSaving(true)
    try {
      await extendAliasForIssue(row.id, alias, years, alsoAnswered(years.from, years.to))
      toast.success(`Extended “${alias.alias_string}” to cover ${String(row.year)}`)
      onDone()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to extend the alias')
    } finally {
      setIsSaving(false)
    }
  }

  const existingList = sameName.map((alias) => (
    <p key={alias.id} className="text-foreground mt-1">
      “<span className="font-mono">{alias.alias_string}</span>” →{' '}
      <b>{(alias.expand?.member_units ?? []).map((unit) => unit.name).join(', ') || '—'}</b> ·{' '}
      {formatAliasYears(alias.valid_from_year, alias.valid_to_year)}
    </p>
  ))

  // An alias already covers this year and the string is STILL unresolved —
  // typically its unit has no record this season. A second alias would make
  // the name ambiguous; the fix belongs on that alias.
  if (covering.length > 0) {
    return (
      <>
        <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>
            <b>An alias for this name already covers {row.year}</b>, but it is not resolving —
            usually because its unit has no {row.year} record. Fix it in the Cabin name aliases tab
            rather than adding a second one.
            {existingList}
          </div>
        </div>
        <div className="text-sm">
          <span className={LABEL}>Maps to</span>
          <AliasUnitPicker units={units} selected={members} onChange={setMembers} />
        </div>
        <div className="flex gap-2">
          <button type="button" disabled className={KIT_BTN}>
            Map to selected units
          </button>
          {secondaryAction}
        </div>
      </>
    )
  }

  return (
    <>
      {sameName.length > 0 && (
        <div className="flex gap-2 rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300">
          <Info className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>
            <b>This name already has an alias for other years.</b>{' '}
            {extendable && extendYears
              ? 'These are the units it already maps to, so extending it keeps one alias for the name.'
              : 'The years below are pre-filled so the two don’t overlap.'}
            {existingList}
          </div>
        </div>
      )}

      <div className="text-sm">
        <span className={LABEL}>Maps to (pick two or more for a merge)</span>
        <AliasUnitPicker units={units} selected={members} onChange={setMembers} />
      </div>

      {sameName.length > 0 && !(extendable && extendYears) && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className={LABEL}>Valid from year</span>
            <input
              type="number"
              value={fromYear}
              placeholder="Any"
              aria-invalid={yearsInvalid}
              onChange={(e) => {
                setFromYear(e.target.value)
              }}
              className={`${KIT_FIELD} w-28 ${yearsInvalid ? KIT_FIELD_MARKS.invalid : ''}`}
            />
          </label>
          <label className="text-sm">
            <span className={LABEL}>Valid to year</span>
            <input
              type="number"
              value={toYear}
              placeholder="Any"
              aria-invalid={yearsInvalid}
              onChange={(e) => {
                setToYear(e.target.value)
              }}
              className={`${KIT_FIELD} w-28 ${yearsInvalid ? KIT_FIELD_MARKS.invalid : ''}`}
            />
          </label>
          {yearProblem && (
            <p
              className={`pb-2 text-xs ${
                yearsInvalid
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {yearProblem}
            </p>
          )}
        </div>
      )}

      <div className="flex gap-2">
        {extendable && extendYears ? (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleExtend(extendable, extendYears)}
            className={KIT_BTN}
          >
            Extend that alias to cover {row.year}
          </button>
        ) : (
          <button
            type="button"
            disabled={isSaving || members.length === 0 || yearsInvalid || missesRowYear}
            onClick={() => void handleMap()}
            className={KIT_BTN}
          >
            Map to selected units
          </button>
        )}
        {secondaryAction}
      </div>
    </>
  )
}
