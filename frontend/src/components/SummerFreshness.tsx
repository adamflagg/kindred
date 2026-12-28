import type { SeasonUpload, SyncStatusResponse } from '../hooks/useSyncStatusAPI'
import { useMinuteClock, useStaleSyncRefetch } from '../hooks/useStaleSync'
import { useViewedSeasonSyncStatus } from '../hooks/useViewedSeasonSyncStatus'
import { SubBarGroup } from '../kit/AppNav'
import { FreshnessChip } from '../kit/FreshnessChip'
import { formatDateLook } from '../kit/dateFormats'
import { freshnessRun } from '../utils/syncFreshness'
import { buildSyncTooltip } from '../utils/syncTooltip'

/**
 * Summer's freshness pair on the season bar: "Assignments synced 40m ago · Requests uploaded 2d ago", about the season
 * on screen.
 *
 * The runs are the viewed season's own (useViewedSeasonSyncStatus). Without a season the status holds each job's newest
 * run of ANY season, so the hourly run of this season dated last season's board, which only syncs at night. A season
 * the regular runs don't cover shows no assignments line: nothing syncs its assignments by itself (the weekly run of
 * the older seasons leaves them out), so there is no time to give. Nor does the line borrow a time while the season's
 * own answer is on its way.
 *
 * "Assignments synced" reads `bunk_assignments`, NOT `stranded_assignment_cleanup`, though that is the last job of
 * Refresh Bunking: the hourly run leaves the cleanup out, so its time would report a day too stale.
 *
 * "Requests uploaded" reads the upload and has NO FALLBACK to `bunk_requests.end_time`, on either program (owner,
 * 2026-08-28). Request text reaches Kindred only by CSV, and the nightly job reads the same file again and succeeds
 * every time, so that time would report a job that RAN as text that ARRIVED (kindred#2481, kindred#2570). The last run
 * that changed rows is no better: the same file again changes none, and a fix to the reading changes some.
 */
export function SummerFreshness({
  year,
  upload,
}: {
  year: number
  /** The viewed season's newest CSV upload; undefined when it never had one. */
  upload: SeasonUpload | undefined
}) {
  const season = useViewedSeasonSyncStatus(year)
  // The season's answer is its own cache entry, good for half an hour and not polled at rest: past an hour, look again.
  useStaleSyncRefetch(year, null, useMinuteClock(), 'bunk_assignments')
  // A job that has never run for the season is absent from the payload; Partial says so.
  const runs: Partial<SyncStatusResponse> | undefined =
    season.kind === 'synced' ? season.scoped : undefined
  // A dry run dates nothing: freshnessRun answers it with the job's last real run, or nothing.
  const assignments = freshnessRun(runs?.bunk_assignments)
  if (!assignments?.end_time && !upload) return null
  const reading = runs
    ? ` • ${buildSyncTooltip('bunk requests', runs.bunk_requests ?? { status: 'idle' })}`
    : ''

  return (
    <SubBarGroup variant="freshness">
      {assignments?.end_time && (
        <FreshnessChip
          noun="Assignments"
          verb="synced"
          at={assignments.end_time}
          title={buildSyncTooltip('bunk assignments', assignments)}
        />
      )}
      {upload && (
        <FreshnessChip
          noun="Requests"
          verb="uploaded"
          at={upload.uploaded_at}
          title={`Uploaded ${formatDateLook(new Date(upload.uploaded_at), 'usMonthDayTime')} • ${
            upload.filename
          }${reading}`}
        />
      )}
    </SubBarGroup>
  )
}
