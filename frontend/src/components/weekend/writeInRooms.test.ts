/**
 * The rooms an adult weekend's Requests tab offers a new write-in (kindred#2893): the cards the
 * board draws, each with how full the board's own Assign dialog says it is. Fictional data only.
 */
import { describe, expect, it } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { writeInRooms } from './writeInRooms'

function unit(code: string, overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: `u_${code}`,
    code,
    name: code,
    area_code: 'RG',
    area_name: 'Ridge',
    sleeps: 12,
    bathroom: 'shared',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    is_confirmed: true,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    shareability: 'shareable',
    family_available_override: null,
    reason: '',
    is_family_available: true,
    map_x: 0.5,
    map_y: 0.5,
    ...overrides,
  }
}

function guest(personCmId: number, unitCode: string): RosterPartyRow {
  return {
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: personCmId,
    display_name: `Guest ${String(personCmId)}`,
    party_size: 1,
    unit_code: unitCode,
    unit_name: unitCode,
    unit_codes: unitCode === '' ? [] : [unitCode],
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
  }
}

const names = (units: LodgingUnitRow[], parties: RosterPartyRow[] = []) =>
  writeInRooms(parties, units).map((room) => room.name)

describe('writeInRooms', () => {
  it('lists the rooms in the order the board draws them, with their unit ids', () => {
    expect(writeInRooms([], [unit('Ridge 10'), unit('Ridge 2')])).toEqual([
      { unitId: 'u_Ridge 2', name: 'Ridge 2', fullness: '8 of 8 guest places free' },
      { unitId: 'u_Ridge 10', name: 'Ridge 10', fullness: '8 of 8 guest places free' },
    ])
  })

  it('offers a full room, and says it is full', () => {
    const guests = Array.from({ length: 8 }, (_, i) => guest(1000001 + i, 'Ridge 1'))
    expect(writeInRooms(guests, [unit('Ridge 1')])).toEqual([
      { unitId: 'u_Ridge 1', name: 'Ridge 1', fullness: '0 of 8 guest places free' },
    ])
  })

  it('states guests and beds for a room the board makes no capacity claim about', () => {
    const house = unit('Owl House', { shareability: 'single_party', sleeps: 4 })
    expect(writeInRooms([guest(1000001, 'Owl House')], [house])[0]?.fullness).toBe(
      '1 guest · 4 beds'
    )
  })

  it('leaves out the bed types the Assign dialog goes on to name', () => {
    const beds = [{ type: 'queen', count: 2 }]
    const house = unit('Owl House', { shareability: 'single_party', sleeps: 4, beds })
    expect(writeInRooms([], [house, unit('Ridge 1', { beds })]).map((r) => r.fullness)).toEqual([
      '0 guests · 4 beds',
      '8 of 8 guest places free',
    ])
  })

  it("offers a split building's rooms, and a merged building in place of its rooms", () => {
    const rooms = [unit('Owl Up', { parent_code: 'Owl' }), unit('Owl Down', { parent_code: 'Owl' })]
    const building = (combined: boolean) =>
      unit('Owl', { is_container: true, is_combined: combined })
    expect(names([building(false), ...rooms])).toEqual(['Owl Down', 'Owl Up'])
    expect(names([building(true), ...rooms])).toEqual(['Owl'])
  })

  it('leaves out a room the board does not draw', () => {
    expect(names([unit('Ridge 1'), unit('Ridge 2', { is_active: false })])).toEqual(['Ridge 1'])
  })
})
