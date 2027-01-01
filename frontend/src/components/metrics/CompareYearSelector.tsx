/**
 * CompareYearSelector - Toggle comparison mode with "Compare to" dropdown.
 *
 * Two states:
 * - Inactive (compareYear=null): a picker reading "Compare to..."
 * - Active (compareYear set): Shows "{primaryYear} vs {compareYear}" dropdown + X clear button
 * - Disabled (PR 4, pick 4B): the button, disabled, with the reason written inside it
 *   ("Compare: not on Day 1"), whatever the URL's comparison says.
 */

import { X, GitCompareArrows } from 'lucide-react'
import { Picker } from '../../kit/Picker'
import { KIT_BTN2, KIT_GLYPH_BTN } from '../../kit/tokens'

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
  if (disabledReason) {
    return (
      <button type="button" disabled className={KIT_BTN2}>
        <GitCompareArrows className="h-3.5 w-3.5" />
        Compare: {disabledReason}
      </button>
    )
  }

  // Filter out the primary year from comparison options
  const comparisonYears = availableYears.filter((y) => y !== primaryYear)

  const years = comparisonYears.map((year) => ({ value: year, label: String(year) }))

  // Inactive state — the picker holds nothing and reads "Compare to..."
  if (compareYear === null) {
    return (
      <Picker<number>
        label="Compare with"
        value={0}
        placeholder="Compare to..."
        options={years}
        onChange={onCompareYearChange}
      />
    )
  }

  // Active state — show year selector + clear button
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-foreground font-semibold">{primaryYear}</span>
      <span className="text-muted-foreground">vs</span>
      <Picker<number>
        label="Compare with"
        value={compareYear}
        options={years}
        onChange={onCompareYearChange}
      />
      {onClear && (
        <button onClick={onClear} className={KIT_GLYPH_BTN} aria-label="Clear comparison">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}
