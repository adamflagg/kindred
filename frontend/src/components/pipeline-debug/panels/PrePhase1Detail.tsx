/**
 * PrePhase1Detail - Detail panel for Pre-Phase 1 (preparation) stage.
 *
 * Input:   Raw CSV/form text from a specific source field
 * Action:  Text normalization — strips N/A prefixes, detects empty/staff-only/no-session
 * Output:  Cleaned text, action taken (parsed/skipped), field assignment
 */

import type { PrePhase1Trace } from '../types'
import { ActionButtons } from './ActionButtons'
import { KeyValueRow, KeyValueGroup } from '../../../kit/KeyValue'
import { PhaseHeader } from './PhaseHeader'
import { DisclosureSection } from '../../../kit/Disclosure'

interface PrePhase1DetailProps {
  data: PrePhase1Trace
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean | undefined
}

export function PrePhase1Detail({
  data,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: PrePhase1DetailProps) {
  const actionStatus =
    data.action === 'parsed' || data.action === 'direct_mapped' ? 'ran' : 'skipped'

  return (
    <div className="space-y-5">
      <PhaseHeader phase="pre_phase1" status={actionStatus} statusLabel={data.action} />

      {/* INPUT */}
      <KeyValueGroup label="Input">
        <div className="bg-muted rounded-lg p-3">
          <p className="text-muted-foreground mb-1 text-xs font-semibold">Original Text</p>
          <p className="text-foreground text-sm break-words">
            {data.original_text || <em className="text-muted-foreground">empty</em>}
          </p>
        </div>
        <KeyValueRow variant="debug" label="Source Field" mono>
          {data.field_path}
        </KeyValueRow>
        <KeyValueRow
          variant="debug"
          label="Requester"
        >{`${data.requester_info.name} (CM ${data.requester_info.cm_id}, Grade ${data.requester_info.grade})`}</KeyValueRow>
        <KeyValueRow variant="debug" label="Sessions" mono>
          {data.session_cm_ids.join(', ') || '—'}
        </KeyValueRow>
      </KeyValueGroup>

      {/* ACTION */}
      <KeyValueGroup label="Action">
        <KeyValueRow variant="debug" label="N/A Prefix Stripped">
          {data.na_prefix_stripped ? 'Yes' : 'No'}
        </KeyValueRow>
        {data.skip_reason && (
          <KeyValueRow variant="debug" label="Skip Reason">
            {data.skip_reason}
          </KeyValueRow>
        )}
        {data.socialize_mapped_value && (
          <KeyValueRow variant="debug" label="Socialize Mapped">
            {data.socialize_mapped_value}
          </KeyValueRow>
        )}
      </KeyValueGroup>

      {/* OUTPUT */}
      <KeyValueGroup label="Output">
        {data.cleaned_text && data.cleaned_text !== data.original_text ? (
          <div className="bg-muted rounded-lg p-3">
            <p className="text-muted-foreground mb-1 text-xs font-semibold">Cleaned Text</p>
            <p className="text-foreground text-sm break-words">{data.cleaned_text}</p>
          </div>
        ) : (
          <KeyValueRow variant="debug" label="Cleaned Text">
            No changes
          </KeyValueRow>
        )}
      </KeyValueGroup>

      {/* ADDITIONAL DATA */}
      {data.staff_metadata && (
        <DisclosureSection title="Staff Metadata">
          <pre className="bg-muted text-muted-foreground overflow-auto rounded-lg p-2 text-xs">
            {JSON.stringify(data.staff_metadata, null, 2)}
          </pre>
        </DisclosureSection>
      )}

      <ActionButtons
        onRerunPhase={onRerunPhase}
        onRunFromHere={onRunFromHere}
        isRunning={isRunning}
      />
    </div>
  )
}
