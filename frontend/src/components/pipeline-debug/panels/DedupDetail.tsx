import { KIT_CARD_HEADING } from '../../../kit/tokens'
import type { DedupSaveTrace, DispositionTrace } from '../types'
import { ActionButtons } from './ActionButtons'
import { Badge } from './DataRow'
import { KeyValueRow, KeyValueGroup } from '../../../kit/KeyValue'

interface DedupDetailProps {
  data: DedupSaveTrace
  disposition: DispositionTrace
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean
}

export function DedupDetail({
  data,
  disposition,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: DedupDetailProps) {
  const { final_bunk_requests } = disposition

  return (
    <div className="space-y-5">
      <div className="border-border border-b pb-3">
        <h3 className={KIT_CARD_HEADING}>Dedup + Save</h3>
        <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
          Removes duplicate requests, checks self-references, saves final bunk requests
        </p>
      </div>

      <KeyValueGroup label="Checks">
        <div className="grid grid-cols-2 gap-2">
          <div className="border-border rounded-lg border p-2">
            <p className="text-muted-foreground mb-1 text-xs">Self-Reference</p>
            <Badge
              label={data.self_reference.detected ? 'Detected' : 'None'}
              color={data.self_reference.detected ? 'red' : 'green'}
            />
          </div>
          <div className="border-border rounded-lg border p-2">
            <p className="text-muted-foreground mb-1 text-xs">Duplicate</p>
            <Badge
              label={data.was_duplicate ? 'Duplicate' : 'Unique'}
              color={data.was_duplicate ? 'amber' : 'green'}
            />
          </div>
        </div>

        {data.was_duplicate && data.kept_over && (
          <KeyValueRow variant="debug" label="Kept Over">
            {data.kept_over}
          </KeyValueRow>
        )}
      </KeyValueGroup>

      <KeyValueGroup label="Saved Requests">
        <KeyValueRow variant="debug" label="Total">
          {String(final_bunk_requests.length)}
        </KeyValueRow>
      </KeyValueGroup>

      <ActionButtons
        onRerunPhase={onRerunPhase}
        onRunFromHere={onRunFromHere}
        isRunning={isRunning}
      />
    </div>
  )
}
