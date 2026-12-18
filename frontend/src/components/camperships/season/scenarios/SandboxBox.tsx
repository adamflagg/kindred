import { useState } from 'react'

import { boxText, type SandboxBinding } from './sandboxModel'
import { KIT_FIELD_LOOKS, KIT_FIELD_MARKS } from '../../../../kit/fieldLooks'

const UNIT = 'text-muted-foreground font-normal'

/**
 * One editable value (§S5 F). Typing reports each keystroke (the Spend table prices it, nothing is recorded); leaving
 * the box, or Enter, releases it (one trail row). A bad figure gives a red border and isn't priced; a changed value is
 * amber with its old value in the title ("was ‹old›"). Whole dollars show with thousands separators, raw while the box
 * has focus, and commas are stripped on input. `label` is the test handle (frontend/CLAUDE.md: no ARIA beyond that).
 */
export function SandboxBox({
  boxKey,
  label,
  width,
  unit,
  placeholder,
  binding,
}: {
  boxKey: string
  label: string
  width: 84 | 64 | 48
  unit: '$' | '%' | null
  placeholder?: string
  binding: SandboxBinding
}) {
  const [focused, setFocused] = useState(false)
  const bad = binding.bad(boxKey)
  const was = binding.was(boxKey)
  const raw = binding.value(boxKey)
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {unit === '$' && <span className={UNIT}>$</span>}
      <input
        aria-label={label}
        className={`${KIT_FIELD_LOOKS.sandbox} ${bad ? KIT_FIELD_MARKS.invalid : was !== null ? KIT_FIELD_MARKS.changed : ''}`}
        style={{ width: `${String(width)}px` }}
        value={focused ? raw : boxText(boxKey, raw)}
        placeholder={placeholder}
        title={was !== null && !bad ? was : undefined}
        disabled={!binding.canEdit}
        onChange={(event) => binding.type(boxKey, event.target.value.replaceAll(',', ''))}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          binding.release()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {unit === '%' && <span className={UNIT}>%</span>}
    </span>
  )
}
