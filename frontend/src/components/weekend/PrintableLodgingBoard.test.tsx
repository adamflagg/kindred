/**
 * The printed Family Camp lodging board (OD-52): one paper section per board
 * area, one box per drawn unit, the Adult Reg mark after Adult Reg names.
 *
 * Fictional data throughout.
 */
import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow, WriteInCoverRow } from '../../types/lodging'
import { buildBoard } from './boardLayout'
import { PrintableLodgingBoard } from './PrintableLodgingBoard'

function unit(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: 'u1',
    code: 'cabin-3',
    name: 'Cabin 3',
    area_code: 'HC',
    area_name: 'Hillside Cabins',
    area_sort_order: 1,
    sleeps: 6,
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
    family_available_override: null,
    reason: '',
    is_family_available: true,
    map_x: 0.5,
    map_y: 0.5,
    ...overrides,
  }
}

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 1000001,
    display_name: 'Johnson',
    sort_name: 'Johnson',
    adults: [{ adult_number: 1, display_name: 'Samuel Johnson', relationship: 'Father' }],
    children: [{ person_cm_id: 1000101, display_name: 'Emma Johnson', age: 9.03 }],
    party_size: 2,
    unit_code: '',
    unit_name: '',
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    ...overrides,
  }
}

const UNITS: LodgingUnitRow[] = [
  // Deliberately out of board order: Lakeside ranks after Hillside, and
  // "Cabin 10" must follow "Cabin 4" (numeric, as the board sorts).
  unit({
    unit_id: 'u-lr3',
    code: 'lodge-3',
    name: 'Lodge Room 3',
    area_code: 'LL',
    area_name: 'Lakeside Lodge',
    area_sort_order: 2,
    sleeps: 3,
  }),
  unit({ unit_id: 'u-c10', code: 'cabin-10', name: 'Cabin 10', sleeps: 5 }),
  unit({ unit_id: 'u-c4', code: 'cabin-4', name: 'Cabin 4', sleeps: 6 }),
  unit({ unit_id: 'u-c3', code: 'cabin-3', name: 'Cabin 3', sleeps: 6 }),
]

/** A family card with an Adult Reg adult joined onto it. */
const CHEN = party({
  household_cm_id: 1000002,
  display_name: 'Chen',
  sort_name: 'Chen',
  adults: [
    { adult_number: 1, display_name: 'Olivia Chen', relationship: 'Mother' },
    { adult_number: 2, display_name: 'Liam Chen', adult_reg: true },
  ],
  children: [
    { person_cm_id: 1000103, display_name: 'Riley Chen', age: 11.02 },
    { person_cm_id: 1000102, display_name: 'Emma Chen', age: 8.06 },
  ],
  party_size: 4,
  unit_code: 'cabin-4',
  unit_name: 'Cabin 4',
})

/** An ordinary family, no Adult Reg anywhere on it. */
const JOHNSON = party({ unit_code: 'cabin-3', unit_name: 'Cabin 3' })

/** An Adult Reg OWN card, person grain. */
const GARCIA = party({
  grain: 'person',
  household_cm_id: 0,
  person_cm_id: 1000201,
  adult_reg: true,
  display_name: 'Liam Garcia',
  sort_name: 'Garcia',
  adults: [{ adult_number: 1, display_name: 'Liam Garcia', adult_reg: true }],
  children: [],
  party_size: 1,
  unit_code: 'cabin-10',
  unit_name: 'Cabin 10',
})

function renderSheet(parties: RosterPartyRow[], units: LodgingUnitRow[] = UNITS) {
  return render(
    <PrintableLodgingBoard
      parties={parties}
      units={units}
      weekendName="Family Camp 2"
      year={2027}
    />
  )
}

function unitBox(name: string): HTMLElement {
  const box = screen.getByText(name).closest<HTMLElement>('[data-print-unit]')
  if (box === null) throw new Error(`no printed box for ${name}`)
  return box
}

function markOf(line: HTMLElement): Element | null {
  return line.querySelector('svg.lucide-file-text')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 7, 10, 0))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('PrintableLodgingBoard', () => {
  it('heads the sheet with the weekend, the print date and the season', () => {
    renderSheet([JOHNSON])
    expect(screen.getByText('Family Camp 2 · Lodging')).toBeInTheDocument()
    expect(screen.getByText('Printed Dec 7, 2026')).toBeInTheDocument()
    expect(screen.getByText('2027 season')).toBeInTheDocument()
  })

  it('says the sheet includes Adult Reg only when an Adult Reg adult is on the roster', () => {
    const { unmount } = renderSheet([JOHNSON, CHEN])
    expect(
      screen.getByText('Printed Dec 7, 2026 · includes Adult Reg: Family Camp 2')
    ).toBeInTheDocument()
    unmount()

    renderSheet([JOHNSON])
    expect(screen.queryByText(/includes Adult Reg/)).not.toBeInTheDocument()
  })

  it('puts the mark after every Adult Reg name and after no other name', () => {
    renderSheet([JOHNSON, CHEN, GARCIA])

    expect(markOf(screen.getByText('Liam Chen'))).not.toBeNull()
    expect(markOf(screen.getByText('Liam Garcia'))).not.toBeNull()

    for (const name of ['Olivia Chen', 'Samuel Johnson']) {
      expect(markOf(screen.getByText(name))).toBeNull()
    }
    for (const child of ['Emma Chen (8)', 'Riley Chen (11)', 'Emma Johnson (9)']) {
      expect(markOf(screen.getByText(child))).toBeNull()
    }
  })

  it('lists attending adults, then children as Name (whole-year age), youngest first', () => {
    renderSheet([CHEN])
    const lines = [...unitBox('Cabin 4').querySelectorAll('[data-print-person]')].map(
      (el) => el.textContent
    )
    expect(lines).toEqual(['Olivia Chen', 'Liam Chen', 'Emma Chen (8)', 'Riley Chen (11)'])
  })

  it('prints the footnote only when an Adult Reg name is printed', () => {
    const footnote =
      'Adult Reg: Family Camp 2: registered on the Adult Reg form, counted separately in metrics, and housed here.'

    const { unmount } = renderSheet([JOHNSON, GARCIA])
    expect(screen.getByText(footnote)).toBeInTheDocument()
    unmount()

    renderSheet([JOHNSON])
    expect(screen.queryByText(footnote)).not.toBeInTheDocument()
  })

  it('leaves the footnote off when the only Adult Reg adult is unplaced', () => {
    renderSheet([JOHNSON, { ...GARCIA, unit_code: '', unit_name: '' }])
    expect(screen.queryByText(/registered on the Adult Reg form/)).not.toBeInTheDocument()
  })

  it('says nothing of Adult Reg in the header when the only Adult Reg card is unplaced', () => {
    // The header reads what PRINTS, as the footnote does: an unplaced card is
    // not on the paper.
    renderSheet([JOHNSON, { ...GARCIA, unit_code: '', unit_name: '' }])
    expect(screen.getByText('Printed Dec 7, 2026')).toBeInTheDocument()
    expect(screen.queryByText(/includes Adult Reg/)).not.toBeInTheDocument()
  })

  it('writes Empty in a unit nobody is in', () => {
    renderSheet([JOHNSON])
    const box = unitBox('Lodge Room 3')
    expect(within(box).getByText('Empty')).toBeInTheDocument()
    expect(within(box).getByText('0/3')).toBeInTheDocument()
    expect(within(unitBox('Cabin 3')).queryByText('Empty')).not.toBeInTheDocument()
  })

  it("counts occupants with the board's partySize, not by counting names", () => {
    // Reported 4 (an Adult Reg adult takes a bed) — printed as reported.
    // Unreported (0) — the board falls back to the named headcount, 2.
    renderSheet([CHEN, { ...JOHNSON, party_size: 0 }])
    expect(within(unitBox('Cabin 4')).getByText('4/6')).toBeInTheDocument()
    expect(within(unitBox('Cabin 3')).getByText('2/6')).toBeInTheDocument()
  })

  it('stamps the print date at print time and prints light from the dark theme', () => {
    document.documentElement.classList.add('dark')
    renderSheet([JOHNSON, CHEN])

    vi.setSystemTime(new Date(2026, 11, 9, 8, 0))
    window.dispatchEvent(new Event('beforeprint'))
    expect(
      screen.getByText('Printed Dec 9, 2026 · includes Adult Reg: Family Camp 2')
    ).toBeInTheDocument()
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    window.dispatchEvent(new Event('afterprint'))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    document.documentElement.classList.remove('dark')
  })

  describe('write-ins (what the screen card counts and draws)', () => {
    function cover(overrides: Partial<WriteInCoverRow> = {}): WriteInCoverRow {
      return {
        unit_id: 'u-lr3',
        unit_code: 'lodge-3',
        unit_name: 'Lodge Room 3',
        occupant_name: 'Riley Sam',
        note: '',
        party_size: 2,
        relation: 'own',
        unit_sleeps: 3,
        ...overrides,
      }
    }
    function withWriteIns(code: string, covers: WriteInCoverRow[]): LodgingUnitRow[] {
      return UNITS.map((u) => (u.code === code ? { ...u, write_ins: covers } : u))
    }

    it('prints a room held only by a sized write-in with its name and count, not Empty', () => {
      renderSheet([JOHNSON], withWriteIns('lodge-3', [cover()]))
      const box = unitBox('Lodge Room 3')
      expect(within(box).queryByText('Empty')).not.toBeInTheDocument()
      expect(within(box).getByText('Riley Sam')).toBeInTheDocument()
      expect(within(box).getByText('2/3')).toBeInTheDocument()
    })

    it('prints an unsized write-in the way the card does: the name, and an em dash for the count', () => {
      renderSheet([JOHNSON], withWriteIns('lodge-3', [cover({ party_size: null })]))
      const box = unitBox('Lodge Room 3')
      expect(within(box).getByText('Riley Sam')).toBeInTheDocument()
      expect(within(box).getByText('—/3')).toBeInTheDocument()
    })

    it('lists write-ins after the party names and adds their count to the occupancy', () => {
      renderSheet(
        [CHEN],
        withWriteIns('cabin-4', [
          cover({ unit_id: 'u-c4', unit_code: 'cabin-4', unit_name: 'Cabin 4', party_size: 1 }),
        ])
      )
      const box = unitBox('Cabin 4')
      const lines = [...box.querySelectorAll('[data-print-person]')].map((el) => el.textContent)
      expect(lines).toEqual([
        'Olivia Chen',
        'Liam Chen',
        'Emma Chen (8)',
        'Riley Chen (11)',
        'Riley Sam',
      ])
      expect(within(box).getByText('5/6')).toBeInTheDocument()
    })

    it('names an unnamed write-in the way the board does', () => {
      renderSheet([JOHNSON], withWriteIns('lodge-3', [cover({ occupant_name: '' })]))
      expect(within(unitBox('Lodge Room 3')).getByText('Occupant not named')).toBeInTheDocument()
    })
  })

  describe("an adult weekend (the board card's own figures)", () => {
    const guest = (id: number, name: string, code: string) =>
      party({
        grain: 'person',
        household_cm_id: 0,
        person_cm_id: id,
        display_name: name,
        adults: [],
        children: [],
        party_size: 1,
        unit_code: code,
        unit_name: code,
      })
    const NAMES = [
      'Pilar Birdsong',
      'Quiana Voss',
      'Shiloh Achterberg',
      'Bianca Quesada',
      'Katya Popescu',
      'Priya Greenhalgh',
      'Marlowe Vukovic',
      'Thandiwe Dziedzic',
      'Lucinda Santangelo',
    ]
    const SHARED = unit({
      unit_id: 'u-s',
      code: 'shared',
      name: 'Cabin 20',
      sleeps: 15,
      shareability: 'shareable',
    })
    const HOUSE = unit({
      unit_id: 'u-h',
      code: 'house',
      name: 'Hill House',
      sleeps: 4,
      shareability: 'single_party',
    })
    const sheet = (parties: RosterPartyRow[], units: LodgingUnitRow[], sessionType: string) =>
      render(
        <PrintableLodgingBoard
          parties={parties}
          units={units}
          weekendName="Women's Weekend"
          year={2026}
          sessionType={sessionType}
        />
      )

    it('counts a shared cabin against its 8 guests, not its beds', () => {
      sheet(
        NAMES.map((name, i) => guest(7001 + i, name, 'shared')),
        [SHARED],
        'adult'
      )
      expect(within(unitBox('Cabin 20')).getByText('9/8')).toBeInTheDocument()
    })

    it('counts a write-in in the shared cabin as a guest', () => {
      const cover: WriteInCoverRow = {
        unit_id: 'u-s',
        unit_code: 'shared',
        unit_name: 'Cabin 20',
        occupant_name: 'Bianca Quesada',
        note: '',
        party_size: null,
        relation: 'own',
        unit_sleeps: 15,
      }
      sheet([guest(7001, 'Pilar Birdsong', 'shared')], [{ ...SHARED, write_ins: [cover] }], 'adult')
      expect(within(unitBox('Cabin 20')).getByText('2/8')).toBeInTheDocument()
    })

    it('states guests and beds side by side where the board makes no claim', () => {
      sheet(
        NAMES.slice(0, 5).map((name, i) => guest(7001 + i, name, 'house')),
        [HOUSE],
        'adult'
      )
      expect(within(unitBox('Hill House')).getByText('5 guests · 4 beds')).toBeInTheDocument()
    })

    it('still counts the same shared cabin against its beds on a family weekend', () => {
      sheet([party({ unit_code: 'shared', unit_name: 'Cabin 20' })], [SHARED], 'family')
      expect(within(unitBox('Cabin 20')).getByText('2/15')).toBeInTheDocument()
    })
  })

  it('keys two cards whose household id is 0 apart (partyKey)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderSheet([
      { ...JOHNSON, household_cm_id: 0, display_name: 'The Johnson Family' },
      { ...JOHNSON, household_cm_id: 0, display_name: 'The Garcia Family' },
    ])
    const duplicateKey = error.mock.calls.some((args) =>
      args.some((a) => typeof a === 'string' && a.includes('same key'))
    )
    error.mockRestore()
    expect(duplicateKey).toBe(false)
  })

  it("prints the board's areas and units in the board's order", () => {
    const parties = [JOHNSON, CHEN, GARCIA]
    const { container } = renderSheet(parties)

    const board = buildBoard(parties, UNITS)
    const printedAreas = [...container.querySelectorAll('[data-print-area]')].map((area) => ({
      name: area.querySelector('[data-print-area-name]')?.textContent,
      units: [...area.querySelectorAll('[data-print-unit]')].map((box) =>
        box.getAttribute('data-print-unit')
      ),
    }))
    expect(printedAreas).toEqual(
      board.areas.map((area) => ({
        name: area.name,
        units: area.slots.map((slot) => slot.unit.code),
      }))
    )
    // And that order is the one the fixture was built to scramble.
    expect(printedAreas.map((a) => a.name)).toEqual(['Hillside Cabins', 'Lakeside Lodge'])
    expect(printedAreas[0]?.units).toEqual(['cabin-3', 'cabin-4', 'cabin-10'])
  })
})
