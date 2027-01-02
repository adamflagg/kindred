/**
 * Returning campers by cabin, sorted into the three tables of Bunk Analysis, and the file that holds them. The page
 * draws the file's buttons beside its title, `SessionBunkHeatmap` the tables.
 */
import type { RetentionBySessionBunk } from '../../types/metrics'
import { bunkSortKey } from '../../utils/bunkNaming'
import { compareByDateThenName, type SessionDateLookup } from '../../utils/sessionUtils'
import { csvFilename } from './exportFilename'

type BunkCategory = 'boys' | 'girls' | 'ag'

const CATEGORIES: ReadonlyArray<{ key: BunkCategory; title: string; prefix: string }> = [
  { key: 'boys', title: 'Boys Cabins', prefix: 'B-' },
  { key: 'girls', title: 'Girls Cabins', prefix: 'G-' },
  { key: 'ag', title: 'All-Gender Cabins', prefix: 'AG-' },
]

interface BunkTable {
  readonly key: BunkCategory
  readonly title: string
  readonly sessions: readonly string[]
  readonly bunks: readonly string[]
  /** One session in one cabin; undefined when nobody was there. */
  readonly at: (session: string, bunk: string) => RetentionBySessionBunk | undefined
}

/** A table per kind of cabin that has any: sessions down, by date, and cabins across, in camp's order. */
export function bunkGrid(
  data: readonly RetentionBySessionBunk[],
  sessionDateLookup: SessionDateLookup
): BunkTable[] {
  return CATEGORIES.flatMap(({ key, title, prefix }) => {
    // A cabin with another prefix is in none of them
    const items = data.filter((item) => item.bunk.startsWith(prefix))
    if (items.length === 0) return []
    const lookup = new Map(items.map((item) => [`${item.session}|${item.bunk}`, item]))
    return [
      {
        key,
        title,
        sessions: [...new Set(items.map((item) => item.session))].sort((a, b) =>
          compareByDateThenName(a, b, sessionDateLookup)
        ),
        bunks: [...new Set(items.map((item) => item.bunk))].sort(
          (a, b) => bunkSortKey(a) - bunkSortKey(b)
        ),
        at: (session, bunk) => lookup.get(`${session}|${bunk}`),
      },
    ]
  })
}

/** One row per session and cabin that has data, in the tables' order (#3207 PR 10). */
export function bunkFile(
  data: readonly RetentionBySessionBunk[],
  sessionDateLookup: SessionDateLookup,
  year: number
) {
  return {
    filename: csvFilename(year, 'Returning campers by bunk'),
    headers: ['Session', 'Bunk', 'Campers', 'Returned', 'Retention %'],
    rows: bunkGrid(data, sessionDateLookup).flatMap(({ sessions, bunks, at }) =>
      sessions.flatMap((session) =>
        bunks.flatMap((bunk) => {
          const item = at(session, bunk)
          return item
            ? [
                [
                  session,
                  bunk,
                  item.base_count,
                  item.returned_count,
                  Math.round(item.retention_rate * 1000) / 10,
                ],
              ]
            : []
        })
      )
    ),
  }
}
