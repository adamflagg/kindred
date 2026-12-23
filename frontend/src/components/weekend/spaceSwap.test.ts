/**
 * Two weekend spaces trading everyone (kindred#3667): who moves, which spaces can be picked, and what the board
 * draws before the server answers. `applySwap` has to place people where `api/services/lodging_swap_service.py`
 * will, so these cases mirror `tests/unit/api/services/test_lodging_swap_service.py`. Fictional data throughout.
 */
import { describe, expect, it } from 'vitest'

import type {
  LodgingUnitRow,
  RosterPartyRow,
  WeekendRoster,
  WriteInCoverRow,
} from '../../types/lodging'
import { buildBoard } from './boardLayout'
import {
  applySwap,
  hasSomebodyToSwap,
  swapChoices,
  swapMovers,
  wholeBuildingHold,
} from './spaceSwap'

function unit(code: string, overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: `id_${code}`,
    code,
    name: code.toUpperCase(),
    area_code: 'CG',
    area_name: 'Cedar Grove',
    sleeps: 8,
    is_active: true,
    is_container: false,
    parent_code: '',
    is_combined: false,
    inventory_class: 'family_pool',
    is_family_available: true,
    ...overrides,
  }
}

function writeIn(code: string, name: string, overrides: Partial<WriteInCoverRow> = {}) {
  return {
    unit_id: `id_${code}`,
    unit_code: code,
    unit_name: code.toUpperCase(),
    occupant_name: name,
    note: '',
    party_size: null,
    relation: 'own' as const,
    unit_sleeps: 8,
    ...overrides,
  }
}

let nextId = 1000001
function family(name: string, codes: string[]): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: nextId++,
    person_cm_id: 0,
    display_name: name,
    unit_code: codes.length === 1 ? (codes[0] ?? '') : '',
    unit_name: codes.map((code) => code.toUpperCase()).join(' + '),
    unit_codes: codes,
    is_merged_slot: codes.length > 1,
  }
}

/** Two cabins and a house of three rooms, drawn as rooms unless `combined`. */
type Patch = Partial<
  Record<'cabin1' | 'cabin2' | 'house' | 'room1' | 'room2' | 'room3', Partial<LodgingUnitRow>>
>
function inventory(combined = false, patch: Patch = {}) {
  return [
    unit('cabin1', patch.cabin1),
    unit('cabin2', patch.cabin2),
    unit('house', { is_container: true, is_combined: combined, sleeps: null, ...patch.house }),
    unit('room1', { parent_code: 'house', ...patch.room1 }),
    unit('room2', { parent_code: 'house', ...patch.room2 }),
    unit('room3', { parent_code: 'house', ...patch.room3 }),
  ]
}

function roster(parties: RosterPartyRow[], units: LodgingUnitRow[]): WeekendRoster {
  return { year: 2026, session_cm_id: 1000001, session_name: 'Weekend 1', parties, units }
}

function placements(result: WeekendRoster): Record<string, string[]> {
  return Object.fromEntries(
    (result.parties ?? []).map((party) => [party.display_name, party.unit_codes ?? []])
  )
}

function occupants(result: WeekendRoster, code: string): string[] {
  const found = (result.units ?? []).find((candidate) => candidate.code === code)
  return (found?.write_ins ?? []).map((cover) => cover.occupant_name ?? '')
}

function choicesFrom(
  sourceCode: string,
  parties: RosterPartyRow[],
  units: LodgingUnitRow[],
  sessionType = 'family'
) {
  const source = units.find((candidate) => candidate.code === sourceCode)
  if (source === undefined) throw new Error(`no unit ${sourceCode}`)
  return swapChoices({ source, board: buildBoard(parties, units), parties, units, sessionType })
}

describe('applySwap — families', () => {
  it('trades everyone in two cabins', () => {
    const parties = [
      family('Johnson', ['cabin1']),
      family('Garcia', ['cabin1']),
      family('Chen', ['cabin2']),
    ]
    const after = applySwap(roster(parties, inventory()), 'cabin1', 'cabin2')

    expect(placements(after)).toEqual({ Johnson: ['cabin2'], Garcia: ['cabin2'], Chen: ['cabin1'] })
    expect(after.parties?.[0]).toMatchObject({
      unit_code: 'cabin2',
      unit_name: 'CABIN2',
      is_merged_slot: false,
    })
  })

  it('leaves everyone else as the same object, so their cards do not redraw', () => {
    const parties = [family('Johnson', ['cabin1']), family('Chen', ['room1'])]
    const after = applySwap(roster(parties, inventory()), 'cabin1', 'cabin2')

    expect(after.parties?.[1]).toBe(parties[1])
  })

  it('sends a combined house whole, and lands the others on the house', () => {
    const parties = [
      family('Johnson', ['house']),
      family('Garcia', ['room2']),
      family('Chen', ['cabin1']),
    ]
    const after = applySwap(roster(parties, inventory(true)), 'house', 'cabin1')

    expect(placements(after)).toEqual({ Johnson: ['cabin1'], Garcia: ['cabin1'], Chen: ['house'] })
  })

  it('keeps the rooms a family holds outside the swap', () => {
    const parties = [family('Johnson', ['room1', 'room2'])]
    const after = applySwap(roster(parties, inventory()), 'room1', 'cabin1')

    expect(after.parties?.[0]).toMatchObject({
      unit_codes: ['cabin1', 'room2'],
      unit_code: '',
      unit_name: 'CABIN1 + ROOM2',
      is_merged_slot: true,
    })
  })

  it('gives up only the swapped room of a house held whole', () => {
    const after = applySwap(roster([family('Johnson', ['house'])], inventory()), 'room1', 'cabin1')
    expect(placements(after)).toEqual({ Johnson: ['cabin1', 'room2', 'room3'] })
  })

  it('leaves a family standing in both spaces where it is', () => {
    const parties = [family('Johnson', ['room1', 'room2']), family('Chen', ['room1'])]
    const after = applySwap(roster(parties, inventory()), 'room1', 'room2')

    expect(placements(after)).toEqual({ Johnson: ['room1', 'room2'], Chen: ['room2'] })
  })
})

describe('applySwap — write-ins', () => {
  it('trades them, each as the new space’s own, with its note, size and Jotform answers', () => {
    const units = inventory(false, {
      cabin1: {
        write_ins: [
          writeIn('cabin1', 'Riley Sam', {
            note: 'late arrival',
            party_size: 2,
            bunking_request: { submission_ids: ['sub1'] } as never,
          }),
        ],
      },
      cabin2: { sleeps: 4, write_ins: [writeIn('cabin2', 'Olivia Chen')] },
    })
    const after = applySwap(roster([], units), 'cabin1', 'cabin2')

    expect(occupants(after, 'cabin1')).toEqual(['Olivia Chen'])
    const landed = after.units?.find((candidate) => candidate.code === 'cabin2')?.write_ins
    expect(landed).toEqual([
      {
        unit_id: 'id_cabin2',
        unit_code: 'cabin2',
        unit_name: 'CABIN2',
        occupant_name: 'Riley Sam',
        note: 'late arrival',
        party_size: 2,
        relation: 'own',
        unit_sleeps: 4,
        bunking_request: { submission_ids: ['sub1'] },
      },
    ])
  })

  it('brings every room’s write-in out of a combined house, once each', () => {
    const inRoom1 = writeIn('room1', 'Riley Sam')
    const inRoom2 = writeIn('room2', 'Olivia Chen')
    const units = inventory(true, {
      house: {
        write_ins: [
          { ...inRoom1, relation: 'descendant' },
          { ...inRoom2, relation: 'descendant' },
        ],
      },
      room1: { write_ins: [inRoom1] },
      room2: { write_ins: [inRoom2] },
    })
    const after = applySwap(roster([], units), 'house', 'cabin1')

    expect(occupants(after, 'cabin1')).toEqual(['Riley Sam', 'Olivia Chen'])
    expect(occupants(after, 'house')).toEqual([])
    expect(occupants(after, 'room1')).toEqual([])
  })
})

describe('swapMovers', () => {
  it('counts families and write-ins on both sides, and nobody who stays', () => {
    const parties = [
      family('Johnson', ['room1', 'room2']),
      family('Chen', ['room1']),
      family('Garcia', ['cabin1']),
    ]
    const units = inventory(false, { room2: { write_ins: [writeIn('room2', 'Riley Sam')] } })

    expect(swapMovers({ parties, units, sessionType: 'family' }, 'room1', 'room2')).toEqual({
      leaving: 1,
      arriving: 1,
    })
  })

  it('counts a write-in as its recorded size on an adult weekend, and as one family otherwise', () => {
    const units = inventory(false, {
      cabin2: { write_ins: [writeIn('cabin2', 'Riley Sam', { party_size: 3 })] },
    })
    const parties = [family('Johnson', ['cabin1'])]

    expect(swapMovers({ parties, units, sessionType: 'adult' }, 'cabin1', 'cabin2').arriving).toBe(
      3
    )
    expect(swapMovers({ parties, units, sessionType: 'family' }, 'cabin1', 'cabin2').arriving).toBe(
      1
    )
  })
})

describe('hasSomebodyToSwap', () => {
  const slot = (parties: RosterPartyRow[], writeIns: WriteInCoverRow[] = []) => ({
    unit: unit('cabin1', { write_ins: writeIns }),
    parties,
    consent: null,
  })

  it('is false for an empty space', () => {
    expect(hasSomebodyToSwap(slot([]))).toBe(false)
  })

  it('is true for a family or for a write-in alone', () => {
    expect(hasSomebodyToSwap(slot([family('Johnson', ['cabin1'])]))).toBe(true)
    expect(hasSomebodyToSwap(slot([], [writeIn('cabin1', 'Riley Sam')]))).toBe(true)
  })

  it('is false when the only name on the card is written in for the whole building', () => {
    const above = writeIn('house', 'Riley Sam', { relation: 'ancestor' })
    expect(hasSomebodyToSwap(slot([], [above]))).toBe(false)
  })
})

describe('swapChoices', () => {
  const ids = (choices: Array<{ id: string }>) => choices.map((choice) => choice.id)

  it('lists every other drawn space in board order, saying who is in each and how many it sleeps', () => {
    const parties = [
      family('Johnson', ['cabin1']),
      family('Garcia', ['room1']),
      family('Chen', ['room1']),
    ]
    const units = inventory(false, {
      room2: { sleeps: null, write_ins: [writeIn('room2', 'Riley Sam')] },
    })

    const group = 'Cedar Grove'
    expect(choicesFrom('cabin1', parties, units)).toEqual([
      { id: 'id_cabin2', name: 'CABIN2', headcount: 'empty · sleeps 8', group },
      { id: 'id_room1', name: 'ROOM1', headcount: '2 families · sleeps 8', group },
      { id: 'id_room2', name: 'ROOM2', headcount: '1 family', group },
      { id: 'id_room3', name: 'ROOM3', headcount: 'empty · sleeps 8', group },
    ])
  })

  it('counts guests on an adult weekend, a write-in as the size recorded for it', () => {
    const units = inventory(false, {
      cabin2: {
        write_ins: [
          writeIn('cabin2', 'Riley Sam', { party_size: 2 }),
          writeIn('cabin2', 'Olivia Chen'),
        ],
      },
    })
    const choices = choicesFrom('cabin1', [family('Johnson', ['cabin1'])], units, 'adult')

    expect(choices[0]?.headcount).toBe('3 guests · 8 beds')
  })

  it('says what an adult weekend judges each space against, as its card does', () => {
    const units = inventory(true, {
      cabin2: { sleeps: 5, shareability: 'shareable' },
      house: { shareability: 'shareable' },
    })
    const choices = choicesFrom('cabin1', [family('Johnson', ['cabin1'])], units, 'adult')

    expect(choices.map(({ headcount }) => headcount)).toEqual([
      'empty · up to 8',
      'empty · 24 beds',
    ])
  })

  it('offers a combined house as one space', () => {
    const units = inventory(true)
    const choices = choicesFrom('cabin1', [family('Johnson', ['cabin1'])], units)

    expect(choices.map(({ id, headcount }) => [id, headcount])).toEqual([
      ['id_cabin2', 'empty · sleeps 8'],
      ['id_house', 'empty · sleeps 24'],
    ])
  })

  it('offers a space too small for the group, as a drag does', () => {
    const units = inventory(false, { cabin2: { sleeps: 1 } })
    const parties = [family('Johnson', ['cabin1']), family('Garcia', ['cabin1'])]

    expect(ids(choicesFrom('cabin1', parties, units))).toContain('id_cabin2')
  })

  it('never sends anyone into a deactivated space, from either side', () => {
    const units = inventory(false, { cabin2: { is_active: false } })
    const parties = [family('Johnson', ['cabin1']), family('Chen', ['cabin2'])]

    expect(ids(choicesFrom('cabin1', parties, units))).not.toContain('id_cabin2')
    // Its own people can leave for an empty space, not trade with an occupied one.
    expect(ids(choicesFrom('cabin2', parties, units))).toEqual(['id_room1', 'id_room2', 'id_room3'])
  })

  it('never sends a write-in into a staff cabin, where the board would stop drawing it', () => {
    const units = inventory(false, {
      cabin1: { write_ins: [writeIn('cabin1', 'Riley Sam')] },
      cabin2: { inventory_class: 'staff_default', is_family_available: true },
    })
    const parties = [family('Chen', ['cabin2']), family('Garcia', ['room1'])]

    expect(ids(choicesFrom('cabin1', parties, units))).not.toContain('id_cabin2')
    expect(ids(choicesFrom('cabin2', parties, units))).not.toContain('id_cabin1')
    expect(ids(choicesFrom('room1', parties, units))).toContain('id_cabin2')
  })

  it('leaves out a room whose whole building is written in, even when its card shows only its own', () => {
    const units = inventory(false, {
      house: { write_ins: [writeIn('house', 'Riley Sam')] },
      room1: { write_ins: [writeIn('room1', 'Olivia Chen')] },
    })
    expect(ids(choicesFrom('cabin1', [family('Johnson', ['cabin1'])], units))).toEqual([
      'id_cabin2',
    ])
  })

  it('offers nothing from such a room, and names who holds the building', () => {
    const units = inventory(false, { house: { write_ins: [writeIn('house', 'Riley Sam')] } })
    const parties = [family('Johnson', ['room1'])]

    expect(choicesFrom('room1', parties, units)).toEqual([])
    const room1 = units.find((candidate) => candidate.code === 'room1') as LodgingUnitRow
    expect(wholeBuildingHold(room1, units)).toEqual({ occupant: 'Riley Sam', building: 'HOUSE' })
  })

  it('leaves out a space when nobody would move', () => {
    const parties = [family('Johnson', ['room1', 'room2'])]
    expect(ids(choicesFrom('room1', parties, inventory()))).not.toContain('id_room2')
  })
})
