/**
 * HistoricalDetail - Detail panel for Phase 2.5 (Historical Verification).
 *
 * Input:   Multiple resolved targets from Phase 2
 * Action:  Checks if targets were in the same bunk last year
 * Output:  Confidence boost applied (or not)
 */

import type { HistoricalVerificationTrace } from '../types'
import { ActionButtons } from './ActionButtons'
import { Badge } from './DataRow'
import { KeyValueRow, KeyValueGroup } from '../../../kit/KeyValue'
import { PhaseHeader } from './PhaseHeader'

interface HistoricalDetailProps {
  data: HistoricalVerificationTrace
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean | undefined
}

export function HistoricalDetail({
  data,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: HistoricalDetailProps) {
  const status = data.ran ? 'ran' : 'skipped'
  let statusLabel: string
  if (!data.ran) statusLabel = 'skipped'
  else if (data.boost_applied) statusLabel = 'boosted'
  else statusLabel = 'no boost'

  return (
    <div className="space-y-5">
      <PhaseHeader
        phase="historical"
        status={status}
        statusLabel={statusLabel}
        metrics={
          data.ran &&
          data.boost_applied &&
          data.original_confidence !== null &&
          data.boosted_confidence !== null ? (
            <KeyValueRow
              variant="debug"
              label="Boost"
            >{`+${(data.boosted_confidence - data.original_confidence).toFixed(2)}`}</KeyValueRow>
          ) : null
        }
      />

      {/* ACTION */}
      <KeyValueGroup label="Action">
        <KeyValueRow variant="debug" label="Ran">
          {<Badge label={data.ran ? 'Yes' : 'No'} color={data.ran ? 'green' : 'gray'} />}
        </KeyValueRow>
        <KeyValueRow variant="debug" label="Boost Applied">
          {
            <Badge
              label={data.boost_applied ? 'Yes' : 'No'}
              color={data.boost_applied ? 'green' : 'gray'}
            />
          }
        </KeyValueRow>
      </KeyValueGroup>

      {/* OUTPUT */}
      <KeyValueGroup label="Output">
        {!data.ran ? (
          <p className="text-muted-foreground text-sm italic">Historical check did not run</p>
        ) : (
          <div className="bg-muted rounded-lg p-3">
            <KeyValueRow variant="debug" label="Original Confidence">
              {data.original_confidence !== null ? String(data.original_confidence) : '—'}
            </KeyValueRow>
            <KeyValueRow variant="debug" label="Boosted Confidence">
              {data.boosted_confidence !== null ? String(data.boosted_confidence) : '—'}
            </KeyValueRow>
            {data.boost_applied &&
              data.original_confidence !== null &&
              data.boosted_confidence !== null && (
                <KeyValueRow
                  variant="debug"
                  label="Boost Amount"
                >{`+${(data.boosted_confidence - data.original_confidence).toFixed(2)}`}</KeyValueRow>
              )}
          </div>
        )}
      </KeyValueGroup>

      <ActionButtons
        onRerunPhase={onRerunPhase}
        onRunFromHere={onRunFromHere}
        isRunning={isRunning}
      />
    </div>
  )
}
