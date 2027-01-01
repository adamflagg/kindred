/**
 * Lodging registry CRUD.
 *
 * The load-bearing assertion here is the unit-create payload. PocketBase has
 * no per-field default for bool or select, and `required: true` on a bool
 * means "must be true", so neither is_active nor inventory_class can be
 * marked required in the schema. A create that omits them yields
 * `is_active = false, inventory_class = ''` — a unit invisible to every
 * list query that also matches neither branch of the availability rules.
 *
 * The work queue is `lodging_ingest_issues`, NOT the `lodging_unresolved_aliases`
 * collection the plan drafted. The ingest is its sole producer; this surface
 * only reads and resolves. Resolution is `is_resolved` + `resolved_alias`,
 * not a `status` select — see the cross-plan ruling in the handoff.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getFullList = vi.fn()
const create = vi.fn()
const update = vi.fn()
const deleteRecord = vi.fn()
const collection = vi.fn((_name: string) => ({
  getFullList,
  create,
  update,
  delete: deleteRecord,
}))

vi.mock('../lib/pocketbase', () => ({ pb: { collection: (name: string) => collection(name) } }))

import type { LodgingAliasRecord, LodgingUnitRecord } from '../types/lodging'
import {
  confirmLodgingUnits,
  confirmSessionAttribution,
  createLodgingAlias,
  createLodgingUnit,
  deactivateLodgingUnit,
  deleteLodgingAlias,
  dismissCabinConflict,
  ignoreIngestIssue,
  listAmbiguousSessionIssues,
  listCabinConflicts,
  listLodgingUnits,
  listUnresolvedAliasIssues,
  extendAliasForIssue,
  mapUnresolvedAlias,
  reorderLodgingAreas,
  updateLodgingUnitPositions,
} from './lodgingCrud'

beforeEach(() => {
  getFullList.mockReset().mockResolvedValue([])
  create.mockReset().mockResolvedValue({ id: 'u1' })
  update.mockReset().mockResolvedValue({ id: 'u1' })
  deleteRecord.mockReset().mockResolvedValue(undefined)
  collection.mockClear()
})

describe('listLodgingUnits', () => {
  it('reads lodging_units with the area expanded, filtered to one season', async () => {
    await listLodgingUnits(2026)

    expect(collection).toHaveBeenCalledWith('lodging_units')
    const [options] = getFullList.mock.calls[0] as [
      { expand?: string; filter?: string; sort?: string },
    ]
    expect(options.expand).toContain('area')
    expect(options.filter).toContain('year = 2026')
  })
})

describe('createLodgingUnit', () => {
  it('always sends is_active and an explicit inventory_class', async () => {
    await createLodgingUnit({
      area: 'area_1',
      name: 'Ridge N',
      code: 'ridge-n',
      is_active: true,
      inventory_class: 'family_pool',
      shareability: '',
      year: 2026,
    })

    const [payload] = create.mock.calls[0] as [Partial<LodgingUnitRecord>]
    expect(payload.is_active).toBe(true)
    expect(payload.inventory_class).toBe('family_pool')
  })

  it('defaults a missing is_container to false rather than omitting it', async () => {
    await createLodgingUnit({
      area: 'area_1',
      name: 'Ridge N',
      code: 'ridge-n',
      is_active: true,
      inventory_class: 'staff_default',
      shareability: '',
      year: 2026,
    })

    const [payload] = create.mock.calls[0] as [Partial<LodgingUnitRecord>]
    expect(payload.is_container).toBe(false)
    expect(payload.is_confirmed).toBe(false)
    expect(payload.inventory_class).toBe('staff_default')
  })
})

describe('deactivateLodgingUnit', () => {
  it('sets is_active false instead of deleting', async () => {
    await deactivateLodgingUnit('u1')

    expect(deleteRecord).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledWith('u1', { is_active: false })
  })
})

describe('createLodgingAlias', () => {
  it('refuses to create an alias with no member units', async () => {
    await expect(
      createLodgingAlias({ alias_string: 'Some Cabin', member_units: [] })
    ).rejects.toThrow(/at least one unit/i)
    expect(create).not.toHaveBeenCalled()
  })
})

describe('listUnresolvedAliasIssues', () => {
  it('reads the ingest work queue, unresolved alias rows only', async () => {
    await listUnresolvedAliasIssues(2026)

    expect(collection).toHaveBeenCalledWith('lodging_ingest_issues')
    const [options] = getFullList.mock.calls[0] as [{ filter?: string; sort?: string }]
    expect(options.filter).toContain('year = 2026')
    expect(options.filter).toContain('kind = "unresolved_alias"')
    expect(options.filter).toContain('is_resolved = false')
  })

  it('reads the season before too, and lists the newer season first (#2762)', async () => {
    await listUnresolvedAliasIssues(2027)
    const [options] = getFullList.mock.calls[0] as [{ filter: string; sort: string }]
    expect(options.filter).toContain('(year = 2027 || year = 2026) &&')
    expect(options.sort).toBe('-year,-occurrences,raw_value')
  })
})

describe('listCabinConflicts', () => {
  // OD-52: an Adult Reg adult on their family's card whose CampMinder cabin is
  // not the family's. The list names the adult and the weekend, so it reads
  // persons and camp_sessions for just the ids the open rows carry.
  const ROW = {
    id: 'c1',
    kind: 'cabin_conflict',
    raw_value: 'Cabin B',
    source_field: 'Reportable Family Camp Cabin',
    year: 2026,
    household_cm_id: 1000001,
    person_cm_id: 1000002,
    candidate_session_cm_ids: [1000101],
    occurrences: 1,
    last_seen: '2026-12-08 10:00:00.000Z',
  }

  it('reads open cabin_conflict rows for one season, then their people and weekends', async () => {
    getFullList.mockImplementation((options: { filter?: string }) => {
      if (options.filter?.includes('kind = "cabin_conflict"')) return Promise.resolve([ROW])
      if (options.filter?.includes('cm_id = 1000002'))
        return Promise.resolve([{ cm_id: 1000002, first_name: 'Samuel', last_name: 'Johnson' }])
      if (options.filter?.includes('cm_id = 1000101'))
        return Promise.resolve([{ cm_id: 1000101, name: 'Family Camp 3', session_type: 'family' }])
      return Promise.resolve([])
    })

    const rows = await listCabinConflicts(2026)

    const calls = collection.mock.calls.map(([name]) => name)
    expect(calls).toEqual(['lodging_ingest_issues', 'persons', 'camp_sessions'])
    const [issueOptions] = getFullList.mock.calls[0] as [{ filter?: string }]
    expect(issueOptions.filter).toContain('year = 2026')
    expect(issueOptions.filter).toContain('kind = "cabin_conflict"')
    expect(issueOptions.filter).toContain('is_resolved = false')
    const [personOptions] = getFullList.mock.calls[1] as [{ filter?: string }]
    expect(personOptions.filter).toContain('year = 2026')
    const [sessionOptions] = getFullList.mock.calls[2] as [{ filter?: string }]
    expect(sessionOptions.filter).toContain('year = 2026')

    expect(rows).toEqual([
      {
        id: 'c1',
        rawValue: 'Cabin B',
        personCmId: 1000002,
        adultName: 'Samuel Johnson',
        weekends: [{ sessionCmId: 1000101, name: 'Family Camp 3', sessionType: 'family' }],
      },
    ])
  })

  it('reads nothing else when no row is open', async () => {
    const rows = await listCabinConflicts(2026)
    expect(rows).toEqual([])
    expect(collection).toHaveBeenCalledTimes(1)
  })

  it('leaves a cancelled weekend out, and a conflict that was only about cancelled ones', async () => {
    const both = { ...ROW, id: 'c2', candidate_session_cm_ids: [1000101, 1000102] }
    getFullList.mockImplementation((options: { filter?: string }) => {
      if (options.filter?.includes('kind = "cabin_conflict"')) return Promise.resolve([ROW, both])
      if (options.filter?.includes('cm_id = 1000101'))
        return Promise.resolve([
          {
            cm_id: 1000101,
            name: 'Family Camp 3',
            session_type: 'family',
            cancelled_at: '2026-06-01 19:00:00.000Z',
          },
          { cm_id: 1000102, name: 'Family Camp 4', session_type: 'family', cancelled_at: '' },
        ])
      return Promise.resolve([])
    })

    const rows = await listCabinConflicts(2026)

    expect(rows.map((row) => [row.id, row.weekends.map((w) => w.name)])).toEqual([
      ['c2', ['Family Camp 4']],
    ])
    const [sessionOptions] = getFullList.mock.calls[2] as [{ fields?: string }]
    expect(sessionOptions.fields).toContain('cancelled_at')
  })

  it('keeps a row whose person or weekend is missing, with no name', async () => {
    getFullList.mockImplementation((options: { filter?: string }) =>
      Promise.resolve(options.filter?.includes('kind = "cabin_conflict"') ? [ROW] : [])
    )
    const rows = await listCabinConflicts(2026)
    expect(rows).toEqual([
      {
        id: 'c1',
        rawValue: 'Cabin B',
        personCmId: 1000002,
        adultName: '',
        weekends: [{ sessionCmId: 1000101, name: '', sessionType: '' }],
      },
    ])
  })

  it('splits a long id list so no filter passes the server limits', async () => {
    // PocketBase refuses a filter over 3,500 characters or 200 expressions.
    const many = Array.from({ length: 250 }, (_, i) => ({
      ...ROW,
      id: `c${String(i)}`,
      person_cm_id: 1000000 + i,
    }))
    getFullList.mockImplementation((options: { filter?: string; fields?: string }) => {
      if (options.filter?.includes('kind = "cabin_conflict"')) return Promise.resolve(many)
      if (!options.fields?.includes('first_name')) return Promise.resolve([])
      const ids = [...(options.filter ?? '').matchAll(/cm_id = (\d+)/g)].map((m) => Number(m[1]))
      return Promise.resolve(
        ids.map((cmId) => ({ cm_id: cmId, first_name: 'Adult', last_name: String(cmId) }))
      )
    })

    const rows = await listCabinConflicts(2026)

    for (const [options] of getFullList.mock.calls as Array<[{ filter?: string }]>) {
      expect(options.filter?.length ?? 0).toBeLessThanOrEqual(3500)
      expect((options.filter?.match(/ = /g) ?? []).length).toBeLessThan(200)
    }
    expect(rows).toHaveLength(250)
    expect(rows.every((row) => row.adultName === `Adult ${String(row.personCmId)}`)).toBe(true)
  })
})

describe('dismissCabinConflict', () => {
  it('only ticks the queue row; nothing writes a placement', async () => {
    await dismissCabinConflict('c1')

    expect(collection).toHaveBeenCalledTimes(1)
    expect(collection).toHaveBeenCalledWith('lodging_ingest_issues')
    expect(update).toHaveBeenCalledWith('c1', {
      is_resolved: true,
      resolution_note: 'Dismissed by staff.',
    })
    expect(create).not.toHaveBeenCalled()
  })
})

describe('extendAliasForIssue', () => {
  const OLD = {
    id: 'alias_old',
    alias_string: 'Cabin A',
    valid_from_year: 0,
    valid_to_year: 2024,
  } as LodgingAliasRecord

  // The queue row's name already has an alias with the right units for other
  // years. Widening that one keeps a single alias per name, where mapping
  // would add a second row for the same string and units.
  it('widens the existing alias, then points the queue row at it', async () => {
    await extendAliasForIssue('q1', OLD, { from: 0, to: 0 })

    expect(collection).toHaveBeenCalledWith('lodging_unit_aliases')
    expect(update).toHaveBeenNthCalledWith(1, 'alias_old', {
      valid_from_year: 0,
      valid_to_year: 0,
    })
    expect(update).toHaveBeenNthCalledWith(2, 'q1', {
      is_resolved: true,
      resolved_alias: 'alias_old',
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('ticks the other open rows of the name that the wider years cover', async () => {
    await extendAliasForIssue('q1', OLD, { from: 0, to: 0 }, ['q2'])
    expect(update).toHaveBeenLastCalledWith('q2', {
      is_resolved: true,
      resolved_alias: 'alias_old',
    })
  })

  // Same reasoning as mapUnresolvedAlias's rollback: a widened alias with the
  // row still open is a change nobody can see was made.
  it('puts the old years back when the queue update fails', async () => {
    update
      .mockResolvedValueOnce({ id: 'alias_old' })
      .mockRejectedValueOnce(new Error('queue write failed'))

    await expect(extendAliasForIssue('q1', OLD, { from: 0, to: 0 })).rejects.toThrow(
      'queue write failed'
    )
    expect(update).toHaveBeenLastCalledWith('alias_old', {
      valid_from_year: 0,
      valid_to_year: 2024,
    })
  })
})

describe('mapUnresolvedAlias', () => {
  it('creates the alias row then marks the queue row resolved', async () => {
    create.mockResolvedValueOnce({ id: 'alias_1' })

    const alias = await mapUnresolvedAlias('q1', 'Golden Triangle - Tenaya 1and2', ['u1', 'u2'], {
      validFromYear: 2025,
      sourceField: 'Family Camp Cabin',
    })

    const [aliasPayload] = create.mock.calls[0] as [Partial<LodgingAliasRecord>]
    expect(aliasPayload.alias_string).toBe('Golden Triangle - Tenaya 1and2')
    expect(aliasPayload.member_units).toEqual(['u1', 'u2'])
    expect(aliasPayload.valid_from_year).toBe(2025)
    expect(aliasPayload.source_field).toBe('Family Camp Cabin')

    expect(update).toHaveBeenCalledWith('q1', { is_resolved: true, resolved_alias: 'alias_1' })
    expect(alias).toEqual({ id: 'alias_1' })
  })

  // The name can wait in two seasons, and one alias answers both (#2762).
  it('ticks the other open rows of the name too, and one that fails takes nothing back', async () => {
    create.mockResolvedValueOnce({ id: 'alias_1' })
    update.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('queue write failed'))

    await mapUnresolvedAlias('q1', 'Some Cabin', ['u1'], { alsoResolve: ['q2', 'q3'] })

    for (const id of ['q1', 'q2', 'q3']) {
      expect(update).toHaveBeenCalledWith(id, { is_resolved: true, resolved_alias: 'alias_1' })
    }
    expect(deleteRecord).not.toHaveBeenCalled()
  })

  it('refuses to create an alias with no member units', async () => {
    await expect(mapUnresolvedAlias('q1', 'Some Cabin', [])).rejects.toThrow(/at least one unit/i)
    expect(create).not.toHaveBeenCalled()
  })

  // Without this the natural staff retry produces a SECOND alias row carrying
  // the same alias_string and member_units. Two alias rows covering one string
  // in one year is exactly the state `ambiguous_alias` exists to flag, and the
  // migration notes that kind is only reachable through this admin UI.
  it('deletes the alias it just created when the queue update fails', async () => {
    create.mockResolvedValueOnce({ id: 'alias_1' })
    update.mockRejectedValueOnce(new Error('queue write failed'))
    deleteRecord.mockResolvedValueOnce(undefined)

    await expect(mapUnresolvedAlias('q1', 'Some Cabin', ['u1'])).rejects.toThrow(
      'queue write failed'
    )

    expect(deleteRecord).toHaveBeenCalledWith('alias_1')
  })

  it('still reports the original failure when the rollback itself fails', async () => {
    // The staffer needs to know the queue write failed. Surfacing a cleanup
    // error instead would send them looking in the wrong place.
    create.mockResolvedValueOnce({ id: 'alias_1' })
    update.mockRejectedValueOnce(new Error('queue write failed'))
    deleteRecord.mockRejectedValueOnce(new Error('rollback also failed'))

    await expect(mapUnresolvedAlias('q1', 'Some Cabin', ['u1'])).rejects.toThrow(
      'queue write failed'
    )
  })
})

describe('deleteLodgingAlias', () => {
  // Deleting an alias behind a RESOLVED queue item silences that item forever:
  // ingest writes is_resolved only on create, so the re-encountered cabin
  // string updates the existing row without reopening it. Reopening first both
  // restores the work item and clears the reference the Go guard checks.
  it('reopens every queue item the alias resolved before deleting it', async () => {
    getFullList.mockResolvedValueOnce([{ id: 'q1' }, { id: 'q2' }])

    await deleteLodgingAlias('alias_1')

    expect(update).toHaveBeenCalledWith('q1', { is_resolved: false, resolved_alias: '' })
    expect(update).toHaveBeenCalledWith('q2', { is_resolved: false, resolved_alias: '' })
    expect(deleteRecord).toHaveBeenCalledWith('alias_1')
  })

  it('deletes an alias no queue item points at without touching the queue', async () => {
    getFullList.mockResolvedValueOnce([])

    await deleteLodgingAlias('alias_1')

    expect(update).not.toHaveBeenCalled()
    expect(deleteRecord).toHaveBeenCalledWith('alias_1')
  })

  it('does not delete the alias when reopening a queue item fails', async () => {
    // Otherwise the Go guard rejects the delete anyway and the staffer sees a
    // confusing second error; worse, a partial reopen would be invisible.
    getFullList.mockResolvedValueOnce([{ id: 'q1' }])
    update.mockRejectedValueOnce(new Error('reopen failed'))

    await expect(deleteLodgingAlias('alias_1')).rejects.toThrow('reopen failed')
    expect(deleteRecord).not.toHaveBeenCalled()
  })
})

describe('listAmbiguousSessionIssues', () => {
  it('reads the ingest work queue, ambiguous-session rows only, for one season', async () => {
    await listAmbiguousSessionIssues(2026)

    expect(collection).toHaveBeenCalledWith('lodging_ingest_issues')
    const [options] = getFullList.mock.calls[0] as [{ filter?: string; sort?: string }]
    expect(options.filter).toContain('year = 2026')
    expect(options.filter).toContain('kind = "ambiguous_session"')
    expect(options.filter).toContain('is_resolved = false')
  })

  // A family in two weekends has one cabin value a year, so the sync keeps both weekends as candidates.
  const ROW = {
    id: 'a1',
    kind: 'ambiguous_session',
    raw_value: 'Cabin B',
    year: 2026,
    household_cm_id: 1000001,
    person_cm_id: 0,
    candidate_session_cm_ids: [1000101, 1000102],
    last_seen: '2026-12-08 10:00:00.000Z',
  }

  /** The open rows, and the weekends camp_sessions holds for them: `cancelled` ones carry a date. */
  function season(rows: unknown[], cancelled: readonly number[]) {
    getFullList.mockImplementation((options: { filter?: string }) => {
      if (options.filter?.includes('kind = "ambiguous_session"')) return Promise.resolve(rows)
      const ids = [...(options.filter ?? '').matchAll(/cm_id = (\d+)/g)].map((m) => Number(m[1]))
      return Promise.resolve(
        ids.map((cmId) => ({
          cm_id: cmId,
          cancelled_at: cancelled.includes(cmId) ? '2026-06-01 19:00:00.000Z' : '',
        }))
      )
    })
  }

  it('leaves a cancelled weekend out of a row, and the row keeps the one that runs', async () => {
    season([ROW], [1000101])

    const { rows } = await listAmbiguousSessionIssues(2026)

    expect(rows).toEqual([{ ...ROW, candidate_session_cm_ids: [1000102] }])
    expect(collection.mock.calls.map(([name]) => name)).toEqual([
      'lodging_ingest_issues',
      'camp_sessions',
    ])
    const [sessionOptions] = getFullList.mock.calls[1] as [{ filter?: string; fields?: string }]
    expect(sessionOptions.filter).toContain('year = 2026')
    expect(sessionOptions.fields).toContain('cancelled_at')
  })

  it('drops a row that has only cancelled weekends left', async () => {
    const other = { ...ROW, id: 'a2', candidate_session_cm_ids: [1000102, 1000103] }
    season([ROW, other], [1000101, 1000102])

    const { rows } = await listAmbiguousSessionIssues(2026)

    expect(rows.map((row) => [row.id, row.candidate_session_cm_ids])).toEqual([['a2', [1000103]]])
  })

  // The queue calls a row outdated when it is older than the newest one. A row that goes still tells when the last sync ran.
  it('says when the newest open row was seen, one that goes included', async () => {
    const older = {
      ...ROW,
      id: 'a2',
      candidate_session_cm_ids: [1000103],
      last_seen: '2026-11-02 10:00:00.000Z',
    }
    season([ROW, older], [1000101, 1000102])

    const { rows, newestSeen } = await listAmbiguousSessionIssues(2026)

    expect(rows.map((row) => row.id)).toEqual(['a2'])
    expect(newestSeen).toBe(ROW.last_seen)
  })

  it('brings the row back as it was once the weekends are unmarked', async () => {
    season([ROW], [1000101, 1000102])
    expect((await listAmbiguousSessionIssues(2026)).rows).toEqual([])

    season([ROW], [])
    expect((await listAmbiguousSessionIssues(2026)).rows).toEqual([ROW])
  })

  it('keeps a weekend camp_sessions does not hold, and a row that names none', async () => {
    const none = { ...ROW, id: 'a3', candidate_session_cm_ids: [] }
    getFullList.mockImplementation((options: { filter?: string }) =>
      Promise.resolve(options.filter?.includes('kind = "ambiguous_session"') ? [ROW, none] : [])
    )
    expect((await listAmbiguousSessionIssues(2026)).rows).toEqual([ROW, none])
  })
})

describe('confirmSessionAttribution', () => {
  // Contract, per LodgingIngestIssueRecord.confirmed_session_cm_id's own doc
  // comment: PATCH the two fields TOGETHER. is_resolved's false -> true
  // transition is what fires `replayOnResolve` server-side; writing
  // confirmed_session_cm_id alone would leave the row open and unplaced.
  it('writes confirmed_session_cm_id alongside is_resolved: true, in one PATCH', async () => {
    update.mockResolvedValueOnce({ id: 'q1', confirmed_session_cm_id: 940000010 })

    const row = await confirmSessionAttribution('q1', 940000010)

    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith('q1', {
      confirmed_session_cm_id: 940000010,
      is_resolved: true,
    })
    expect(row).toEqual({ id: 'q1', confirmed_session_cm_id: 940000010 })
  })
})

describe('ignoreIngestIssue', () => {
  it('resolves the queue row without creating an alias, and leaves resolved_alias empty', async () => {
    await ignoreIngestIssue('q1', 'Not a cabin name.')

    expect(create).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledWith('q1', {
      is_resolved: true,
      resolution_note: 'Not a cabin name.',
    })
  })
})

describe('confirmLodgingUnits', () => {
  it('confirms every id and reports how many landed', async () => {
    const confirmed = await confirmLodgingUnits(['u1', 'u2'])

    expect(update).toHaveBeenNthCalledWith(1, 'u1', { is_confirmed: true })
    expect(update).toHaveBeenNthCalledWith(2, 'u2', { is_confirmed: true })
    expect(confirmed).toBe(2)
  })

  it('keeps going when one write fails, because a partial bulk action must be reportable', async () => {
    update.mockRejectedValueOnce(new Error('nope')).mockResolvedValueOnce({ id: 'u2' })

    const confirmed = await confirmLodgingUnits(['u1', 'u2'])

    expect(update).toHaveBeenCalledTimes(2)
    expect(confirmed).toBe(1)
  })

  it('does nothing for an empty selection', async () => {
    expect(await confirmLodgingUnits([])).toBe(0)
    expect(update).not.toHaveBeenCalled()
  })
})

/**
 * The FLUSH for kindred#2396's session-map pin drag — every move made during
 * one Edit-pins session, written on EXIT rather than one write per drop.
 * Mirrors `confirmLodgingUnits`'s bulk-write shape on purpose: every write is
 * attempted even if one fails, and the caller finds out how many actually
 * landed rather than the batch aborting on the first rejection.
 */
describe('updateLodgingUnitPositions', () => {
  it('writes every pin and reports how many landed', async () => {
    const landed = await updateLodgingUnitPositions([
      { id: 'u1', map_x: 0.31, map_y: 0.44 },
      { id: 'u2', map_x: 0.62, map_y: 0.18 },
    ])

    expect(update).toHaveBeenNthCalledWith(1, 'u1', { map_x: 0.31, map_y: 0.44 })
    expect(update).toHaveBeenNthCalledWith(2, 'u2', { map_x: 0.62, map_y: 0.18 })
    expect(landed).toBe(2)
  })

  it('keeps writing the rest when one drop fails, and reports the true count', async () => {
    update.mockRejectedValueOnce(new Error('nope')).mockResolvedValueOnce({ id: 'u2' })

    const landed = await updateLodgingUnitPositions([
      { id: 'u1', map_x: 0.31, map_y: 0.44 },
      { id: 'u2', map_x: 0.62, map_y: 0.18 },
    ])

    expect(update).toHaveBeenCalledTimes(2)
    expect(landed).toBe(1)
  })

  it('does nothing for an empty batch', async () => {
    expect(await updateLodgingUnitPositions([])).toBe(0)
    expect(update).not.toHaveBeenCalled()
  })
})

describe('reorderLodgingAreas', () => {
  it('writes sort_order from 1 in the given order', async () => {
    await reorderLodgingAreas(['a3', 'a1', 'a2'])

    expect(update).toHaveBeenNthCalledWith(1, 'a3', { sort_order: 1 })
    expect(update).toHaveBeenNthCalledWith(2, 'a1', { sort_order: 2 })
    expect(update).toHaveBeenNthCalledWith(3, 'a2', { sort_order: 3 })
  })

  // Pinning the real behaviour rather than the behaviour the docstring used to
  // claim. A mid-loop failure DOES leave a partial reorder, and because a
  // reorder is a swap, the two swapped rows can end up sharing a rank: writing
  // a3 -> 1 and then failing on a1 leaves a1 at its old 1 too. The loop stops
  // rather than pressing on, so the surviving state is the shorter prefix, and
  // the caller surfaces the error.
  it('stops at the first failure and leaves the remaining areas untouched', async () => {
    update.mockResolvedValueOnce({ id: 'a3' }).mockRejectedValueOnce(new Error('network'))

    await expect(reorderLodgingAreas(['a3', 'a1', 'a2'])).rejects.toThrow('network')

    expect(update).toHaveBeenCalledTimes(2)
    expect(update).toHaveBeenNthCalledWith(1, 'a3', { sort_order: 1 })
    expect(update).toHaveBeenNthCalledWith(2, 'a1', { sort_order: 2 })
  })
})
