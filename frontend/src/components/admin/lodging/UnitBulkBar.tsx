/**
 * The floating bulk-confirm bar.
 *
 * Floating, in the solver's action-bar grammar (`SummerSetupPage`): 93 rows outrun
 * a viewport, and an inline bar would scroll away exactly when staff are
 * still picking rows further down. Extracted out of `LodgingUnitsPanel` so
 * that file stays under the repo's line-count floor.
 */
import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'

export interface UnitBulkBarProps {
  count: number
  onConfirm: () => void
  onClear: () => void
}

export function UnitBulkBar({ count, onConfirm, onClear }: UnitBulkBarProps) {
  return (
    <ToolbarRow variant="floatingBulk">
      <ToolbarText variant="selectedCountSemibold">{count} selected</ToolbarText>
      <button type="button" onClick={onConfirm} className={BUTTON_LOOK.solidMd}>
        Confirm {count} selected
      </button>
      <button type="button" onClick={onClear} className={BUTTON_LOOK.mutedLinkSm}>
        Clear
      </button>
    </ToolbarRow>
  )
}
