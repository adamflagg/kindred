/**
 * CompareYearSelector - Toggle comparison mode with "Compare to" dropdown.
 *
 * Two states:
 * - Inactive (compareYear=null): Shows "Compare to..." button
 * - Active (compareYear set): Shows "{primaryYear} vs {compareYear}" dropdown + X clear button
 * - Disabled (PR 4, pick 4B): the button, disabled, with the reason written inside it
 *   ("Compare: not on Day 1"), whatever the URL's comparison says.
 */

import { useState } from 'react'
import { X, GitCompareArrows } from 'lucide-react'
import { NativeSelect } from '../../kit/NativeSelect'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

interface CompareYearSelectorProps {
  primaryYear: number
  compareYear: number | null
  onCompareYearChange: (year: number) => void
  onClear?: () => void
  availableYears: number[]
  /** Set when Compare does nothing here; the reason is written inside the disabled button. */
  disabledReason?: string | null
}

export function CompareYearSelector({
  primaryYear,
  compareYear,
  onCompareYearChange,
  onClear,
  availableYears,
  disabledReason,
}: CompareYearSelectorProps) {
  const [isOpen, setIsOpen] = useState(false)

  if (disabledReason) {
    return (
      <button type="button" disabled className={BUTTON_LOOK.compareTrigger}>
        <GitCompareArrows className="h-3.5 w-3.5" />
        Compare: {disabledReason}
      </button>
    )
  }

  // Filter out the primary year from comparison options
  const comparisonYears = availableYears.filter((y) => y !== primaryYear)

  // Inactive state — show "Compare to..." button
  if (compareYear === null && !isOpen) {
    return (
      <button onClick={() => setIsOpen(true)} className={BUTTON_LOOK.compareTrigger}>
        <GitCompareArrows className="h-3.5 w-3.5" />
        Compare to...
      </button>
    )
  }

  // Picker just opened — show dropdown for initial selection
  if (compareYear === null && isOpen) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="text-foreground font-semibold">{primaryYear}</span>
        <span className="text-muted-foreground">vs</span>
        {/* This select replaces the "Compare to..." button the user just
            activated, so focus should move here the same way it would into
            a newly opened menu; without it a keyboard user who just pressed
            the button lands nowhere. */}
        <NativeSelect
          autoFocus
          value=""
          onChange={(e) => {
            onCompareYearChange(Number(e.target.value))
            setIsOpen(false)
          }}
          onBlur={() => setIsOpen(false)}
          look="compareYear"
        >
          <option value="" disabled>
            Select year
          </option>
          {comparisonYears.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </NativeSelect>
      </div>
    )
  }

  // Active state — show year selector + clear button
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-foreground font-semibold">{primaryYear}</span>
      <span className="text-muted-foreground">vs</span>
      <NativeSelect
        value={compareYear ?? ''}
        onChange={(e) => onCompareYearChange(Number(e.target.value))}
        look="compareYear"
      >
        {comparisonYears.map((year) => (
          <option key={year} value={year}>
            {year}
          </option>
        ))}
      </NativeSelect>
      {onClear && (
        <button
          onClick={onClear}
          className={BUTTON_LOOK.mutedIconXsCompareYear}
          aria-label="Clear comparison"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}
