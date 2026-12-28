/**
 * The View as "Custom…" permission picker: one column, by area, by the names
 * the Users page shows.
 *
 * An area with several permissions gets a parent checkbox that ticks or clears
 * the whole area and shows a partial state when only some are ticked. An area
 * with one is that permission's row. One column with its own scroll cap, so it
 * can neither overflow the menu sideways nor push Apply off the bottom.
 */
import { useEffect, useRef } from 'react'
import type { PermissionGroup } from '../utils/permissionNames'
import { Checkbox } from '../kit/Checkbox'

const byName = (a: string, b: string) => a.localeCompare(b)
const rowClass = 'flex cursor-pointer items-center gap-1.5 py-0.5'

function GroupCheckbox({
  label,
  permissions,
  selected,
  onChange,
}: {
  label: string
  permissions: string[]
  selected: string[]
  onChange: (next: string[]) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const picked = permissions.filter((p) => selected.includes(p))
  const all = picked.length === permissions.length
  const some = picked.length > 0 && !all

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some
  }, [some])

  const toggleGroup = () => {
    const rest = selected.filter((p) => !permissions.includes(p))
    onChange(all ? rest : [...rest, ...permissions].sort(byName))
  }

  return (
    <label className={`${rowClass} font-semibold`}>
      <Checkbox ref={ref} look="accent" checked={all} onChange={toggleGroup} />
      {label}
    </label>
  )
}

export function ViewAsPermissionPicker({
  groups,
  selected,
  onChange,
}: {
  groups: PermissionGroup[]
  selected: string[]
  onChange: (next: string[]) => void
}) {
  const toggle = (perm: string) =>
    onChange(
      selected.includes(perm)
        ? selected.filter((p) => p !== perm)
        : [...selected, perm].sort(byName)
    )

  const permRow = ({ code, name }: PermissionGroup['permissions'][number]) => (
    <label key={code} className={rowClass}>
      <Checkbox look="accent" checked={selected.includes(code)} onChange={() => toggle(code)} />
      {name}
    </label>
  )

  return (
    <div data-testid="view-as-permission-picker" className="max-h-56 overflow-y-auto text-xs">
      {groups.map(({ label, permissions }) =>
        permissions.length === 1 ? (
          permissions.map(permRow)
        ) : (
          <div key={label}>
            <GroupCheckbox
              label={label}
              permissions={permissions.map((p) => p.code)}
              selected={selected}
              onChange={onChange}
            />
            <div className="pl-5">{permissions.map(permRow)}</div>
          </div>
        )
      )}
    </div>
  )
}
