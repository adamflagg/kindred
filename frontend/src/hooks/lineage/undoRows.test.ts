import { describe, expect, it } from 'vitest'
import { undoRows, type RowChange, type RowImage } from './undoRows'

const image = (over: Partial<RowImage> = {}): RowImage => ({
  year: 2027,
  session_cm_id: 9100001,
  lineage_key: 'ID:9100001',
  role: 'member',
  lineage_season: null,
  note: '',
  reviewed_name: 'Session A',
  updated: '2026-10-20 10:00:00.000Z',
  ...over,
})
const change = (before: RowImage | null, after: RowImage | null): RowChange => {
  const at = before ?? after ?? image()
  return { year: at.year, session_cm_id: at.session_cm_id, before, after }
}

describe('undoRows', () => {
  it('deletes a row the save created, as the save left it', () => {
    const after = image({ updated: 'v1' })
    const [op] = undoRows([change(null, after)])
    expect(op).toMatchObject({ op: 'delete', year: 2027, session_cm_id: 9100001, expect: 'v1' })
  })

  it('puts back a row the save deleted, expecting none there', () => {
    const before = image({ lineage_season: 2026, note: 'Ran in December', updated: 'v1' })
    expect(undoRows([change(before, null)])).toEqual([
      {
        op: 'upsert',
        year: 2027,
        session_cm_id: 9100001,
        lineage_key: 'ID:9100001',
        role: 'member',
        lineage_season: 2026,
        note: 'Ran in December',
        reviewed_name: 'Session A',
        expect: null,
      },
    ])
  })

  it('writes a changed row back as it was, expecting the version the save wrote', () => {
    const before = image({ lineage_key: 'ID:9100001', updated: 'v1' })
    const after = image({ lineage_key: 'ID:9100002', updated: 'v2' })
    const [op] = undoRows([change(before, after)])
    expect(op).toMatchObject({ op: 'upsert', lineage_key: 'ID:9100001', expect: 'v2' })
    expect(op).not.toHaveProperty('updated')
  })

  it('brings back all three rows of a split', () => {
    const parts = [9100001, 9100002, 9100003].map((session_cm_id, i) =>
      change(
        i === 0 ? image({ session_cm_id, updated: 'v1' }) : null,
        image({ session_cm_id, role: 'part', updated: `w${i}` })
      )
    )
    expect(undoRows(parts).map((o) => [o.op, o.session_cm_id, o.role, o.expect])).toEqual([
      ['upsert', 9100001, 'member', 'w0'],
      ['delete', 9100002, 'part', 'w1'],
      ['delete', 9100003, 'part', 'w2'],
    ])
  })

  it('brings the followers of a re-key back with it, each expecting its own saved version', () => {
    const moved = [2025, 2026, 2027].map((year) =>
      change(
        image({ year, lineage_key: 'ID:9100001', updated: `old-${year}` }),
        image({ year, lineage_key: 'ID:9100009', updated: `new-${year}` })
      )
    )
    expect(undoRows(moved).map((o) => [o.year, o.lineage_key, o.expect])).toEqual([
      [2025, 'ID:9100001', 'new-2025'],
      [2026, 'ID:9100001', 'new-2026'],
      [2027, 'ID:9100001', 'new-2027'],
    ])
  })
})
