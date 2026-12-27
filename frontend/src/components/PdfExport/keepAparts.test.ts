import { describe, it, expect } from 'vitest'
import type {
  EntirelyImpossibleMpCamper,
  ImpossibilityReport,
  ImpossibilityReportItem,
  ValidationStatistics,
} from '../../services/solver'
import { buildFamilyRows } from './familyRows'
import { leaveOutKeepAparts } from './keepAparts'

const STATS = { field_stats: {} } as unknown as ValidationStatistics
const EMPTY: ImpossibilityReport = {
  total_impossible: 0,
  affected_campers: 0,
  by_reason: {},
  flat: [],
}

const item = (
  cmId: number,
  requestType: string,
  reasonCode: string,
  requestId = `r${String(cmId)}`
): ImpossibilityReportItem => ({
  request_id: requestId,
  reason_code: reasonCode,
  reason_message: '',
  request_type: requestType,
  source_field: 'bunk_request_form',
  requester: { cm_id: cmId, name: 'Pilar Birdsong', grade: 5, gender: 'F' },
  requestee: { cm_id: 900, name: 'Quiana Voss', grade: 5, gender: 'F' },
  detail: {},
  bucket: 'material_parent',
})

const camper = (cmId: number, reasonCodes: string[]): EntirelyImpossibleMpCamper => ({
  cm_id: cmId,
  name: 'Pilar Birdsong',
  grade: 5,
  gender: 'F',
  reason_codes: reasonCodes,
  session_cm_id: 1000001,
})

const report = (items: ImpossibilityReportItem[]): ImpossibilityReport => ({
  ...EMPTY,
  flat: items,
  by_reason: Object.fromEntries(
    [...new Set(items.map((i) => i.reason_code))].map((code) => [
      code,
      items.filter((i) => i.reason_code === code),
    ])
  ),
})

describe('leaveOutKeepAparts', () => {
  it('leaves out broken keep-aparts and says it did', () => {
    const { statistics, leftOut } = leaveOutKeepAparts(
      {
        ...STATS,
        negative_request_violations_detail: [
          {
            requester_cm_id: '1',
            target_cm_id: '2',
            requester_name: 'Alistair Bhatt',
            target_name: 'Quentin Wickersham',
            bunk_cm_id: '10',
            bunk_name: 'B-1',
            session_cm_id: '1000001',
            requester_grade: 5,
          },
        ],
      },
      EMPTY
    )
    expect(buildFamilyRows(statistics, EMPTY)).toEqual([])
    expect(leftOut).toBe(true)
  })

  it("leaves out a family's own unmet keep-apart and keeps their unmet friend request", () => {
    const unmet = (requestType: string, target: string) => ({
      requester_cm_id: '1',
      requester_name: 'Bruno Rook',
      request_type: requestType,
      target_cm_id: '2',
      target_name: target,
      requester_bunk_name: 'B-1',
      target_bunk_name: 'B-1',
    })
    const { statistics, leftOut } = leaveOutKeepAparts(
      {
        ...STATS,
        unsatisfied_material_parent_detail: [
          unmet('not_bunk_with', 'Felix Gyamfi'),
          unmet('bunk_with', 'Orson Marchetti'),
        ],
      },
      EMPTY
    )
    const text = JSON.stringify(buildFamilyRows(statistics, EMPTY))
    expect(text).toContain('Orson Marchetti')
    expect(text).not.toContain('Felix Gyamfi')
    expect(leftOut).toBe(true)
  })

  it('leaves impossible keep-aparts out of the list and the reasons, and drops an emptied reason', () => {
    const out = leaveOutKeepAparts(
      STATS,
      report([
        item(1, 'not_bunk_with', 'cross_session'),
        item(2, 'bunk_with', 'grade_compatibility'),
        item(3, 'not_bunk_with', 'grade_compatibility'),
      ])
    )
    expect(out.impossibilityReport.flat.map((i) => i.request_id)).toEqual(['r2'])
    expect(Object.keys(out.impossibilityReport.by_reason)).toEqual(['grade_compatibility'])
    expect(out.impossibilityReport.by_reason['grade_compatibility']).toHaveLength(1)
    expect(out.leftOut).toBe(true)
  })

  it('leaves out both sides of a contradiction: the friend side gives the keep-apart away', () => {
    const out = leaveOutKeepAparts(
      STATS,
      report([
        item(1, 'bunk_with', 'self_conflict', 'a'),
        item(1, 'not_bunk_with', 'self_conflict', 'b'),
      ])
    )
    expect(out.impossibilityReport.flat).toEqual([])
    expect(out.leftOut).toBe(true)
  })

  it('leaves out a camper whose only impossible requests are keep-aparts, in both places the list reads', () => {
    const only = report([item(1, 'not_bunk_with', 'cross_session')])
    const mixed = report([
      item(1, 'not_bunk_with', 'cross_session', 'a'),
      item(1, 'bunk_with', 'grade_compatibility', 'b'),
    ])
    const codes = (r: ImpossibilityReport, reasonCodes: string[]) => {
      const out = leaveOutKeepAparts(
        {
          ...STATS,
          mp_campers_entirely_impossible: [
            { ...camper(1, reasonCodes), honored_in_plan: false, fully_honored: false },
          ],
        },
        { ...r, mp_campers_entirely_impossible: [camper(1, reasonCodes)] }
      )
      return [
        out.statistics.mp_campers_entirely_impossible?.map((c) => c.reason_codes),
        out.impossibilityReport.mp_campers_entirely_impossible?.map((c) => c.reason_codes),
      ]
    }
    expect(codes(only, ['cross_session'])).toEqual([[], []])
    expect(codes(mixed, ['cross_session', 'grade_compatibility'])).toEqual([
      [['grade_compatibility']],
      [['grade_compatibility']],
    ])
    // The report no longer has the requests, so nothing says which was which: only the contradiction gives itself away.
    expect(codes(EMPTY, ['cross_session', 'self_conflict'])).toEqual([
      [['cross_session']],
      [['cross_session']],
    ])
  })

  it("does not keep a family's hidden keep-apart because a staff request failed for the same reason", () => {
    const flat = report([
      item(1, 'not_bunk_with', 'malformed', 'a'),
      { ...item(1, 'bunk_with', 'malformed', 'b'), bucket: 'staff' },
    ])
    const out = leaveOutKeepAparts(
      {
        ...STATS,
        mp_campers_entirely_impossible: [
          { ...camper(1, ['malformed']), honored_in_plan: false, fully_honored: false },
        ],
      },
      flat
    )
    expect(out.statistics.mp_campers_entirely_impossible).toEqual([])
    expect(buildFamilyRows(out.statistics, out.impossibilityReport).map((r) => r.cohort)).toEqual([
      'impossible_request',
    ])
  })

  it("leaves out the family's own words, which can hold a keep-apart", () => {
    const { statistics } = leaveOutKeepAparts(
      {
        ...STATS,
        priority_unsuccessfuls: [
          {
            requester_cm_id: '1',
            target_cm_id: '2',
            requester_name: 'Pilar Birdsong',
            target_name: 'Quiana Voss',
            raw_text: 'Quiana please, and never with Greta',
            session_cm_id: '1000001',
            requester_grade: 5,
          },
        ],
      },
      EMPTY
    )
    expect(buildFamilyRows(statistics, EMPTY)[0]?.subRows[0]?.detail).toBe('Wanted Quiana Voss')
  })

  it('changes nothing and says nothing when there is no keep-apart', () => {
    const plain = report([item(2, 'bunk_with', 'grade_compatibility')])
    const out = leaveOutKeepAparts(STATS, plain)
    expect(out.leftOut).toBe(false)
    expect(out.impossibilityReport).toEqual(plain)
    expect(out.statistics).toEqual(STATS)
  })
})
