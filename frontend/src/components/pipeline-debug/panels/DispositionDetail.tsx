import type { DispositionTrace } from '../types'
import { ActionButtons } from './ActionButtons'
import { Badge } from './DataRow'
import { KeyValueGroup } from '../../../kit/KeyValue'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { StateLine } from '../../../kit/States'

const LOOK = TABLE_LOOK.disposition

interface DispositionDetailProps {
  data: DispositionTrace
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean
}

function statusColor(status: string): 'green' | 'amber' | 'red' | 'gray' {
  switch (status.toUpperCase()) {
    case 'RESOLVED':
      return 'green'
    case 'PENDING':
      return 'amber'
    case 'DECLINED':
      return 'red'
    default:
      return 'gray'
  }
}

export function DispositionDetail({
  data,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: DispositionDetailProps) {
  const brs = data.final_bunk_requests

  return (
    <div className="space-y-5">
      <div className="border-border border-b pb-4">
        <h3 className="text-foreground text-base font-semibold">Disposition</h3>
        <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
          Priority-ordered rules assign RESOLVED, PENDING, or DECLINED status to each BR
        </p>
      </div>

      <KeyValueGroup label="Disposition Results">
        {brs.length === 0 ? (
          <StateLine tone="mutedSmItalic">No bunk requests generated</StateLine>
        ) : (
          <div className="overflow-x-auto">
            <table className={LOOK.table}>
              <thead>
                <tr className={LOOK.headRow}>
                  <th className={LOOK.th}>Target</th>
                  <th className={LOOK.th}>Status</th>
                  <th className={LOOK.th}>Reason</th>
                  <th className={LOOK.th}>Confidence</th>
                  <th className={LOOK.th}>Method</th>
                </tr>
              </thead>
              <tbody>
                {brs.map((br, idx) => (
                  <tr key={idx} className={LOOK.row}>
                    <td className={LOOK.tdLabel}>{br.requested_name ?? '—'}</td>
                    <td className={LOOK.td}>
                      <Badge label={br.status} color={statusColor(br.status)} />
                    </td>
                    <td className={LOOK.tdMuted}>
                      {br.disposition_reason !== ''
                        ? br.disposition_reason
                        : (br.declined_reason ?? '—')}
                    </td>
                    <td className={LOOK.tdMono}>{br.confidence}</td>
                    <td className={LOOK.tdSmall}>{br.resolution_method}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
