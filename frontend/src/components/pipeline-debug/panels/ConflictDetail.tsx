import { KIT_CARD_HEADING } from '../../../kit/tokens'
import type { ConflictDetectionTrace } from '../types'
import { ActionButtons } from './ActionButtons'
import { Badge } from './DataRow'
import { KeyValueGroup } from '../../../kit/KeyValue'
import { renderUnknownValue } from './panelUtils'

interface ConflictDetailProps {
  data: ConflictDetectionTrace
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean
}

export function ConflictDetail({
  data,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: ConflictDetailProps) {
  return (
    <div className="space-y-5">
      <div className="border-border border-b pb-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className={KIT_CARD_HEADING}>Conflict Detection</h3>
            <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
              Checks enrollment status, session assignment, and attendance conflicts
            </p>
          </div>
          <Badge
            label={data.has_conflict ? 'Conflicts Found' : 'Clean'}
            color={data.has_conflict ? 'amber' : 'green'}
          />
        </div>
      </div>

      <KeyValueGroup label="Results">
        {!data.has_conflict ? (
          <p className="text-sm text-green-700 dark:text-green-400">
            No enrollment, session, or attendance conflicts detected
          </p>
        ) : (
          <div className="space-y-2">
            {data.details.map((detail, idx) => {
              const text = renderUnknownValue(detail)
              const isObject = typeof detail === 'object' && detail !== null
              return (
                <div
                  key={idx}
                  className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-900/20 dark:text-amber-300"
                >
                  {isObject ? (
                    <pre className="font-mono text-xs whitespace-pre-wrap">{text}</pre>
                  ) : (
                    text
                  )}
                </div>
              )
            })}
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
