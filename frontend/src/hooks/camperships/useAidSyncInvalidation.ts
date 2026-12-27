import { queryKeys } from '../../utils/queryKeys'
import { useSyncFinishInvalidation } from '../useSyncFinishInvalidation'
import type { SyncStatusResponse } from '../useSyncStatusAPI'

/**
 * The jobs whose writes Camperships reads: the two nightly aid jobs, and the four the hourly run does (a new adult aid
 * form; an enrollment, a person or a session that changed).
 *
 * By finish time alone, never by what a run says it wrote: the hourly run does this season and then last season, and
 * this status holds whichever finished last, so an empty run for last season would hide this season's changes.
 */
const AID_JOBS = [
  'aid_postings',
  'financial_aid_applications',
  'aid_google_form_responses',
  'attendees',
  'persons',
  'sessions',
] as const

/**
 * A completed sync of the jobs above refreshes every Camperships read (spec §10). Manage ›
 * Sync's completion toasts invalidate SYNC_DEPENDENT_PREFIXES (which include 'financial-aid'), but
 * registrar and finance staff don't sit on that tab. This watches the jobs' finished end times
 * on the status the secondary bar already reads, and invalidates when any moves to a new one
 * (useSyncFinishInvalidation, which carries the accepted lag of a tab left open overnight).
 */
export function useAidSyncInvalidation(status: SyncStatusResponse | null | undefined): void {
  useSyncFinishInvalidation(status, AID_JOBS, queryKeys.aidPrefix())
}
