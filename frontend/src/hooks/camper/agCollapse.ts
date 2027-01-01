/**
 * Pure AG collapse/relabel helpers for current-year enrollment lists.
 *
 * AG is a sub-track of a main session, never shown as its own attendance:
 *  - collapseAgEnrollments keeps one row of an AG session and its parent main:
 *    the main one (mirrors the server journey's prior-year collapse,
 *    `api/services/camper_journey_service.py`), unless the camper is enrolled
 *    only in the AG one. Cancelling the main session is how they move to it.
 *  - buildAgParentPairs lists the (year, parent cm_id) lookups needed to relabel
 *    surviving AG-only rows to their parent main.
 *
 * Both guard against the `parentId` sentinel: `parent_id` (and `sessionCmId`)
 * default to 0 when absent, so a non-positive parentId never identifies a real
 * parent. Those AG rows are kept as-is and never trigger a lookup. Without the
 * guard a cm_id-less session (sessionCmId 0) would seed 0 into the enrolled set
 * and silently collapse an unrelated parentless AG row.
 */

/** Minimal enrollment shape needed for AG collapse/relabel. */
export interface AgCollapsibleEnrollment {
  sessionType: string
  sessionCmId: number
  parentId: number
  /** None counts as enrolled, as in `filterEnrollmentsByStatus`. */
  attendeeStatus?: string
}

export function collapseAgEnrollments<T extends AgCollapsibleEnrollment>(enrollments: T[]): T[] {
  const enrolled = enrollments.filter((e) => !e.attendeeStatus || e.attendeeStatus === 'enrolled')
  const cmIds = new Set(enrollments.map((e) => e.sessionCmId))
  const enrolledCmIds = new Set(enrolled.map((e) => e.sessionCmId))
  // The main sessions whose place the AG one takes.
  const leftForAg = new Set(
    enrolled
      .filter((e) => e.sessionType === 'ag' && e.parentId > 0 && !enrolledCmIds.has(e.parentId))
      .map((e) => e.parentId)
  )
  return enrollments.filter((e) => {
    if (leftForAg.has(e.sessionCmId)) return false
    if (e.sessionType !== 'ag' || e.parentId <= 0 || !cmIds.has(e.parentId)) return true
    return leftForAg.has(e.parentId) && enrolled.includes(e)
  })
}

export function buildAgParentPairs<T extends AgCollapsibleEnrollment>(
  enrollments: T[],
  year: number
): Array<{ year: number; cmId: number }> {
  return enrollments
    .filter((e) => e.sessionType === 'ag' && e.parentId > 0)
    .map((e) => ({ year, cmId: e.parentId }))
}
