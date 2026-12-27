import type { QueryKey } from '@tanstack/react-query'

/** What the received-through control sends (`requestSetQuery`): the one choice whose last figures may stand in. */
const REQUEST_SET = ['received_through', 'through_round1_deadline']

/** A Reports read's season and choices, off its key (`queryKeys.aidReport`), without the received-through one. */
function besidesTheDate(key: QueryKey): string {
  const [, , year, report, params] = key as [
    string,
    string,
    number,
    string,
    Readonly<Record<string, string>>,
  ]
  const rest = Object.entries(params)
    .filter(([name]) => !REQUEST_SET.includes(name))
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([year, report, rest])
}

/**
 * `placeholderData` for a Reports read: a new received-through date keeps the last tables on screen, marked stale,
 * so a click on Download CSV or Copy right after typing it still lands on its button. Never one season, past day,
 * round or award table for another.
 */
export function standInForDate(key: QueryKey) {
  return <T>(previous: T | undefined, query: { readonly queryKey: QueryKey } | undefined) =>
    query !== undefined && besidesTheDate(query.queryKey) === besidesTheDate(key)
      ? previous
      : undefined
}
