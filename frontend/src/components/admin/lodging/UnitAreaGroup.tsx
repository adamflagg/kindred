/**
 * One area's rows, under a collapsible heading.
 *
 * A `tbody` per area rather than a table per area: staff reason about the site
 * by zone and a flat 93-row list loses that, but the sort control has to stay
 * singular (see `UnitsTableHeader`).
 *
 * Within the zone, rows render in TREE order (#2082): a parent's row is
 * immediately followed by its own subtree, indented by its computed
 * `parent_unit` depth, and the chosen column sorts only WITHIN each sibling
 * set — a building's own rooms among themselves, and the zone's root-level
 * buildings among themselves — never as one flat ranking across the whole
 * zone. That is deliberate, not a simplification: sorting the zone flat and
 * indenting whatever came out could draw a room under a building's row that
 * does not actually contain it (a FALSE PARENT) the moment the chosen column
 * scattered a subtree apart. See `flattenUnitTree` in `./unitTree` for the
 * walk that produces this order.
 */
import { ChevronDown, ChevronRight } from 'lucide-react'

import type { LodgingUnitRecord } from '../../../types/lodging'
import { LodgingUnitRow } from './LodgingUnitRow'
import { UNIT_SORT_COLUMNS, type AreaGroup, type UnitSort } from './unitSort'
import { flattenUnitTree } from './unitTree'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Chip } from '../../../kit/Chip'
import { TEXT_LOOK } from '../../../kit/textLooks'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

const LOOK = TABLE_LOOK.lodging

const NO_CABINS: string[] = []

export interface UnitAreaGroupProps {
  group: AreaGroup
  sort: UnitSort
  isCollapsed: boolean
  selected: Set<string>
  /** See `LodgingUnitsPanel`. */
  cabinsToMeasure?: string[]
  onToggleCollapse: (areaId: string, unitIds: string[]) => void
  onToggleSelect: (unitId: string) => void
  onEdit: (unit: LodgingUnitRecord) => void
  onConfirm: (unit: LodgingUnitRecord) => void
  onDeactivate: (unit: LodgingUnitRecord) => void
}

export function UnitAreaGroup({
  group,
  sort,
  isCollapsed,
  selected,
  cabinsToMeasure = NO_CABINS,
  onToggleCollapse,
  onToggleSelect,
  onEdit,
  onConfirm,
  onDeactivate,
}: UnitAreaGroupProps) {
  const rows = flattenUnitTree(group.units, sort)
  const Chevron = isCollapsed ? ChevronRight : ChevronDown

  return (
    <tbody data-testid={`area-group-${group.areaId}`} className={LOOK.groupBody}>
      <tr>
        <td colSpan={UNIT_SORT_COLUMNS.length + 2} className={LOOK.groupCell}>
          <button
            type="button"
            // The chevron is aria-hidden, so this is the only signal that the
            // zone collapsed and its rows left the table.
            aria-expanded={!isCollapsed}
            onClick={() => {
              onToggleCollapse(
                group.areaId,
                group.units.map((u) => u.id)
              )
            }}
            className={`${BUTTON_LOOK.mutedSoftUnitAreaGroup} w-full`}
          >
            <Chevron className="text-muted-foreground h-4 w-4" aria-hidden="true" />
            {/* The roster's area headings, exactly: the unit name is what staff
                scan for, so the zone above it stays quieter than its rows. */}
            <span className={TEXT_LOOK.groupHeading}>{group.areaName}</span>
            <Chip shape="pill" tone="stone">
              {rows.length}
            </Chip>
          </button>
        </td>
      </tr>
      {!isCollapsed &&
        rows.map(({ unit, depth }) => (
          <LodgingUnitRow
            key={unit.id}
            unit={unit}
            depth={depth}
            isSelected={selected.has(unit.id)}
            // 0 is "no number yet": once it has one the mark has done its work.
            isToMeasure={cabinsToMeasure.includes(unit.code) && !(unit.sleeps > 0)}
            onToggleSelect={() => {
              onToggleSelect(unit.id)
            }}
            onEdit={() => {
              onEdit(unit)
            }}
            onConfirm={() => {
              onConfirm(unit)
            }}
            onDeactivate={() => {
              onDeactivate(unit)
            }}
          />
        ))}
    </tbody>
  )
}
