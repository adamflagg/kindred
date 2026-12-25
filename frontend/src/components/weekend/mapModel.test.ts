/**
 * The projection from board to map. Fictional data throughout.
 */
import { describe, expect, it } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { AREA_HUES } from './boardLayout'
import { buildMapModel, countMapUnits, hasCoordinates, pinSite } from './mapModel'

function unit(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: 'u1',
    code: 'cedar-1',
    name: 'Cedar 1',
    area_code: 'CG',
    area_name: 'Cedar Grove',
    sleeps: 4,
    bathroom: 'shared',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    is_confirmed: false,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    family_available_override: null,
    reason: '',
    is_family_available: true,
    map_x: 0.4,
    map_y: 0.5,
    ...overrides,
  }
}

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 9001,
    person_cm_id: 0,
    display_name: 'Johnson',
    adults: [],
    children: [],
    party_size: 3,
    unit_code: '',
    unit_name: '',
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    share: {
      preference: 'unknown',
      preference_raw: '',
      proximity: [],
      request_text: '',
    },
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
    ...overrides,
  }
}

/** Every party in the payload, wherever the model put it. */
function allPartyNames(model: ReturnType<typeof buildMapModel>): Array<string | undefined> {
  return [
    ...model.units.flatMap((u) => u.parties.map((p) => p.display_name)),
    ...model.unplaced.map((p) => p.display_name),
    ...model.offMap.map((e) => e.party.display_name),
  ].sort()
}

describe('hasCoordinates', () => {
  it('accepts a positioned unit', () => {
    expect(hasCoordinates(unit({ map_x: 0.1, map_y: 0.2 }))).toBe(true)
  })

  it('rejects null, which is an unset coordinate', () => {
    expect(hasCoordinates(unit({ map_x: null, map_y: 0.2 }))).toBe(false)
  })

  it('rejects (0,0), because PocketBase stores an unset number as 0', () => {
    // Unlike `sleeps`, the API does NOT map a stored 0 to null here, so an
    // unpositioned unit arrives as 0.0 and would render in the exact top-left
    // corner looking like a real placement.
    expect(hasCoordinates(unit({ map_x: 0, map_y: 0 }))).toBe(false)
  })

  it('accepts a genuine zero on one axis only', () => {
    expect(hasCoordinates(unit({ map_x: 0, map_y: 0.5 }))).toBe(true)
  })
})

describe('buildMapModel', () => {
  /**
   * Permanent staff housing: held for staff AND not released this weekend.
   *
   * Setting only `inventory_class` is not enough — `unit()` defaults
   * `is_family_available: true`, which satisfies `isPlanningInventory`'s OR
   * clause and leaves the unit drawn. Every earlier staff fixture in the map
   * suite made exactly that mistake, which is why none of them could see the
   * board exclusion reaching the map.
   */
  function staffUnit(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
    return unit({ inventory_class: 'staff_default', is_family_available: false, ...overrides })
  }

  it('carries no consent flag for a room only Adult Reg cards share (OD-52)', () => {
    // The board's neutral "not asked" line is a fact, not a warning. The map
    // spends amber on every flag it receives, so it gets none for this one.
    const adultReg = (id: number) =>
      party({
        household_cm_id: id,
        adult_reg: true,
        unit_code: 'cedar-1',
        unit_name: 'Cedar 1',
        share: {
          preference: 'unknown',
          preference_raw: '',
          proximity: [],
          request_text: '',
          eligibility: 'not_asked',
        },
      })
    const model = buildMapModel([adultReg(401), adultReg(402)], [unit()])
    expect(model.units[0]?.parties).toHaveLength(2)
    expect(model.units[0]?.consent).toBeNull()
  })

  it('drops staff housing, because the map is a projection of the board', () => {
    // The map inherits the board's exclusion rather than overriding it.
    //
    // The design doc (§5.3) originally said the opposite — keep them, marked —
    // on the reasoning that a map missing part of the property is worse for
    // orientation. Staff overruled that on 2026-08-04: they know where the
    // staff cabins are, and they asked for FEWER map toggles, not more marks.
    // Recorded here rather than only in the spec, because "the map is a pure
    // projection of the board" is the property that makes the two surfaces
    // agree, and a future reader is more likely to reach for an override than
    // to find the ruling.
    const model = buildMapModel(
      [],
      [unit(), staffUnit({ unit_id: 'u2', code: 'aspen-lodge', map_x: 0.7, map_y: 0.2 })]
    )
    expect(model.units.map((u) => u.unit.code)).toEqual(['cedar-1'])
  })

  it('still draws staff housing that holds a party, so nobody vanishes', () => {
    // The escape hatch reaches the map too. This is the one case where a staff
    // cabin appears on the map, and it must: hiding it would put a family
    // nowhere on the surface that answers "where is this family sleeping".
    const model = buildMapModel(
      [party({ unit_code: 'aspen-lodge', unit_name: 'Aspen Lodge' })],
      [unit(), staffUnit({ unit_id: 'u2', code: 'aspen-lodge', map_x: 0.7, map_y: 0.2 })]
    )
    expect(model.units.map((u) => u.unit.code)).toEqual(['cedar-1', 'aspen-lodge'])
    expect(model.offMap).toHaveLength(0)
    expect(model.unplaced).toHaveLength(0)
  })

  it('counts what the map draws, staff housing excluded', () => {
    const units = [
      unit(),
      staffUnit({ unit_id: 'u2', code: 'aspen-lodge', map_x: 0.7, map_y: 0.2 }),
    ]
    expect(countMapUnits([], units)).toBe(buildMapModel([], units).units.length)
    expect(countMapUnits([], units)).toBe(1)
  })

  it('still never draws a container, staff-held or not', () => {
    // The container rule is not weakened by the staff rule: a building row
    // carries the beds its halves already report.
    const model = buildMapModel(
      [],
      [unit(), staffUnit({ unit_id: 'u2', code: 'staff-block', is_container: true })]
    )
    expect(model.units.map((u) => u.unit.code)).toEqual(['cedar-1'])
  })

  it('never draws a container', () => {
    const model = buildMapModel(
      [],
      [unit(), unit({ unit_id: 'u2', code: 'lodge', is_container: true })]
    )
    expect(model.units.map((u) => u.unit.code)).toEqual(['cedar-1'])
  })

  it('holds an unpositioned unit out of the map and reports it', () => {
    const model = buildMapModel(
      [],
      [unit(), unit({ unit_id: 'u2', code: 'cedar-2', map_x: 0, map_y: 0 })]
    )
    expect(model.units.map((u) => u.unit.code)).toEqual(['cedar-1'])
    expect(model.unpositionedUnits.map((u) => u.code)).toEqual(['cedar-2'])
  })

  it('sends a party in an unpositioned unit off-map, not to the unplaced queue', () => {
    const stranded = party({ display_name: 'Garcia', unit_code: 'cedar-2', unit_name: 'Cedar 2' })
    const model = buildMapModel(
      [stranded],
      [unit({ unit_id: 'u2', code: 'cedar-2', map_x: 0, map_y: 0 })]
    )
    expect(model.unplaced).toEqual([])
    expect(model.offMap).toEqual([{ party: stranded, reason: 'no-coordinates' }])
  })

  it('sends a merged party off-map with the reason that says why', () => {
    const merged = party({
      display_name: 'Nguyen',
      unit_code: '',
      unit_name: 'Cedar 1 + Cedar 2',
      is_merged_slot: true,
    })
    const model = buildMapModel([merged], [unit()])
    expect(model.offMap).toEqual([{ party: merged, reason: 'merged-slot' }])
  })

  it('distinguishes a not-on-board placement from a merged one', () => {
    // Without this, collapsing offMapReason's ternary to a constant
    // 'merged-slot' passes every other test in this file: the totality test
    // exercises this path but only checks names, never `.reason`.
    const stranded = party({ display_name: 'Petrov', unit_code: 'cedar-9', unit_name: 'Cedar 9' })
    const model = buildMapModel([stranded], [unit()])
    expect(model.offMap).toEqual([{ party: stranded, reason: 'not-on-board' }])
  })

  describe('a family in a merged space', () => {
    const merged = party({
      display_name: 'Nguyen',
      unit_name: 'Cedar 1 + Cedar 2',
      unit_codes: ['cedar-1', 'cedar-2'],
      is_merged_slot: true,
    })

    it('is listed off the map once when none of its rooms has a position', () => {
      const model = buildMapModel(
        [merged],
        [
          unit({ map_x: 0, map_y: 0 }),
          unit({ unit_id: 'u2', code: 'cedar-2', name: 'Cedar 2', map_x: 0, map_y: 0 }),
        ]
      )
      expect(model.units).toEqual([])
      expect(model.offMap).toEqual([{ party: merged, reason: 'no-coordinates' }])
    })

    it.each([
      ['first', { map_x: 0, map_y: 0 }, {}],
      ['last', {}, { map_x: 0, map_y: 0 }],
    ])('is pinned and not listed when only its %s room has no position', (_, one, two) => {
      const model = buildMapModel(
        [merged],
        [unit(one), unit({ unit_id: 'u2', code: 'cedar-2', name: 'Cedar 2', ...two })]
      )
      expect(model.units.flatMap((entry) => entry.parties)).toEqual([merged])
      expect(model.offMap).toEqual([])
      expect(model.unpositionedUnits).toHaveLength(1)
    })
  })

  it('keeps a genuinely unplaced party in the unplaced queue', () => {
    const model = buildMapModel([party({ display_name: 'Silva' })], [unit()])
    expect(model.unplaced.map((p) => p.display_name)).toEqual(['Silva'])
    expect(model.offMap).toEqual([])
  })

  it('puts every party in exactly one bucket', () => {
    const parties = [
      party({ display_name: 'Placed', unit_code: 'cedar-1', unit_name: 'Cedar 1' }),
      party({ display_name: 'Unplaced' }),
      party({ display_name: 'Merged', unit_code: '', unit_name: 'A + B', is_merged_slot: true }),
      party({ display_name: 'Stranded', unit_code: 'cedar-9', unit_name: 'Cedar 9' }),
    ]
    const model = buildMapModel(parties, [unit()])
    expect(allPartyNames(model)).toEqual(['Merged', 'Placed', 'Stranded', 'Unplaced'])
  })

  it('takes its area hue from the board, in the board order', () => {
    // buildBoard sorts area buckets by NAME and indexes the hue off that.
    // Map and board must agree about which area is which colour.
    const model = buildMapModel(
      [],
      [unit({ unit_id: 'u2', code: 'birch-1', area_code: 'BW', area_name: 'Birch Wood' }), unit()]
    )
    const hueFor = (code: string) => model.units.find((u) => u.unit.code === code)?.hue
    expect(hueFor('birch-1')).toBe(AREA_HUES[0])
    expect(hueFor('cedar-1')).toBe(AREA_HUES[1])
  })

  it('carries the normalized coordinates through untouched', () => {
    const model = buildMapModel([], [unit({ map_x: 0.25, map_y: 0.75 })])
    expect(model.units[0]).toMatchObject({ x: 0.25, y: 0.75 })
  })
})

/**
 * kindred#2183 — the popover's container summary needs a room count and a
 * whole-house capacity, and it CANNOT derive either: it is handed `MapUnit[]`,
 * never the registry, so a walk to the leaves beneath a combined house is
 * impossible there. Both are computed here and threaded down.
 */
describe('buildMapModel — what a drawn unit stands for (kindred#2183)', () => {
  /**
   * A three-level house, drawn as ONE card: root combined, an intermediate
   * container half, two rooms beneath THAT. Three levels on purpose — a
   * direct-children walk finds nothing here and reports the house as 0 rooms
   * with no capacity, which looks plausible rather than broken.
   */
  const HOUSE: LodgingUnitRow[] = [
    unit({
      unit_id: 'h0',
      code: 'cedar-house',
      name: 'Cedar House',
      is_container: true,
      is_combined: true,
      // A container's own `sleeps` is a DELTA over its rooms (kindred#2041) —
      // the landing futon, not the whole house.
      sleeps: 1,
      map_x: 0.3,
      map_y: 0.3,
    }),
    unit({
      unit_id: 'h1',
      code: 'cedar-house-up',
      name: 'Cedar House Upstairs',
      is_container: true,
      parent_code: 'cedar-house',
      sleeps: 0,
      map_x: 0.3,
      map_y: 0.3,
    }),
    unit({
      unit_id: 'h2',
      code: 'cedar-house-a',
      name: 'Cedar House A',
      parent_code: 'cedar-house-up',
      sleeps: 2,
      map_x: 0.3,
      map_y: 0.3,
    }),
    unit({
      unit_id: 'h3',
      code: 'cedar-house-b',
      name: 'Cedar House B',
      parent_code: 'cedar-house-up',
      sleeps: 3,
      map_x: 0.3,
      map_y: 0.3,
    }),
  ]

  it('says an ordinary room stands for exactly one room', () => {
    const model = buildMapModel([], [unit()])
    expect(model.units[0]?.roomCount).toBe(1)
  })

  it('reports an ordinary room’s own capacity', () => {
    const model = buildMapModel([], [unit({ sleeps: 4 })])
    expect(model.units[0]?.capacity).toBe(4)
  })

  it('leaves an unmeasured room’s capacity unknown rather than calling it 0', () => {
    const model = buildMapModel([], [unit({ sleeps: null })])
    expect(model.units[0]?.capacity).toBeNull()
  })

  it('counts the LEAF rooms under a combined house, at any depth', () => {
    const model = buildMapModel([], HOUSE)
    expect(model.units.map((u) => u.unit.code)).toEqual(['cedar-house'])
    expect(model.units[0]?.roomCount).toBe(2)
  })

  it('adds the house delta to every room beneath it', () => {
    const model = buildMapModel([], HOUSE)
    expect(model.units[0]?.capacity).toBe(6)
  })

  it('refuses a whole-house total when one room beneath is unmeasured', () => {
    const withUnmeasured = HOUSE.map((row) =>
      row.code === 'cedar-house-b' ? { ...row, sleeps: null } : row
    )
    const model = buildMapModel([], withUnmeasured)
    expect(model.units[0]?.capacity).toBeNull()
  })

  it('skips a retired room in both directions — no beds, and no veto', () => {
    // A deactivated room adds nothing and must not park its house in the
    // unmeasured state forever. Same rule as `effectiveSleeps`.
    const retired = HOUSE.map((row) =>
      row.code === 'cedar-house-b' ? { ...row, sleeps: null, is_active: false } : row
    )
    const model = buildMapModel([], retired)
    expect(model.units[0]?.capacity).toBe(3)
  })

  it('leaves a retired room out of the ROOM COUNT too, not only out of the beds', () => {
    // The two numbers are printed on adjacent lines of one summary — "Rooms 2
    // · 1 taken, 1 open" over "Sleeps 3" — so counting a room the capacity
    // deliberately skipped makes the pair disagree, and offers a retired room
    // as one of the building's "open" ones. Whichever way the active filter
    // goes it has to go the same way in both.
    const retired = HOUSE.map((row) =>
      row.code === 'cedar-house-b' ? { ...row, is_active: false } : row
    )
    const model = buildMapModel([], retired)
    expect(model.units[0]?.roomCount).toBe(1)
    expect(model.units[0]?.capacity).toBe(3)
  })
})

/**
 * kindred#2010's straddle marker, threaded to the map for the same reason
 * `roomCount` and `capacity` are: `MapUnitPopover` is handed `MapUnit[]` and
 * never the registry, so it cannot ask `slotOccupancy` the question itself.
 *
 * Without it the peek asserts over-capacity where BOTH board surfaces withhold
 * it — `LodgingUnitCard`'s `overCapacity` and the Assign modal's header each
 * gate on `spanWidth === 0`, and this popover had no gate at all.
 */
describe('buildMapModel — how wide a straddling party is (kindred#2010)', () => {
  /** A house drawn SPLIT: the container is not combined, so its rooms are the marks. */
  const HOUSE = unit({
    unit_id: 'h0',
    code: 'aspen-house',
    name: 'Aspen House',
    is_container: true,
    sleeps: 7,
  })
  const R1 = unit({
    unit_id: 'h1',
    code: 'aspen-1',
    name: 'Aspen 1',
    parent_code: 'aspen-house',
    sleeps: 3,
  })
  const R2 = unit({
    unit_id: 'h2',
    code: 'aspen-2',
    name: 'Aspen 2',
    parent_code: 'aspen-house',
    sleeps: 3,
  })

  it('reports nothing spanning for a party wholly inside the room it is drawn on', () => {
    // `unit_name` is what `indexPayload` reads to decide a party is PLACED at
    // all — a party with only a `unit_code` lands in the unplaced queue and
    // would pass this assertion by never reaching a slot.
    const model = buildMapModel([party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })], [unit()])
    expect(model.units[0]?.parties).toHaveLength(1)
    expect(model.units[0]?.spanWidth).toBe(0)
  })

  it('reports how many rooms a straddling party holds, on every mark it is drawn on', () => {
    // The household holds both halves and is drawn on each, so the same six
    // people are counted twice over three beds apiece.
    const model = buildMapModel(
      [
        party({
          party_size: 6,
          unit_code: '',
          unit_codes: ['aspen-1', 'aspen-2'],
          unit_name: 'Aspen 1',
        }),
      ],
      [HOUSE, R1, R2]
    )
    expect(model.units.map((u) => u.unit.code)).toEqual(['aspen-1', 'aspen-2'])
    expect(model.units.map((u) => u.parties.length)).toEqual([1, 1])
    expect(model.units.map((u) => u.spanWidth)).toEqual([2, 2])
  })

  it('reports nothing spanning on an empty room', () => {
    const model = buildMapModel([], [HOUSE, R1, R2])
    expect(model.units.map((u) => u.spanWidth)).toEqual([0, 0])
  })
})

describe('countMapUnits', () => {
  it('counts what the map draws, which is not the inventory count', () => {
    const units = [
      unit(),
      unit({ unit_id: 'u2', code: 'lodge', is_container: true }),
      unit({ unit_id: 'u3', code: 'cedar-3', map_x: 0, map_y: 0 }),
    ]
    expect(countMapUnits([], units)).toBe(1)
  })
})

/**
 * kindred#2440 — ONE PIN PER BUILDING.
 *
 * Owner ruling 2026-08-21: the session map is a view of BUILDINGS, and rooms
 * inherit their parent's coordinate rather than carrying their own point. The
 * per-room coordinates are extraction noise — kindred#2013 digitised them from
 * the base map's LABEL anchors, so each room inherited wherever its printed
 * name happened to sit, a few pixels from its neighbour's.
 *
 * Resolution is READ-TIME and the stored values are untouched (question 2,
 * defaulted): all 118 production units carry a coordinate, so a migration
 * would destroy 103 real staff-owned values to rescue nothing.
 *
 * The grain is the ROOT, walked all the way up — `mapBuildingKey` in
 * `unitLevel.ts`. Question 4 originally defaulted to the immediate parent, to
 * avoid giving the product two "buildings"; the owner reversed that on
 * 2026-08-30 once the immediate-parent grain drew one physical building as
 * three marks. There are now two grains on purpose, because they answer
 * different questions — `buildingKey` answers lettability, this one geography.
 * Both are defined side by side in `unitLevel.ts` with each doc naming the
 * other.
 */
describe('buildMapModel — one pin per building (kindred#2440)', () => {
  /** A plain building: a grouping container with two rooms under it. */
  const TERRACE: LodgingUnitRow[] = [
    unit({
      unit_id: 't0',
      code: 'oak-terrace',
      name: 'Oak Terrace',
      is_container: true,
      map_x: 0.3,
      map_y: 0.3,
    }),
    unit({
      unit_id: 't1',
      code: 'oak-a',
      name: 'Oak A',
      parent_code: 'oak-terrace',
      map_x: 0.31,
      map_y: 0.305,
    }),
    unit({
      unit_id: 't2',
      code: 'oak-b',
      name: 'Oak B',
      parent_code: 'oak-terrace',
      map_x: 0.32,
      map_y: 0.312,
    }),
  ]

  const byCode = (model: ReturnType<typeof buildMapModel>) =>
    new Map(model.units.map((u) => [u.unit.code, u]))

  it('draws a room at its building`s pin, not its own', () => {
    const drawn = byCode(buildMapModel([], TERRACE))
    expect(drawn.get('oak-a')?.x).toBeCloseTo(0.3, 6)
    expect(drawn.get('oak-a')?.y).toBeCloseTo(0.3, 6)
  })

  it('lands every room of one building on ONE point, which is the whole ruling', () => {
    const drawn = byCode(buildMapModel([], TERRACE))
    const a = drawn.get('oak-a')
    const b = drawn.get('oak-b')
    expect([a?.x, a?.y]).toEqual([b?.x, b?.y])
  })

  it('names the building on the mark, so clustering can refuse to merge two', () => {
    const drawn = byCode(buildMapModel([], TERRACE))
    expect(drawn.get('oak-a')?.buildingCode).toBe('oak-terrace')
    expect(drawn.get('oak-b')?.buildingCode).toBe('oak-terrace')
  })

  it('leaves a freestanding cabin on its own pin, as its own building', () => {
    const model = buildMapModel([], [unit({ code: 'cedar-1', map_x: 0.7, map_y: 0.8 })])
    expect(model.units[0]?.x).toBeCloseTo(0.7, 6)
    expect(model.units[0]?.buildingCode).toBe('cedar-1')
  })

  /**
   * 79 pin sites, not 86. Question 4 was RE-RULED by the owner on 2026-08-30:
   * the map's grain is the ROOT, always — so a drawn container rolls up like
   * any room, and a combined half draws on its house.
   */
  it('pins a drawn container at its ROOT`s point, not its own', () => {
    const model = buildMapModel(
      [],
      [
        unit({ unit_id: 'b0', code: 'blk', is_container: true, map_x: 0.1, map_y: 0.1 }),
        unit({
          unit_id: 'b1',
          code: 'blk-up',
          is_container: true,
          is_combined: true,
          parent_code: 'blk',
          map_x: 0.5,
          map_y: 0.5,
        }),
        unit({ unit_id: 'b2', code: 'blk-a', parent_code: 'blk-up', map_x: 0.52, map_y: 0.51 }),
      ]
    )
    expect(model.units.map((u) => u.unit.code)).toEqual(['blk-up'])
    expect(model.units[0]?.x).toBeCloseTo(0.1, 6)
    expect(model.units[0]?.buildingCode).toBe('blk')
  })

  /**
   * THE REGISTRY'S LARGEST TREE, which is what re-ruled question 4. Ten rooms
   * under three sibling containers beneath one root: one physical building
   * that the immediate-parent grain drew as THREE marks, and — once Q3 forbade
   * cross-building merges — three that could never blob back together. Named
   * in kindred#2440, not here — and so are its COORDINATES, which identify a
   * building as surely as its name does and which the guard cannot see. The
   * numbers below are invented; only their distinctness is load-bearing.
   */
  it('draws one mark for a house whose rooms sit under sibling halves', () => {
    const bigTree = [
      unit({ unit_id: 'birch', code: 'birch', is_container: true, map_x: 0.42, map_y: 0.31 }),
      unit({
        unit_id: 'birch-up',
        code: 'birch-up',
        is_container: true,
        parent_code: 'birch',
        map_x: 0.44,
        map_y: 0.33,
      }),
      unit({
        unit_id: 'birch-down',
        code: 'birch-down',
        is_container: true,
        parent_code: 'birch',
        map_x: 0.45,
        map_y: 0.36,
      }),
      unit({
        unit_id: 'r1',
        code: 'birch-up-1',
        parent_code: 'birch-up',
        map_x: 0.46,
        map_y: 0.3,
      }),
      unit({
        unit_id: 'r2',
        code: 'birch-up-2',
        parent_code: 'birch-up',
        map_x: 0.47,
        map_y: 0.32,
      }),
      unit({
        unit_id: 'r3',
        code: 'birch-down-a',
        parent_code: 'birch-down',
        map_x: 0.48,
        map_y: 0.35,
      }),
    ]
    const model = buildMapModel([], bigTree)
    expect(model.units.map((u) => u.buildingCode)).toEqual(['birch', 'birch', 'birch'])
    for (const mark of model.units) {
      expect(mark.x).toBeCloseTo(0.42, 6)
      expect(mark.y).toBeCloseTo(0.31, 6)
    }
  })

  it('gives a room its building`s pin even when the room has none of its own', () => {
    const model = buildMapModel(
      [],
      [
        unit({ unit_id: 'p0', code: 'pine', is_container: true, map_x: 0.4, map_y: 0.45 }),
        unit({ unit_id: 'p1', code: 'pine-a', parent_code: 'pine', map_x: 0, map_y: 0 }),
      ]
    )
    expect(model.unpositionedUnits).toEqual([])
    expect(model.units[0]?.x).toBeCloseTo(0.4, 6)
  })

  /**
   * Read-time resolution must never LOSE a pin that exists today. An
   * unpositioned building with positioned rooms is not reachable on the 2026
   * registry — all 118 units carry a coordinate — but falling back to the
   * room's own point is what keeps that true of every registry.
   */
  it('falls back to a positioned HALF before the room`s own point', () => {
    // The root has no coordinate — reachable through ordinary admin workflow,
    // because a building created in the panel starts unpositioned. Dropping
    // straight to the room would discard the half's real coordinate while the
    // docstring promises never to lose a pin that exists.
    const model = buildMapModel(
      [],
      [
        unit({ unit_id: 'w0', code: 'wing', is_container: true, map_x: 0, map_y: 0 }),
        unit({
          unit_id: 'w1',
          code: 'wing-up',
          is_container: true,
          parent_code: 'wing',
          map_x: 0.55,
          map_y: 0.6,
        }),
        unit({ unit_id: 'w2', code: 'wing-a', parent_code: 'wing-up', map_x: 0.9, map_y: 0.9 }),
      ]
    )
    expect(model.units[0]?.x).toBeCloseTo(0.55, 6)
    expect(model.units[0]?.y).toBeCloseTo(0.6, 6)
    // The GROUP stays the root, so the halves of an unpositioned house are
    // still one cluster rather than splitting into several buildings.
    expect(model.units[0]?.buildingCode).toBe('wing')
  })

  it('falls back to the room`s own pin when nothing above it has one', () => {
    const model = buildMapModel(
      [],
      [
        unit({ unit_id: 'f0', code: 'fir', is_container: true, map_x: 0, map_y: 0 }),
        unit({ unit_id: 'f1', code: 'fir-a', parent_code: 'fir', map_x: 0.6, map_y: 0.65 }),
      ]
    )
    expect(model.units[0]?.x).toBeCloseTo(0.6, 6)
    expect(model.unpositionedUnits).toEqual([])
  })

  it('reports a room unpositioned only when neither it nor its building has a pin', () => {
    const model = buildMapModel(
      [],
      [
        unit({ unit_id: 'g0', code: 'gum', is_container: true, map_x: 0, map_y: 0 }),
        unit({ unit_id: 'g1', code: 'gum-a', parent_code: 'gum', map_x: 0, map_y: 0 }),
      ]
    )
    expect(model.unpositionedUnits.map((u) => u.code)).toEqual(['gum-a'])
    expect(model.units).toEqual([])
  })

  it('ignores a parent code the payload does not carry, rather than dropping the room', () => {
    const model = buildMapModel(
      [],
      [unit({ code: 'orphan', parent_code: 'not-in-payload', map_x: 0.2, map_y: 0.25 })]
    )
    expect(model.units[0]?.x).toBeCloseTo(0.2, 6)
    expect(model.units[0]?.buildingCode).toBe('orphan')
  })
})

/**
 * The WRITE TARGET for a session-map pin drag (kindred#2396). `pinFor`
 * resolves a mark's SCREEN position off exactly this unit — this exposes the
 * same candidate rather than re-deriving it, so a drag can never write to a
 * unit whose coordinate the map is not actually reading. Mirrors admin's
 * `pinAncestor` (`components/admin/lodging/unitTree.ts`), in codes rather
 * than ids.
 */
describe('pinSite — the drag write target (kindred#2396)', () => {
  const TERRACE: LodgingUnitRow[] = [
    unit({
      unit_id: 't0',
      code: 'oak-terrace',
      name: 'Oak Terrace',
      is_container: true,
      map_x: 0.3,
      map_y: 0.3,
    }),
    unit({
      unit_id: 't1',
      code: 'oak-a',
      name: 'Oak A',
      parent_code: 'oak-terrace',
      map_x: 0.31,
      map_y: 0.305,
    }),
    unit({
      unit_id: 't2',
      code: 'oak-b',
      name: 'Oak B',
      parent_code: 'oak-terrace',
      map_x: 0.32,
      map_y: 0.312,
    }),
  ]

  it('names the ROOT as the site when the root is positioned', () => {
    const leaf = TERRACE.find((u) => u.code === 'oak-a')
    expect(leaf).toBeDefined()
    const site = pinSite(leaf as LodgingUnitRow, TERRACE)
    expect(site?.unit_id).toBe('t0')
    expect(site?.code).toBe('oak-terrace')
  })

  it('names a positioned HALF as the site when the root has no coordinate', () => {
    const wing = [
      unit({ unit_id: 'w0', code: 'wing', is_container: true, map_x: 0, map_y: 0 }),
      unit({
        unit_id: 'w1',
        code: 'wing-up',
        is_container: true,
        parent_code: 'wing',
        map_x: 0.55,
        map_y: 0.6,
      }),
      unit({ unit_id: 'w2', code: 'wing-a', parent_code: 'wing-up', map_x: 0.9, map_y: 0.9 }),
    ]
    const leaf = wing.find((u) => u.code === 'wing-a')
    expect(leaf).toBeDefined()
    const site = pinSite(leaf as LodgingUnitRow, wing)
    expect(site?.unit_id).toBe('w1')
  })

  it('names the room itself when nothing above it is positioned', () => {
    const fir = [
      unit({ unit_id: 'f0', code: 'fir', is_container: true, map_x: 0, map_y: 0 }),
      unit({ unit_id: 'f1', code: 'fir-a', parent_code: 'fir', map_x: 0.6, map_y: 0.65 }),
    ]
    const leaf = fir.find((u) => u.code === 'fir-a')
    expect(leaf).toBeDefined()
    const site = pinSite(leaf as LodgingUnitRow, fir)
    expect(site?.unit_id).toBe('f1')
  })

  it('names nothing when neither the room nor anything above it is positioned', () => {
    const gum = [
      unit({ unit_id: 'g0', code: 'gum', is_container: true, map_x: 0, map_y: 0 }),
      unit({ unit_id: 'g1', code: 'gum-a', parent_code: 'gum', map_x: 0, map_y: 0 }),
    ]
    const leaf = gum.find((u) => u.code === 'gum-a')
    expect(leaf).toBeDefined()
    expect(pinSite(leaf as LodgingUnitRow, gum)).toBeNull()
  })

  it('names itself when the dragged mark IS the positioned root', () => {
    const root = TERRACE.find((u) => u.code === 'oak-terrace')
    expect(root).toBeDefined()
    const site = pinSite(root as LodgingUnitRow, TERRACE)
    expect(site?.unit_id).toBe('t0')
  })
})
