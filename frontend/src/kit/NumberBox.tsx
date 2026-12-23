import { useState } from 'react'
import { flushSync } from 'react-dom'

import { KIT_NUM, KIT_NUM_FILLED } from './tokens'

const NOT_IN_A_COUNT = /[^0-9]/g
/** A sign and a point stay, so the page can say "whole dollars" instead of silently changing the number. */
const NOT_IN_DOLLARS = /[^0-9.-]/g

/**
 * A number in a dense row of boxes (design-language §3): 26px, right-aligned, "4,000" at rest and "4000" while staff
 * are in it. A text box, not a number one, because only text can hold the comma; it also ignores the scroll wheel.
 * An emptied box is null. `filled`: the page, not staff, put the value there, so it reads in green.
 */
export function NumberBox({
  value,
  onChange,
  onBlur,
  label,
  kind = 'count',
  filled = false,
  disabled,
  title,
  className = '',
}: {
  readonly value: number | null
  readonly onChange: (value: number | null) => void
  readonly onBlur?: () => void
  /** The box's name for a test handle ("Session 2 Fee"). */
  readonly label: string
  readonly kind?: 'dollars' | 'count'
  readonly filled?: boolean
  readonly disabled?: boolean
  readonly title?: string | undefined
  /** Placement and width only. */
  readonly className?: string
}) {
  // What is being typed, held only while the box has focus: "40." and "-" are not numbers yet.
  const [draft, setDraft] = useState<string | null>(null)
  const type = (text: string) => {
    const kept = text.replace(kind === 'count' ? NOT_IN_A_COUNT : NOT_IN_DOLLARS, '')
    setDraft(kept)
    const number = kept === '' ? Number.NaN : Number(kept)
    onChange(Number.isNaN(number) ? null : number)
  }
  const box = (
    <input
      type="text"
      inputMode={kind === 'count' ? 'numeric' : 'decimal'}
      autoComplete="off"
      aria-label={label}
      title={title}
      disabled={disabled}
      value={draft ?? value?.toLocaleString('en-US') ?? ''}
      onFocus={(e) => {
        // Drop the comma before the browser selects the number for a Tab: a later change would undo the selection, and
        // typing would add to the old number.
        flushSync(() => {
          setDraft(value === null ? '' : String(value))
        })
        e.target.select()
      }}
      onChange={(e) => {
        type(e.target.value)
      }}
      onBlur={() => {
        setDraft(null)
        onBlur?.()
      }}
      className={`${filled ? KIT_NUM_FILLED : KIT_NUM} ${className}`}
    />
  )
  if (kind === 'count') return box
  return (
    <span className="text-muted-foreground inline-flex items-center justify-end gap-1 text-[13px]">
      $ {box}
    </span>
  )
}
