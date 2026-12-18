import { useMemo } from 'react'

import { SentenceParts } from '../../../kit/SentenceParts'
import type { AidTraceStep } from '../receipt/receiptModel'
import {
  HH_CHIP,
  HH_CHIP_FLOW,
  HH_CHIP_LINE,
  HH_CHIP_ROUND,
  HH_CHIP_TOTAL,
} from './householdStyles'
import { receiptChips } from './receiptChips'

/**
 * The household card's receipt line (household-v4.html section 2 (B)): one line of chips that
 * never wraps; in a narrow window the chips end in "…" and the Total stays whole at the right. The
 * full sentence is its hover, as in the mock.
 */
export function ReceiptChipLine({ trace }: { trace: readonly AidTraceStep[] }) {
  const line = useMemo(() => receiptChips(trace), [trace])
  return (
    <div data-testid="receipt-chips" title={line.title} className={HH_CHIP_LINE}>
      <span className={HH_CHIP_FLOW}>
        {line.chips.map((chip, index) => (
          <span key={index} className={HH_CHIP}>
            {chip.round !== null && <span className={HH_CHIP_ROUND}>{chip.round}</span>}
            {chip.round !== null && ' '}
            <SentenceParts parts={chip.parts} />
          </span>
        ))}
      </span>
      {line.total !== null && (
        <span className={HH_CHIP_TOTAL}>
          Total <b className="tabular-nums">{line.total}</b>
        </span>
      )}
    </div>
  )
}
