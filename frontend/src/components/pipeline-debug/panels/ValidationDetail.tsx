/**
 * ValidationDetail - Detail panel for the Validation stage.
 *
 * Input:   Parsed intents from Phase 1
 * Action:  Enforces field→type rules, removes temporal conflicts, catches hallucinated names
 * Output:  Validated intents — rejected items, filtered conflicts, flagged names
 */

import type { ValidationTrace } from '../types'
import { ActionButtons } from './ActionButtons'
import { Badge } from './DataRow'
import { KeyValueRow, KeyValueGroup } from '../../../kit/KeyValue'
import { PhaseHeader } from './PhaseHeader'
import { renderUnknownValue } from './panelUtils'

interface ValidationDetailProps {
  data: ValidationTrace
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean | undefined
}

export function ValidationDetail({
  data,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: ValidationDetailProps) {
  const hasRejections =
    !data.type_validation.passed ||
    data.source_text_validation.rejected > 0 ||
    data.temporal_conflicts.filtered > 0

  const status = !data.type_validation.passed ? 'error' : 'ran'
  const statusLabel = !data.type_validation.passed
    ? 'invalid'
    : hasRejections
      ? 'filtered'
      : 'clean'

  const totalRejected =
    data.type_validation.rejected.length +
    data.source_text_validation.rejected +
    data.temporal_conflicts.filtered

  return (
    <div className="space-y-5">
      <PhaseHeader
        phase="validation"
        status={status}
        statusLabel={statusLabel}
        metrics={
          <KeyValueRow variant="debug" label="Total Filtered">
            {String(totalRejected)}
          </KeyValueRow>
        }
      />

      {/* ACTION */}
      <KeyValueGroup label="Action">
        {/* Type validation */}
        <div className="border-border rounded-lg border p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-muted-foreground text-xs font-medium">Type Validation</span>
            <Badge
              label={data.type_validation.passed ? 'Passed' : 'Failed'}
              color={data.type_validation.passed ? 'green' : 'red'}
            />
          </div>
          {data.type_validation.rejected.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-sm text-red-700 dark:text-red-300">
              {data.type_validation.rejected.map((item, idx) => {
                const text = renderUnknownValue(item)
                const isObject = typeof item === 'object' && item !== null
                return (
                  <li key={idx}>
                    {isObject ? (
                      <pre className="inline font-mono text-xs whitespace-pre-wrap">{text}</pre>
                    ) : (
                      text
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* Temporal conflicts */}
        <div className="border-border rounded-lg border p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-muted-foreground text-xs font-medium">Temporal Conflicts</span>
            <Badge
              label={`${data.temporal_conflicts.filtered} filtered`}
              color={data.temporal_conflicts.filtered > 0 ? 'amber' : 'green'}
            />
          </div>
          {data.temporal_conflicts.details.length > 0 && (
            <ul className="text-foreground mt-1 list-inside list-disc text-sm">
              {data.temporal_conflicts.details.map((detail, idx) => {
                const text = renderUnknownValue(detail)
                const isObject = typeof detail === 'object' && detail !== null
                return (
                  <li key={idx}>
                    {isObject ? (
                      <pre className="inline font-mono text-xs whitespace-pre-wrap">{text}</pre>
                    ) : (
                      text
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* Source text validation */}
        <div className="border-border rounded-lg border p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-muted-foreground text-xs font-medium">
              Source Text Validation
            </span>
            <Badge
              label={`${data.source_text_validation.rejected} rejected`}
              color={data.source_text_validation.rejected > 0 ? 'red' : 'green'}
            />
          </div>
          {data.source_text_validation.hallucinated_names.length > 0 && (
            <div className="mt-2">
              <p className="text-muted-foreground text-xs">Hallucinated Names:</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {data.source_text_validation.hallucinated_names.map((name, idx) => (
                  <Badge key={idx} label={name} color="red" />
                ))}
              </div>
            </div>
          )}
          {data.source_text_validation.unit_names.length > 0 && (
            <div className="mt-2">
              <p className="text-muted-foreground text-xs">Unit Names:</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {data.source_text_validation.unit_names.map((name, idx) => (
                  <Badge key={idx} label={name} color="amber" />
                ))}
              </div>
            </div>
          )}
        </div>
      </KeyValueGroup>

      {/* OUTPUT */}
      <KeyValueGroup label="Output">
        {totalRejected === 0 ? (
          <p className="text-sm text-green-700 dark:text-green-400">
            All intents passed validation
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {data.type_validation.rejected.length > 0 && (
              <Badge label={`${data.type_validation.rejected.length} type-rejected`} color="red" />
            )}
            {data.temporal_conflicts.filtered > 0 && (
              <Badge
                label={`${data.temporal_conflicts.filtered} temporal-filtered`}
                color="amber"
              />
            )}
            {data.source_text_validation.rejected > 0 && (
              <Badge
                label={`${data.source_text_validation.rejected} source-rejected`}
                color="red"
              />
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
