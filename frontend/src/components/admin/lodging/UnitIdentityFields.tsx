/**
 * Who a unit is: its name, its derived code, its area and its parent.
 *
 * The code disclosure lives here because the code IS identity — it is the join
 * key `bathroom_group` membership and the roster's `unit_code` both match on.
 * So it is derived from the name on create and only revealed when asked for;
 * `showCode` is this section's own business and never reaches the form.
 */
import { useState } from 'react'

import type {
  InventoryClassValue,
  LodgingAreaRecord,
  LodgingUnitRecord,
} from '../../../types/lodging'
import { NativeSelect } from '../../../kit/NativeSelect'
import { FIELD, LABEL } from './lodgingStyles'
import { slugify } from './unitCode'
import { parentCandidates } from './unitTree'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

export interface UnitIdentity {
  name: string
  code: string
  area: string
  parent_unit: string
}

export interface UnitIdentityFieldsProps {
  value: UnitIdentity
  onChange: (next: UnitIdentity) => void
  areas: LodgingAreaRecord[]
  /**
   * Every unit, for the parent picker. The picker offers only containers,
   * never the unit itself, and never one of its own descendants — see
   * ./unitTree for why (a non-container parent fails the seed verifier; a
   * descendant parent is a cycle nothing downstream guards against).
   */
  units: LodgingUnitRecord[]
  /** Absent on create, where the code stays hidden until staff ask for it. */
  unitId?: string | undefined
  /**
   * Read by the parent picker below, which offers staff buildings to a
   * family_pool unit but not the reverse — see `parentCandidates` in
   * ./unitTree for why that narrowing runs one direction only.
   */
  inventoryClass: string
  /**
   * The Allocation select sits right after the Parent unit field — live so a
   * staffer who has just switched a room to staff housing sees the parent
   * picker narrow to staff buildings straight away, not after a save and a
   * reopen.
   */
  onInventoryClassChange: (next: InventoryClassValue) => void
}

export function UnitIdentityFields({
  value,
  onChange,
  areas,
  units,
  unitId,
  inventoryClass,
  onInventoryClassChange,
}: UnitIdentityFieldsProps) {
  const [showCode, setShowCode] = useState(false)
  const derived = slugify(value.name)

  return (
    <>
      <label className="text-sm">
        <span className={LABEL}>Name</span>
        <input
          className={FIELD}
          value={value.name}
          onChange={(e) => {
            onChange({ ...value, name: e.target.value })
          }}
          required
        />
      </label>

      {/* CREATE ONLY, in both directions.

          It is offered on create because slugify keeps only [a-z0-9]: a name
          with no ASCII alphanumerics derives to '' and the form refuses that
          save outright, so the manual escape is the only way past it.

          It is absent on EDIT because the code is a join key, not a name.
          apply_lodging_inventory.py matches units by it, so retyping one
          orphans the unit from the registry and the next --apply creates a
          second copy — silently. Nothing in the admin UI displays a code
          either (it is not among UNIT_SORT_COLUMNS), so there is no context in
          which a staffer needs to read one. Existing codes still ride through
          a save untouched: the value stays in form state, it simply has no
          input. */}
      {unitId === undefined &&
        (showCode ? (
          <label className="text-sm">
            <span className={LABEL}>Code</span>
            <input
              className={FIELD}
              value={value.code}
              placeholder={derived}
              onChange={(e) => {
                onChange({ ...value, code: e.target.value })
              }}
            />
          </label>
        ) : (
          <div className="flex items-end pb-1.5 text-sm">
            <button
              type="button"
              onClick={() => {
                setShowCode(true)
              }}
              className={BUTTON_LOOK.actionLinkMuted}
            >
              Code will be “{derived || '…'}” — set it manually
            </button>
          </div>
        ))}

      <label className="text-sm">
        <span className={LABEL}>Area</span>
        <NativeSelect
          look="lodgingField"
          className="w-full"
          value={value.area}
          onChange={(e) => {
            onChange({ ...value, area: e.target.value })
          }}
        >
          {areas.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </NativeSelect>
      </label>

      <label className="text-sm">
        <span className={LABEL}>Parent unit</span>
        {/* The subdivide/combine hierarchy (spec §3.2). Nothing validates a
            merge against this tree — see docs/architecture/lodging-occupancy.md
            for why that was tried and removed. It models physical structure,
            and drives the bathroom_group upgrade when a merge covers a whole
            group.

            Scoped to the Area chosen above, so switching area re-scopes the
            buildings on offer. See ./unitTree for why the unit's existing
            parent survives that narrowing regardless — and why that has to be
            `value.parent_unit`, the LIVE selection below, not a lookup of the
            stored record (#2065). */}
        <NativeSelect
          look="lodgingField"
          className="w-full"
          value={value.parent_unit}
          onChange={(e) => {
            onChange({ ...value, parent_unit: e.target.value })
          }}
        >
          <option value="">No parent</option>
          {parentCandidates(unitId, units, value.parent_unit, value.area, inventoryClass).map(
            (candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            )
          )}
        </NativeSelect>
      </label>

      <label className="text-sm">
        <span className={LABEL}>Allocation</span>
        {/* No blank option: an empty inventory_class matches neither
            branch of the family-availability rules. */}
        <NativeSelect
          look="lodgingField"
          className="w-full"
          value={inventoryClass}
          onChange={(e) => {
            onInventoryClassChange(e.target.value as InventoryClassValue)
          }}
        >
          <option value="family_pool">Available to guests</option>
          {/* "Staff housing", not "Held for staff" (kindred#2078). This is a
              PERMANENT role — a cabin that was never weekend inventory — where
              the board's per-weekend control is now a write-in. Three surfaces
              shared the word "held" and the stats bar already counts the two
              facts separately. */}
          <option value="staff_default">Staff housing</option>
        </NativeSelect>
      </label>
    </>
  )
}
