import type {
  EntirelyImpossibleMpCamper,
  ImpossibilityReport,
  ImpossibilityReportItem,
  ValidationStatistics,
} from '../../services/solver'

// A contradiction is one friend request and one keep-apart about the same camper, so either side gives it away.
const CONTRADICTION = 'self_conflict'

const isKeepApart = (item: ImpossibilityReportItem) =>
  item.request_type === 'not_bunk_with' || item.reason_code === CONTRADICTION

/**
 * What Check Bunking found, as it may be printed: no keep-apart, staff's or a family's (owner, 2026-12-23), because
 * a printout gets left on tables. The screen still lists them, and `leftOut` is the cue for the PDF to say so.
 */
export function leaveOutKeepAparts(
  statistics: ValidationStatistics,
  impossibilityReport: ImpossibilityReport
): {
  statistics: ValidationStatistics
  impossibilityReport: ImpossibilityReport
  leftOut: boolean
} {
  let leftOut = false
  const keep = <T>(items: T[], printable: (item: T) => boolean): T[] => {
    const kept = items.filter(printable)
    if (kept.length < items.length) leftOut = true
    return kept
  }

  // A camper in this list carries the reasons for the family's own requests but not the requests; the report's items
  // have both, staff's too.
  const keepCampers = <T extends EntirelyImpossibleMpCamper>(campers: T[]): T[] => {
    const reworded = campers.map((camper) => {
      const theirs = impossibilityReport.flat.filter(
        (i) => i.requester.cm_id === camper.cm_id && i.bucket === 'material_parent'
      )
      const hidden = new Set(theirs.filter(isKeepApart).map((i) => i.reason_code))
      const shown = new Set(theirs.filter((i) => !isKeepApart(i)).map((i) => i.reason_code))
      const reason_codes = camper.reason_codes.filter(
        (code) => code !== CONTRADICTION && (shown.has(code) || !hidden.has(code))
      )
      return { camper, reason_codes }
    })
    return keep(
      reworded,
      (p) => p.reason_codes.length > 0 || p.camper.reason_codes.length === 0
    ).map((p) => ({ ...p.camper, reason_codes: p.reason_codes }))
  }

  const violations = statistics.negative_request_violations_detail
  const unmet = statistics.unsatisfied_material_parent_detail
  const priorities = statistics.priority_unsuccessfuls
  const impossible = statistics.mp_campers_entirely_impossible
  const reportImpossible = impossibilityReport.mp_campers_entirely_impossible

  const printed = {
    statistics: {
      ...statistics,
      ...(violations && { negative_request_violations_detail: keep(violations, () => false) }),
      ...(unmet && {
        unsatisfied_material_parent_detail: keep(unmet, (u) => u.request_type !== 'not_bunk_with'),
      }),
      // The family's own words can hold a keep-apart, so the PDF names who they wanted and stops there.
      ...(priorities && {
        priority_unsuccessfuls: priorities.map((p) => ({ ...p, raw_text: '' })),
      }),
      ...(impossible && { mp_campers_entirely_impossible: keepCampers(impossible) }),
    },
    impossibilityReport: {
      ...impossibilityReport,
      flat: keep(impossibilityReport.flat, (i) => !isKeepApart(i)),
      by_reason: Object.fromEntries(
        Object.entries(impossibilityReport.by_reason)
          .map(([code, items]) => [code, keep(items, (i) => !isKeepApart(i))] as const)
          .filter(([, items]) => items.length > 0)
      ),
      ...(reportImpossible && { mp_campers_entirely_impossible: keepCampers(reportImpossible) }),
    },
  }
  return { ...printed, leftOut }
}
