/**
 * One unit row.
 *
 * Extracted from the panel so neither file accumulates conditionals — the spec
 * names `BunkingBoardByArea.tsx` (849 lines) as the thing not to repeat.
 *
 * The row carries the SAME amenity vocabulary the weekend board's
 * `LodgingUnitCard` shows: bathroom, then the `AMENITY_FLAGS` glyphs. Read the
 * same way on both surfaces, so an amenity means the same thing in Manage as
 * it does on the board. It also makes "Confirm" mean something — the button
 * asserts that these amenity values are right, and until they were on the row
 * staff had to open the form to find out what they were confirming.
 *
 * Every action is labelled with the unit name (`Confirm Cabin A`, not
 * `Confirm`) so a screen reader — and a test — can tell 93 identical buttons
 * apart.
 *
 * `depth` indents the name cell under its parent's row (#2082) — the caller
 * (`UnitAreaGroup`, via `flattenUnitTree`) has already put this row in tree
 * order, so this component only draws what depth it landed at. It is not a
 * new visual channel: the existing name cell just gains left padding, same
 * spacing primitive already used everywhere else on this surface.
 */
import { Checkbox } from '../../../kit/Checkbox'
import { Bath } from 'lucide-react'

import type { LodgingUnitRecord } from '../../../types/lodging'
import { normaliseBeds, totalBedCount } from '../../../types/beds'
import { ACTION_LINK } from './lodgingStyles'
import { AMENITY_FLAGS } from './unitAmenities'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Chip } from '../../../kit/Chip'

const LOOK = TABLE_LOOK.lodging

/** Indent per tree depth, in pixels. Inline, not a Tailwind class — depth is unbounded, so no fixed set of classes covers it. */
const INDENT_STEP_PX = 20

export interface LodgingUnitRowProps {
  unit: LodgingUnitRecord
  /** How deep `flattenUnitTree` placed this row under its parent. 0 = a root row, no indent. */
  depth: number
  isSelected: boolean
  onToggleSelect: () => void
  onEdit: () => void
  onConfirm: () => void
  onDeactivate: () => void
}

export function LodgingUnitRow({
  unit,
  depth,
  isSelected,
  onToggleSelect,
  onEdit,
  onConfirm,
  onDeactivate,
}: LodgingUnitRowProps) {
  const beds = normaliseBeds(unit.beds)
  const bedCount = totalBedCount(beds)

  return (
    <tr
      className={`${LOOK.unitRow} ${
        // forest-700, not forest-950: the scale stops at 900, so a `forest-950`
        // class generates nothing and the row keeps its light tint in the dark.
        isSelected ? 'bg-forest-50/70 dark:bg-forest-700/40' : 'hover:bg-muted/30'
      }`}
    >
      <td className={LOOK.tdCheck}>
        <Checkbox
          aria-label={`Select ${unit.name}`}
          checked={isSelected}
          onChange={onToggleSelect}
        />
      </td>
      <td
        className={LOOK.tdLabel}
        data-testid="unit-name"
        style={depth > 0 ? { paddingLeft: `${depth * INDENT_STEP_PX}px` } : undefined}
      >
        {unit.name}
      </td>
      <td className={LOOK.tdNum}>
        {/* 0 means UNKNOWN — PocketBase stores unset numbers as 0. */}
        {unit.sleeps > 0 ? unit.sleeps : <span className="text-muted-foreground">—</span>}
        {bedCount > 0 && (
          <span className="text-muted-foreground ml-1.5 text-xs">
            ({bedCount} {bedCount === 1 ? 'bed' : 'beds'})
          </span>
        )}
      </td>
      <td className={LOOK.td}>
        {/* "Staff housing", not "Held for staff" (kindred#2078) — the same
            permanent role the Allocation select names, and deliberately not
            the board's per-weekend write-in. */}
        {unit.inventory_class === 'staff_default' ? 'Staff housing' : 'Available to guests'}
      </td>
      <td className={LOOK.td}>
        <div className="flex flex-wrap items-center gap-1.5">
          {unit.is_container && (
            <Chip shape="full-2x0.5-xs-m" tone="muted.muted-foreground.nodark">
              Building
            </Chip>
          )}
          {!unit.is_active && (
            <Chip shape="full-2x0.5-xs-m" tone="muted.muted-foreground.nodark">
              Inactive
            </Chip>
          )}
          {(unit.bathroom === 'private' || unit.bathroom === 'shared') && (
            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              <Bath className="h-3.5 w-3.5" />
              {unit.bathroom === 'private' ? 'Private' : 'Shared'}
            </span>
          )}
          {AMENITY_FLAGS.filter((flag) => unit[flag.key]).map((flag) => {
            const Icon = flag.icon
            return (
              <span key={flag.key} title={flag.label} className="text-muted-foreground">
                <Icon className="h-3.5 w-3.5" aria-label={flag.label} />
              </span>
            )
          })}
          {/* Last, because it qualifies everything before it: these are the
              amenities, and nobody has verified them. */}
          {!unit.is_confirmed && (
            <Chip shape="full-2x0.5-xs-m" tone="amber-100.amber-800.d-amber-950_40.amber-300">
              Unconfirmed
            </Chip>
          )}
        </div>
      </td>
      <td className={LOOK.tdActions}>
        {!unit.is_confirmed && (
          <button
            type="button"
            onClick={onConfirm}
            aria-label={`Confirm ${unit.name}`}
            className={`text-forest-700 dark:text-forest-300 mr-3 ${ACTION_LINK}`}
          >
            Confirm
          </button>
        )}
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Edit ${unit.name}`}
          className={`text-primary mr-3 ${ACTION_LINK}`}
        >
          Edit
        </button>
        {unit.is_active && (
          <button
            type="button"
            onClick={onDeactivate}
            aria-label={`Deactivate ${unit.name}`}
            className={`text-muted-foreground hover:text-foreground ${ACTION_LINK}`}
          >
            Deactivate
          </button>
        )}
      </td>
    </tr>
  )
}
