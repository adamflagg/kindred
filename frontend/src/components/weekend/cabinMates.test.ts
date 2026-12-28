/**
 * Who the guest panel's "Sharing <cabin>" section lists (kindred#2754): the people on the same
 * card or cards the board draws for this guest. Fictional data only.
 */
import { describe, expect, it } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow, WriteInCoverRow } from '../../types/lodging'
import { cabinMates, cabinOnBoard } from './cabinMates'

function unit(code: string, overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: `u_${code}`,
    code,
    name: code,
    area_code: 'RG',
    area_name: 'Ridge',
    sleeps: 12,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    is_family_available: true,
    ...overrides,
  }
}

function guest(name: string, codes: string[], overrides: Partial<RosterPartyRow> = {}) {
  return {
    grain: 'person',
    person_cm_id: [...name].reduce((sum, ch) => sum * 31 + ch.charCodeAt(0), 7) % 1000003,
    display_name: name,
    unit_code: codes.length === 1 ? codes[0] : '',
    unit_name: codes.join(' + '),
    unit_codes: codes,
    is_merged_slot: codes.length > 1,
    ...overrides,
  } as RosterPartyRow
}

function cover(name: string, code: string, overrides: Partial<WriteInCoverRow> = {}) {
  return {
    unit_id: `u_${code}`,
    unit_code: code,
    unit_name: code,
    occupant_name: name,
    note: 'Arrives late, keep the lower bunk',
    ...overrides,
  } as WriteInCoverRow
}

const names = (mates: ReturnType<typeof cabinMates>) =>
  mates === null ? null : mates.guests.map((g) => g.display_name)

describe('cabinMates', () => {
  const pilar = guest('Pilar Birdsong', ['Cabin 1'])

  it('is everyone else in the cabin, by name', () => {
    const parties = [
      guest('Quiana Voss', ['Cabin 1']),
      pilar,
      guest('Bianca Quesada', ['Cabin 1']),
      guest('Katya Popescu', ['Cabin 2']),
      guest('Greta Nakagawa', []),
    ]
    const mates = cabinMates(pilar, parties, [unit('Cabin 1'), unit('Cabin 2')])
    expect(mates?.cabin).toBe('Cabin 1')
    expect(names(mates)).toEqual(['Bianca Quesada', 'Quiana Voss'])
    expect(mates?.writeIns).toEqual([])
  })

  it('is null for a guest with no cabin, never the other unplaced guests', () => {
    const unplaced = guest('Greta Nakagawa', [])
    expect(cabinMates(unplaced, [unplaced, guest('Leila Crowhurst', [])], [])).toBeNull()
  })

  it('is empty, not null, for a guest alone in a room', () => {
    expect(cabinMates(pilar, [pilar], [unit('Cabin 1')])).toEqual({
      cabin: 'Cabin 1',
      guests: [],
      writeIns: [],
      people: 0,
    })
  })

  it('keeps two guests of one name apart', () => {
    const one = guest('Hugo Quillfeather', ['Cabin 1'], { person_cm_id: 1000001 })
    const two = guest('Hugo Quillfeather', ['Cabin 1'], { person_cm_id: 1000002 })
    expect(cabinMates(one, [one, two], [unit('Cabin 1')])?.guests).toEqual([two])
  })

  it('lists a write-in by name alone, and an unnamed one as the board words it', () => {
    const cabin = unit('Cabin 1', {
      write_ins: [
        cover('Rosalind Zabriskie', 'Cabin 1'),
        cover('', 'Cabin 1', { unit_id: 'u_x', unit_code: 'x' }),
      ],
    })
    expect(cabinMates(pilar, [pilar], [cabin])?.writeIns).toEqual([
      { name: 'Rosalind Zabriskie', people: 1 },
      { name: 'Occupant not named', people: 1 },
    ])
  })

  it('counts people, not names: a write-in by its size, and one nobody sized as one', () => {
    const cabin = unit('Cabin 1', {
      write_ins: [
        cover('Kitchen crew', 'Cabin 1', { party_size: 3 }),
        cover('Rosalind Zabriskie', 'Cabin 1', { party_size: null }),
      ],
    })
    const mates = cabinMates(pilar, [pilar, guest('Quiana Voss', ['Cabin 1'])], [cabin])
    expect(mates?.writeIns).toEqual([
      { name: 'Kitchen crew', people: 3 },
      { name: 'Rosalind Zabriskie', people: 1 },
    ])
    expect(mates?.people).toBe(5)
  })

  describe('a house with rooms', () => {
    const rooms = [
      unit('Front', { parent_code: 'House' }),
      unit('Back', { parent_code: 'House', write_ins: [cover('Vera Penhallow', 'Back')] }),
    ]
    const front = guest('Freya Mahlangu', ['Front'])
    const back = guest('Ursula Bellweather', ['Back'])
    const whole = guest('Odette Ivanchuk', ['House'])

    it('combined: everyone in the house, under the house’s name, as its one card draws them', () => {
      const house = unit('House', {
        is_container: true,
        is_combined: true,
        write_ins: [cover('Vera Penhallow', 'Back')],
      })
      const mates = cabinMates(front, [front, back, whole], [house, ...rooms])
      expect(mates?.cabin).toBe('House')
      expect(names(mates)).toEqual(['Odette Ivanchuk', 'Ursula Bellweather'])
      expect(mates?.writeIns).toEqual([{ name: 'Vera Penhallow', people: 1 }])
    })

    it('split: the other room is not shared, and a guest on the whole house is', () => {
      const house = unit('House', { is_container: true, is_combined: false })
      const units = [house, ...rooms]
      expect(cabinMates(front, [front, back, whole], units)).toMatchObject({
        cabin: 'Front',
        writeIns: [],
      })
      expect(names(cabinMates(front, [front, back, whole], units))).toEqual(['Odette Ivanchuk'])
      expect(names(cabinMates(whole, [front, back, whole], units))).toEqual([
        'Freya Mahlangu',
        'Ursula Bellweather',
      ])
    })
  })

  it('a merged slot shares with anyone in either room, and one write-in over both counts once', () => {
    const house = cover('Vera Penhallow', 'House', { relation: 'ancestor' })
    const units = [unit('A', { write_ins: [house] }), unit('B', { write_ins: [house] }), unit('C')]
    const both = guest('Freya Mahlangu', ['A', 'B'])
    const mates = cabinMates(
      both,
      [both, guest('Ursula Bellweather', ['B']), guest('Odette Ivanchuk', ['C'])],
      units
    )
    expect(mates?.cabin).toBe('A + B')
    expect(names(mates)).toEqual(['Ursula Bellweather'])
    expect(mates?.writeIns).toEqual([{ name: 'Vera Penhallow', people: 1 }])
  })

  it('a cabin the registry does not hold still groups by its code and keeps its own name', () => {
    const lost = guest('Freya Mahlangu', ['gone'], { unit_name: 'Old Barn' })
    const other = guest('Ursula Bellweather', ['gone'], { unit_name: 'Old Barn' })
    expect(cabinMates(lost, [lost, other], [])).toMatchObject({
      cabin: 'Old Barn',
      guests: [other],
    })
  })
})

describe('cabinOnBoard: where a write-in’s panel says they are', () => {
  const house = (combined: boolean) => [
    unit('House', { is_container: true, is_combined: combined }),
    unit('Front', { parent_code: 'House' }),
    unit('Back', { parent_code: 'House' }),
  ]

  it.each([true, false])(
    'is their own room and the part of camp (drawn as one card: %s)',
    (one) => {
      expect(cabinOnBoard(['Back'], 'Back', house(one))).toBe('Back · Ridge')
    }
  )

  it('is the house for somebody written into the whole house', () => {
    expect(cabinOnBoard(['House'], 'House', house(true))).toBe('House · Ridge')
  })

  it('leaves the part of camp out when the cabin has none, or is not in the list', () => {
    expect(cabinOnBoard(['Cabin 1'], 'Cabin 1', [unit('Cabin 1', { area_name: '' })])).toBe(
      'Cabin 1'
    )
    expect(cabinOnBoard(['gone'], 'Old Barn', [])).toBe('Old Barn')
  })
})
