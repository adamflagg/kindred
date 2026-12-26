import { CURRENT_YEAR_SYNC_TYPES, GLOBAL_SYNC_TYPES } from '../components/admin/syncTypes'

/** What staff read when a refusal carries no reason they could use. The PocketBase client's own words. */
export const NO_REASON = 'Something went wrong.'

const CARDS = [...CURRENT_YEAR_SYNC_TYPES, ...GLOBAL_SYNC_TYPES]

/** `<card name> <rest>`, or no reason at all for a job that has no card to name. */
const aboutJob = (id: string | undefined, rest: string): string => {
  const card = CARDS.find((type) => type.id === id)
  return card ? `${card.name} ${rest}` : NO_REASON
}

/**
 * The server's refusals that are written for a developer, and the words staff read instead.
 * Each pattern is a sentence in pocketbase/sync or pocketbase/google; syncRefusal.test.ts fails
 * when one is reworded there. First match wins.
 */
const REWORDED: Array<[RegExp, (...groups: string[]) => string]> = [
  // Each caller names its own job, so the server's job id only has to go.
  [/^(.*already in progress): \w+$/, (said) => said],
  [
    /CAMPMINDER_SEASON_ID/,
    () => 'The season setting on the server is wrong. Ask an admin to fix it.',
  ],
  [
    /^invalid year parameter "(.*)": .* covers the synced seasons (\d+) and (\d+)$/,
    (year, a, b) => `This sync runs only for ${a} and ${b}, not ${year}.`,
  ],
  [
    /^invalid year parameter "(.*)": must be between (\d+) and (\d+)$/,
    (year, a, b) => `This sync runs only for the years ${a} to ${b}, not ${year}.`,
  ],
  [
    /^Invalid year parameter\. Must be between (\d+) and (\d+)\.$/,
    (a, b) => `This sync runs only for the years ${a} to ${b}.`,
  ],
  [
    /^Run Phase reads CampMinder only for the synced seasons (\d+) and (\d+); for (\d+) .* use Run Sync /,
    (a, b, year) => `This phase runs only for ${a} and ${b}. For ${year}, use Run Sync instead.`,
  ],
  [
    /^Run Phase reads CampMinder only for the synced seasons (\d+) and (\d+); for (\d+) /,
    (a, b, year) => `This phase runs only for ${a} and ${b}, not ${year}.`,
  ],
  [
    /^(\w+) cannot be run for (\d+), only for the current season (\d+)$/,
    (id, year, current) =>
      aboutJob(id, `can't be run for ${year}, only for the current season, ${current}.`),
  ],
  [/^no (\d+) instance for (\w+)$/, (year, id) => aboutJob(id, `can't be run for ${year}.`)],
  [/^Unknown sync service: (.*)$/, (id) => aboutJob(id, "can't be run on its own.")],
  [/^sync service not found: (\w+)$/, (id) => aboutJob(id, "isn't set up on this server.")],
  [
    /^Multi-workbook export service not available$/,
    () => aboutJob('multi_workbook_export', "isn't set up on this server."),
  ],
  [/^only the live site writes to Google/, () => 'Only the live site can write to Google Sheets.'],
  [/^Invalid session parameter/, () => "That session wasn't recognized. Pick it again."],
  [/^Permission required: /, () => "You don't have permission to do this."],
  [/^Authentication required/, () => "You're signed out. Sign in again."],
]

/** A field name, a job id, a setting or a query string: words for whoever wrote the request. */
const CODE_WORDS = /_|\?\w+=|\bparameter\b/

/** A refused sync's reason in words staff can use, or NO_REASON when it has none. */
export function plainSyncRefusal(reason: string): string {
  for (const [pattern, words] of REWORDED) {
    const match = pattern.exec(reason)
    if (match) return words(...match.slice(1))
  }
  return CODE_WORDS.test(reason) ? NO_REASON : reason
}

/** What a `service` the page sends is called on that page. */
export function syncServiceName(service: string): string {
  if (service === 'all') return 'all services'
  return CARDS.find((type) => type.id === service)?.name ?? service
}
