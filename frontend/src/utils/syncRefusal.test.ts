import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { NO_REASON, plainSyncRefusal } from './syncRefusal'

// Whole paths: the CI filter test reads them to know which Go files must run this suite.
const goSource = [
  '../../../pocketbase/sync/api.go',
  '../../../pocketbase/sync/orchestrator.go',
  '../../../pocketbase/sync/year.go',
  '../../../pocketbase/google/writes.go',
]
  .map((file) => readFileSync(resolve(__dirname, file), 'utf-8'))
  .join('\n')

/** What the server sends, what staff read, and the piece of the Go source that sends it. */
const REWORDED: Array<[sent: string, shown: string, go: string]> = [
  [
    'invalid year parameter "2024": a staff-triggered sync covers the synced seasons 2027 and 2026',
    'This sync runs only for 2027 and 2026, not 2024.',
    '%w %q: a staff-triggered sync covers the synced seasons %d and %d',
  ],
  [
    'invalid year parameter "2031": must be between 2010 and 2028',
    'This sync runs only for the years 2010 to 2028, not 2031.',
    'invalid year parameter %q: must be between %d and %d',
  ],
  [
    'Invalid year parameter. Must be between 2010 and 2050.',
    'This sync runs only for the years 2010 to 2050.',
    'Invalid year parameter. Must be between %d and %d.',
  ],
  [
    "Run Phase reads CampMinder only for the synced seasons 2027 and 2026; for 2023 it would file 2027's data under 2023. 2023 is a closed season: use Run Sync for 2023 (the historical replay) instead.",
    'This phase runs only for 2027 and 2026. For 2023, use Run Sync instead.',
    'Run Phase reads CampMinder only for the synced seasons %d and %d; for %d it ',
  ],
  [
    "Run Phase reads CampMinder only for the synced seasons 2027 and 2026; for 2028 it would file 2027's data under 2028.",
    'This phase runs only for 2027 and 2026, not 2028.',
    'Run Phase reads CampMinder only for the synced seasons %d and %d; for %d it ',
  ],
  [
    'person_custom_values cannot be run for 2026, only for the current season 2027',
    "Person CV can't be run for 2026, only for the current season, 2027.",
    '%s cannot be run for %d, only for the current season %d',
  ],
  [
    'no 2026 instance for household_custom_values',
    "Household CV can't be run for 2026.",
    'no %d instance for %s',
  ],
  [
    'Unknown sync service: person_custom_values_family_camp',
    "Person CV (FC) can't be run on its own.",
    'Unknown sync service: %s',
  ],
  [
    'sync service not found: process_requests',
    "Process Requests isn't set up on this server.",
    'sync service not found: %s',
  ],
  [
    'Multi-workbook export service not available',
    "Sheets Export isn't set up on this server.",
    'Multi-workbook export service not available',
  ],
  [
    'Bunking sync already in progress',
    'A sync this refresh needs is already running. Try again when it finishes.',
    'Bunking sync already in progress',
  ],
  [
    'Family camp refresh already in progress',
    'A sync this refresh needs is already running. Try again when it finishes.',
    'Family camp refresh already in progress',
  ],
  [
    'Session 1000001 is not a family-camp weekend in 2026.',
    "This weekend isn't a family camp weekend in 2026.",
    'Session %d is not a family-camp weekend in %d.',
  ],
  [
    'Could not build the 2026 refresh: no season instance for bunks',
    "The 2026 refresh isn't set up on this server.",
    'Could not build the %d refresh: ',
  ],
  [
    'Could not resolve family-camp sessions: sql: database is closed',
    "The server couldn't read the list of weekends.",
    'Could not resolve family-camp sessions: ',
  ],
  [
    'only the live site writes to Google; set GOOGLE_SHEETS_ALLOW_DEV_EXPORT=true to write from a dev checkout on purpose',
    'Only the live site can write to Google Sheets.',
    'only the live site writes to Google; set ',
  ],
  [
    'CAMPMINDER_SEASON_ID invalid: "abc": strconv.Atoi: parsing "abc": invalid syntax',
    'The season setting on the server is wrong and has to be fixed there.',
    'CAMPMINDER_SEASON_ID invalid: ',
  ],
  [
    "Run Phase can't read CampMinder until the season setting is fixed: CAMPMINDER_SEASON_ID out of range (2010-2050): 1999",
    'The season setting on the server is wrong and has to be fixed there.',
    'CAMPMINDER_SEASON_ID out of range',
  ],
  [
    "Invalid session parameter. Must be 'all' or a numeric session cm_id.",
    "That session wasn't recognized. Pick it again.",
    "Invalid session parameter. Must be 'all' or a numeric session cm_id.",
  ],
  [
    'Permission required: bunking.manage.',
    "You don't have permission to do this.",
    '"Permission required: "+permission',
  ],
  [
    'Authentication required.',
    "You're signed out. Sign in again.",
    'NewUnauthorizedError("Authentication required"',
  ],
  ['no CSV file provided', 'The file is empty.', 'no CSV file provided'],
  ['invalid CSV format: EOF', "The file couldn't be read as a CSV.", 'invalid CSV format: %w'],
  [
    'failed to create directory',
    "The server couldn't save the file.",
    'failed to create directory',
  ],
  ['failed to save CSV file', "The server couldn't save the file.", 'failed to save CSV file'],
  ['Invalid multipart form', NO_REASON, 'Invalid multipart form'],
  ['error reading form data', NO_REASON, 'error reading form data'],
  ['error reading CSV file', NO_REASON, 'error reading CSV file'],
]

describe('plainSyncRefusal', () => {
  it.each(REWORDED)('%s reads as: %s', (sent, shown) => {
    expect(plainSyncRefusal(sent)).toBe(shown)
  })

  // The rules match the server's own sentences, so a reworded sentence there must fail here.
  it.each(REWORDED)('the server still sends: %s', (_sent, _shown, go) => {
    expect(goSource).toContain(go)
  })

  it.each([
    'Google Sheets export is not enabled',
    'Queued sync not found',
    'No sync currently running',
    'Only an administrator can force a rebuild of bunk requests.',
    "The requested resource wasn't found.",
    'Hourly sync already in progress',
    'CSV file exceeds maximum size of 50MB',
    'This file has only 3 of the 12 campers whose 2027 requests are already here, so nothing was changed.',
  ])('leaves a plain sentence as it is: %s', (sent) => {
    expect(plainSyncRefusal(sent)).toBe(sent)
  })

  // PocketBase's stock sentence for a 400 or 500 with nothing to say.
  it('takes a stock "went wrong" sentence as no reason', () => {
    expect(plainSyncRefusal('Something went wrong while processing your request.')).toBe(NO_REASON)
  })

  it('drops the job id from "already in progress"', () => {
    expect(plainSyncRefusal('sync already in progress: person_custom_values')).toBe(
      'sync already in progress'
    )
  })

  it.each([
    'Invalid source_field: x. Valid options: bunk_request_form, staff_not_bunk_with',
    'Invalid limit parameter. Must be a positive integer.',
    'Missing required year parameter. Use ?year=YYYY',
    'Missing required phase parameter. Use ?phase=<source|expensive|transform|process|export>',
    'Invalid phase parameter',
    'dry_run is not supported for: persons',
    'Unknown sync service: a_job_with_no_card',
    'Unknown sync type: a_job_with_no_card',
  ])('gives no reason rather than code words: %s', (sent) => {
    expect(plainSyncRefusal(sent)).toBe(NO_REASON)
  })
})
