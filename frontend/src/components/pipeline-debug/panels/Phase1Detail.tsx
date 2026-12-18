/**
 * Phase1Detail - Detail panel for Phase 1 (AI Parse).
 *
 * Input:   Cleaned text from pre-phase1 + source field
 * Action:  AI parsing — extracts person names and request types from free text
 * Output:  Parsed intents (target names, types, confidence, keywords, reasoning)
 */

import type { Phase1Trace } from '../types'
import { ActionButtons } from './ActionButtons'
import { Badge } from './DataRow'
import { KeyValueRow, KeyValueGroup } from '../../../kit/KeyValue'
import { PhaseHeader } from './PhaseHeader'
import { DisclosureSection } from '../../../kit/Disclosure'
import { confidenceColor } from './panelUtils'
import { StateLine } from '../../../kit/States'

interface Phase1DetailProps {
  data: Phase1Trace
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean | undefined
}

export function Phase1Detail({ data, onRerunPhase, onRunFromHere, isRunning }: Phase1DetailProps) {
  let status: 'not_run' | 'ran' | 'error'
  let statusLabel: string
  if (!data.ran) {
    status = 'not_run'
    statusLabel = 'skipped'
  } else if (data.is_valid) {
    status = 'ran'
    statusLabel = 'valid'
  } else {
    status = 'error'
    statusLabel = 'invalid'
  }

  return (
    <div className="space-y-5">
      <PhaseHeader
        phase="phase1"
        status={status}
        statusLabel={statusLabel}
        metrics={
          data.ran ? (
            <>
              <KeyValueRow variant="debug" label="Intents">
                {String(data.parsed_intents.length)}
              </KeyValueRow>
              {data.token_count != null && (
                <KeyValueRow variant="debug" label="Tokens">
                  {String(data.token_count)}
                </KeyValueRow>
              )}
              {data.processing_time_ms != null && (
                <KeyValueRow
                  variant="debug"
                  label="Time"
                >{`${data.processing_time_ms}ms`}</KeyValueRow>
              )}
            </>
          ) : null
        }
      />

      {data.error_message && (
        <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
          {data.error_message}
        </div>
      )}

      {/* INPUT */}
      <KeyValueGroup label="Input">
        <KeyValueRow variant="debug" label="Source Field" mono>
          {data.parse_request['field_name'] ? String(data.parse_request['field_name']) : '—'}
        </KeyValueRow>
        {data.sanitization.is_suspicious && (
          <div className="rounded-lg bg-amber-50 p-3 dark:bg-amber-950/30">
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
              ⚠ Suspicious input detected
            </p>
            <KeyValueRow variant="debug" label="Risk Level">
              {data.sanitization.risk_level ?? 'unknown'}
            </KeyValueRow>
            <KeyValueRow variant="debug" label="Confidence Penalty">
              {String(data.sanitization.confidence_penalty)}
            </KeyValueRow>
          </div>
        )}
      </KeyValueGroup>

      {/* ACTION */}
      <KeyValueGroup label="Action">
        <KeyValueRow variant="debug" label="AI Ran">
          {<Badge label={data.ran ? 'Yes' : 'No'} color={data.ran ? 'green' : 'gray'} />}
        </KeyValueRow>
        {data.ai_reasoning_summary && (
          <KeyValueRow variant="debug" label="AI Summary">
            {data.ai_reasoning_summary}
          </KeyValueRow>
        )}
      </KeyValueGroup>

      {/* OUTPUT */}
      <KeyValueGroup label="Output">
        {data.parsed_intents.length === 0 ? (
          <StateLine tone="mutedSmItalic">No intents parsed</StateLine>
        ) : (
          data.parsed_intents.map((intent, idx) => (
            <div key={idx} className="border-border rounded-lg border p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-foreground text-sm font-semibold">
                  {intent.target_name || (
                    <em className="text-muted-foreground font-normal">unnamed</em>
                  )}
                </span>
                <Badge label={intent.request_type} color="blue" />
                <Badge
                  label={String(intent.confidence)}
                  color={confidenceColor(intent.confidence)}
                />
                {intent.needs_clarification && <Badge label="needs clarification" color="amber" />}
              </div>
              <div className="space-y-1 text-sm">
                {intent.keywords_found.length > 0 && (
                  <KeyValueRow variant="debug" label="Keywords">
                    {intent.keywords_found.join(', ')}
                  </KeyValueRow>
                )}
                {intent.reasoning && (
                  <KeyValueRow variant="debug" label="Reasoning">
                    {intent.reasoning}
                  </KeyValueRow>
                )}
                {intent.ai_reasoning_summary && (
                  <KeyValueRow variant="debug" label="AI Reasoning">
                    {intent.ai_reasoning_summary}
                  </KeyValueRow>
                )}
                {intent.parse_notes && (
                  <KeyValueRow variant="debug" label="Notes">
                    {intent.parse_notes}
                  </KeyValueRow>
                )}
                {intent.temporal_info && (
                  <>
                    <KeyValueRow variant="debug" label="Temporal">
                      {intent.temporal_info.is_superseded ? 'Superseded' : 'Active'}
                    </KeyValueRow>
                    {intent.temporal_info.date && (
                      <KeyValueRow variant="debug" label="Date">
                        {intent.temporal_info.date}
                      </KeyValueRow>
                    )}
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </KeyValueGroup>

      {/* ADDITIONAL DATA */}
      <DisclosureSection title="Raw AI Response">
        <pre className="bg-muted text-muted-foreground max-h-64 overflow-auto rounded-lg p-3 text-xs">
          {JSON.stringify(data.ai_raw_response, null, 2)}
        </pre>
      </DisclosureSection>

      <ActionButtons
        onRerunPhase={onRerunPhase}
        onRunFromHere={onRunFromHere}
        isRunning={isRunning}
      />
    </div>
  )
}
