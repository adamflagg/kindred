/**
 * Pure helper functions for CSV export across the bunking UI.
 *
 * These functions transform camper data into string[][] rows suitable for
 * passing to buildCsvContent(). They are extracted here so they can be
 * unit-tested without mounting React components.
 *
 * Column spec (shared for bunk, session, and all-campers exports):
 *   cm_id | first_name | last_name | bunk | session | age_years | age_months | grade
 *
 * Moved export interleaves prior_bunk next to bunk:
 *   cm_id | first_name | last_name | bunk | prior_bunk | session | age_years | age_months | grade
 * Changes export (every kind of change) adds which kind at the end:
 *   … | change
 *
 * Rows are always sorted by first_name (case-insensitive), then last_name as
 * tiebreak, so spreadsheet output is human-readable without re-sorting.
 */

import type { Camper, Session } from '../types/app-types'
import type { MergedCamper } from './mergeMultiSessionCampers'

// ---------------------------------------------------------------------------
// Column header constants
// ---------------------------------------------------------------------------

export const CAMPER_CSV_HEADERS = [
  'cm_id',
  'first_name',
  'last_name',
  'bunk',
  'session',
  'age_years',
  'age_months',
  'grade',
] as const

export const MOVED_CSV_HEADERS = [
  'cm_id',
  'first_name',
  'last_name',
  'bunk',
  'prior_bunk',
  'session',
  'age_years',
  'age_months',
  'grade',
] as const

export const CHANGES_CSV_HEADERS = [...MOVED_CSV_HEADERS, 'change'] as const

// ---------------------------------------------------------------------------
// Sort helpers
// ---------------------------------------------------------------------------

function compareNames(aFirst: string, aLast: string, bFirst: string, bLast: string): number {
  const first = aFirst.toLocaleLowerCase().localeCompare(bFirst.toLocaleLowerCase())
  if (first !== 0) return first
  return aLast.toLocaleLowerCase().localeCompare(bLast.toLocaleLowerCase())
}

/**
 * Coerce a numeric cell to a string, emitting '' for null/undefined instead of
 * the literal "null"/"undefined" that String() would produce. Runtime data from
 * CampMinder can have a missing grade even though the Camper type declares it as
 * `number`.
 */
function numCell(value: number | null | undefined): string {
  return value == null ? '' : String(value)
}

/**
 * The age_years and age_months cells for an age in CampMinder's yy.mm. Never one cell: as a number,
 * 9.10 (nine years ten months) becomes 9.1, which reads as nine years one month (that is 9.01).
 */
function ageCells(age: number | null | undefined): [years: string, months: string] {
  if (age == null) return ['', '']
  const yymm = Math.round(age * 100)
  return [String(Math.trunc(yymm / 100)), String(yymm % 100)]
}

// ---------------------------------------------------------------------------
// buildCamperRows
// ---------------------------------------------------------------------------

export interface BuildCamperRowsOptions<T extends MergedCamper = Camper> {
  /**
   * The age the caller's page shows on this camper's row. Required, because the stored `age` is a
   * sync-date snapshot (utils/displayAge.ts) and each page reads the age at its own session start.
   */
  ageOf: (camper: T) => number | null | undefined
  /** If set, only include campers of this gender */
  filterGender?: 'M' | 'F' | 'NB'
}

/**
 * Convert an array of Camper objects into CSV row arrays.
 *
 * A camper in several sessions (All Campers merges them) stays one row: `session` names them all and
 * `bunk` their cabins in the same order, "no cabin" where a session gave none. With no cabin
 * anywhere `bunk` is blank, as it is for anyone else.
 *
 * @param campers  - Camper records (already filtered to the desired set)
 * @param sessions - All sessions for the current year (used to look up session name)
 * @param options  - The page's age for a camper, and optional filter overrides
 * @returns        - Array of string[] where each inner array is one CSV data row
 */
export function buildCamperRows<T extends MergedCamper>(
  campers: readonly T[],
  sessions: Session[],
  options: BuildCamperRowsOptions<T>
): string[][] {
  const sessionMap = new Map<number, string>()
  for (const s of sessions) {
    sessionMap.set(s.cm_id, s.name)
  }

  let filtered = campers
  if (options.filterGender !== undefined) {
    filtered = campers.filter((c) => c.gender === options.filterGender)
  }

  const sorted = filtered.toSorted((a, b) =>
    compareNames(a.first_name ?? '', a.last_name ?? '', b.first_name ?? '', b.last_name ?? '')
  )

  return sorted.map((c) => {
    const bunkName = c.expand?.assigned_bunk?.name ?? ''
    // An all-gender camper's session is not in a main session's own list; their record names it.
    const sessionName = sessionMap.get(c.session_cm_id) ?? c.expand?.session?.name ?? ''
    const others = c.additionalSessions ?? []
    const bunks = [bunkName, ...others.map((s) => s.bunk_name ?? '')]
    const sessionNames = [
      sessionName,
      ...others.map((s) => sessionMap.get(s.session_cm_id) ?? s.session_name),
    ]
    return [
      String(c.person_cm_id),
      c.first_name ?? '',
      c.last_name ?? '',
      bunks.some(Boolean) ? bunks.map((b) => b || 'no cabin').join('; ') : '',
      sessionNames.join('; '),
      ...ageCells(options.ageOf(c)),
      numCell(c.grade),
    ]
  })
}

// ---------------------------------------------------------------------------
// buildMovedRows  (#28), buildChangeRows
// ---------------------------------------------------------------------------

export interface MovedEntry {
  personCmId: number
  firstName: string
  lastName: string
  bunkName: string
  sessionName: string
  age: number
  grade: number
  priorBunkName: string
}

export interface ChangeEntry extends MovedEntry {
  /** The page's own words for the three kinds (its Show buttons). */
  change: 'Moved' | 'New' | 'Gone'
}

function byCamperName(a: MovedEntry, b: MovedEntry): number {
  return compareNames(a.firstName, a.lastName, b.firstName, b.lastName)
}

function movedRow(m: MovedEntry): string[] {
  return [
    String(m.personCmId),
    m.firstName,
    m.lastName,
    m.bunkName,
    m.priorBunkName,
    m.sessionName,
    // MovedEntry age/grade are already defaulted to 0 upstream (`?? 0` at the
    // CamperAssignment build site), so they are always real numbers here
    // — no numCell guard needed, unlike the raw-Camper path in buildCamperRows.
    ...ageCells(m.age),
    String(m.grade),
  ]
}

/** CSV rows for Scenario Comparison's "Export Moved": the moved campers. */
export function buildMovedRows(moves: MovedEntry[]): string[][] {
  return moves.toSorted(byCamperName).map(movedRow)
}

/** CSV rows for Scenario Comparison's "Export All": moved, New and Gone campers, each marked. */
export function buildChangeRows(changes: ChangeEntry[]): string[][] {
  return changes.toSorted(byCamperName).map((c) => [...movedRow(c), c.change])
}
