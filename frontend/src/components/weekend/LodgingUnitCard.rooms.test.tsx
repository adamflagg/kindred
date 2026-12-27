/**
 * Who is in which room, on a building drawn as one card (kindred#2458). Owner
 * ruling, 2026-12-23: "Yes, a line above the name".
 *
 * Fictional data throughout.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow, WriteInCoverRow } from '../../types/lodging'
import type { BoardSlot } from './boardLayout'
import { LodgingUnitCard } from './LodgingUnitCard'

function unit(code: string, name: string, overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: `id-${code}`,
    code,
    name,
    area_code: 'OC',
    area_name: 'Orchard and Creek',
    sleeps: 4,
    bathroom: 'shared',
    is_confirmed: true,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    is_family_available: true,
    ...overrides,
  }
}

const HOUSE = unit('orchard', 'Orchard House', { is_container: true, is_combined: true })
const UNITS = [
  HOUSE,
  unit('orchard-front', 'Orchard Front', { parent_code: 'orchard' }),
  unit('orchard-loft', 'Orchard Loft', { parent_code: 'orchard' }),
  unit('orchard-back', 'Orchard Back', { parent_code: 'orchard' }),
]

function family(id: number, child: string, codes: string[]): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: id,
    display_name: `${child} household`,
    adults: [],
    children: [{ person_cm_id: id + 1, display_name: child, age: 8 }],
    party_size: 2,
    unit_code: codes.length === 1 ? codes[0] : '',
    unit_codes: codes,
    unit_name: codes.join(' + '),
  } as RosterPartyRow
}

function writeIn(code: string, name: string): WriteInCoverRow {
  return { unit_id: `id-${code}`, unit_code: code, unit_name: code, occupant_name: name, note: '' }
}

function draw(
  parties: RosterPartyRow[],
  card: LodgingUnitRow = HOUSE,
  rest: Partial<Parameters<typeof LodgingUnitCard>[0]> = {}
) {
  const slot: BoardSlot = { unit: card, parties, consent: null }
  const units = UNITS.map((row) => (row.code === card.code ? card : row))
  return render(
    <LodgingUnitCard slot={slot} units={units} onOpenParty={() => undefined} {...rest} />
  )
}

const lines = () => screen.queryAllByTestId('occupant-rooms').map((line) => line.textContent)

const TAMSIN = family(1000001, 'Tamsin Fukunaga', ['orchard-front'])
const MARCUS = family(1000011, 'Marcus Escamilla', ['orchard-loft', 'orchard-back'])

describe('LodgingUnitCard — whose room is whose on a building drawn as one card', () => {
  it('names each family’s room above its name, and both rooms of a family in two', () => {
    const { container } = draw([TAMSIN, MARCUS])

    expect(lines()).toEqual(['Orchard Front', 'Orchard Loft + Orchard Back'])
    const card = container.querySelector('[data-family-card]')
    expect(card?.textContent.indexOf('Orchard Front')).toBe(0)
  })

  it('names a write-in’s room the same way', () => {
    const { container } = draw([TAMSIN], {
      ...HOUSE,
      write_ins: [writeIn('orchard-back', 'Walter Ravenscroft')],
    })

    expect(lines()).toEqual(['Orchard Back', 'Orchard Front'])
    const card = container.querySelector('[data-write-in-card]')
    expect(card?.textContent.indexOf('Orchard Back')).toBe(0)
  })

  it('keeps a write-in’s room on screen while its name is being edited', () => {
    draw(
      [TAMSIN],
      { ...HOUSE, write_ins: [writeIn('orchard-back', 'Walter Ravenscroft')] },
      { canSetAvailability: true, onSetAvailability: vi.fn() }
    )

    fireEvent.click(screen.getByRole('button', { name: 'Edit write-in Walter Ravenscroft' }))

    expect(screen.getByRole('textbox', { name: 'Occupant' })).toBeInTheDocument()
    expect(lines()).toEqual(['Orchard Back', 'Orchard Front'])
  })

  it('says nothing for one family alone, whichever rooms it has', () => {
    draw([MARCUS])
    expect(lines()).toEqual([])
  })

  it('says nothing for a family holding the whole building', () => {
    draw([family(1000021, 'Odette Kingsolver', ['orchard']), TAMSIN])
    expect(lines()).toEqual(['Orchard Front'])
  })

  it('says nothing on a single room two families share', () => {
    const room = UNITS[1]!
    draw([TAMSIN, family(1000031, 'Emeka Kingsolver', ['orchard-front'])], room)
    expect(lines()).toEqual([])
  })
})
