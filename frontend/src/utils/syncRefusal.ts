import { SYNC_TYPES, syncJobName } from '../components/admin/syncTypes'

/** What staff read when a refusal carries no reason they could use. The PocketBase client's own words. */
export const NO_REASON = 'Something went wrong.'

/** `<card name> <rest>`, or no reason at all for a job that has no card to name. */
const aboutJob = (id: string | undefined, rest: string): string => {
  const card = SYNC_TYPES.find((type) => type.id === id)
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
    () => 'The season setting on the server is wrong and has to be fixed there.',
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
  // Sent when any one job of the refresh is busy, which is as often the hourly or weekly run as
  // another press: neither may claim the refresh itself is running.
  [
    /^(Bunking sync|Family camp refresh) already in progress$/,
    () => 'A sync this refresh needs is already running. Try again when it finishes.',
  ],
  [
    /^Session \d+ is not a family-camp weekend in (\d+)\.$/,
    (year) => `This weekend isn't a family camp weekend in ${year}.`,
  ],
  [
    /^Could not build the (\d+) refresh: /,
    (year) => `The ${year} refresh isn't set up on this server.`,
  ],
  [
    /^Could not resolve family-camp sessions: /,
    () => "The server couldn't read the list of weekends.",
  ],
  [/^only the live site writes to Google/, () => 'Only the live site can write to Google Sheets.'],
  [/^Invalid session parameter/, () => "That session wasn't recognized. Pick it again."],
  // A refused CSV upload.
  [/^no CSV file provided$/, () => 'The file is empty.'],
  [/^invalid CSV format: /, () => "The file couldn't be read as a CSV."],
  [/^failed to (create directory|save CSV file)$/, () => "The server couldn't save the file."],
  [/^(Invalid multipart form|error reading (form data|CSV file))$/, () => NO_REASON],
  [/^Permission required: /, () => "You don't have permission to do this."],
  // PocketBase's stock sentence for a 400 or 500 with nothing to say.
  [/^Something went wrong while processing your request\.$/, () => NO_REASON],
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

/** plainSyncRefusal for a press that was just refused: what staff don't read goes to the console. */
export function readSyncRefusal(sent: string): string {
  const shown = plainSyncRefusal(sent)
  if (shown !== sent) console.warn('Sync refused:', sent)
  return shown
}

/** What a `service` the page sends is called on that page. */
export function syncServiceName(service: string): string {
  return service === 'all' ? 'all services' : syncJobName(service)
}
