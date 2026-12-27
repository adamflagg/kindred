// Guard: staff-facing dates and times are West Coast time (owner, 2026-12-22; root CLAUDE.md). A browser outside
// Pacific must still show Pacific, so nothing may take "today", or a moment's day or clock, from the browser's
// zone or from UTC. Use kit/dates.ts: campToday, campDay, formatCampDateTime.
//
// Raw toLocaleDateString / toLocaleTimeString / Intl.DateTimeFormat calls are already held by kit/kitRatchet.ts,
// and formatDateLook prints West Coast time itself; this catches the forms that ratchet cannot see.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

import { stripComments } from '../kit/kitRatchet'

const SRC = join(import.meta.dirname, '..')

const UNZONED: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ['a UTC day', /\.toISOString\(\)\s*\.(?:slice|substring|split)\(/g],
  [
    'the browser’s today',
    /\bnew Date\(\)\s*\.(?:get(?:Date|Day|Month|FullYear|Hours)|toDateString)\(/g,
  ],
  [
    'the browser’s day',
    /\b(?:startOfDay|endOfDay|isToday|isYesterday|isSameDay)\b[^;]*from 'date-fns'/g,
  ],
  // 12-hour everywhere staff read a time (owner, 2026-12-26): kit/dates.ts formatCampDateTime, formatCampTime.
  ['a 24-hour clock', /\bhour12: false|\bhourCycle: 'h2[34]'/g],
  ['a raw stored time', /\.(?:slice|substring)\(\d+, 1[69]\)/g],
  // Its words are for reading: formatCampTime is the clock alone, formatShortDate(campDay(…)) the day.
  [
    'a cut-up time',
    /\b(?:formatCamp(?:Date)?Time|campDayTime)\([^)]*\)\s*\.(?:slice|substring|split)\(/g,
  ],
  ['the browser’s clock', /\.toLocaleString\([^)]*\b(?:month|weekday|hour|dateStyle|timeStyle)\b/g],
]

/** Each is right as it stands, for the reason given. A new one needs a reason too. */
const ALLOWED: ReadonlySet<string> = new Set([
  // Day arithmetic on a plain YYYY-MM-DD, in UTC from end to end.
  'components/camperships/reports/developmentModel.ts: a UTC day',
  // The CSV cell's sortable clock, and arithmetic on a stamp that names no zone.
  'kit/dates.ts: a 24-hour clock',
  'kit/dates.ts: a raw stored time',
  // A season-year fallback for a modal opened with no year.
  'components/PostValidationResultsModal.tsx: the browser’s today',
])

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return ['__fixtures__', 'capture', 'registry', 'test', 'api-generated'].includes(entry.name)
        ? []
        : sources(path)
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function hits(source: string, path: string): string[] {
  const code = stripComments(source, path)
  return UNZONED.filter(([, pattern]) => new RegExp(pattern.source).test(code)).map(
    ([name]) => `${path}: ${name}`
  )
}

describe('staff-facing time is West Coast time', () => {
  it('finds each unzoned or 24-hour form', () => {
    expect(hits('const d = new Date().toISOString().slice(0, 10)', 'a.ts')).toHaveLength(1)
    expect(hits('const y = new Date().getFullYear()', 'a.ts')).toHaveLength(1)
    expect(hits("import { startOfDay } from 'date-fns'", 'a.ts')).toHaveLength(1)
    expect(hits("at.toLocaleString('en-US', { month: 'short' })", 'a.ts')).toHaveLength(1)
    expect(hits("format({ hour: '2-digit', hourCycle: 'h23' })", 'a.ts')).toHaveLength(1)
    expect(hits("format({ hour: '2-digit', hour12: false })", 'a.ts')).toHaveLength(1)
    expect(hits('run.created.slice(5, 16)', 'a.ts')).toHaveLength(1)
    expect(hits('run.created.substring(11, 16)', 'a.ts')).toHaveLength(1)
    expect(hits('formatCampDateTime(h.at).slice(-5)', 'a.ts')).toHaveLength(1)
    expect(hits("formatCampDateTime(iso ?? '').split(' ')", 'a.ts')).toHaveLength(1)
    expect(hits('n.toLocaleString(undefined, { maximumFractionDigits: 1 })', 'a.ts')).toEqual([])
    expect(hits('const today = campToday()', 'a.ts')).toEqual([])
  })

  it('has no new unzoned "today", day or clock, and no 24-hour clock', () => {
    const found = sources(SRC).flatMap((path) =>
      hits(readFileSync(path, 'utf8'), relative(SRC, path))
    )
    expect(found.filter((hit) => !ALLOWED.has(hit))).toEqual([])
    expect([...ALLOWED].filter((hit) => !found.includes(hit))).toEqual([]) // no stale exemption
  }, 30_000) // reads every source file: past the 5s default under a full run
})
