/**
 * Phase3Detail - Detail panel for Phase 3 (AI Disambiguation).
 *
 * Input:   Ambiguous candidates from Phase 2 that couldn't be resolved locally
 * Action:  AI picks the best match from the candidate list
 * Output:  Selected match, confidence before/after, AI reasoning
 */

import type { Phase3IntentTrace } from '../types'
import { ActionButtons } from './ActionButtons'
import { Badge } from './DataRow'
import { KeyValueRow, KeyValueGroup } from '../../../kit/KeyValue'
import { DisclosureSection } from '../../../kit/Disclosure'
import { IntentTabs } from './IntentTabs'
import { PhaseHeader } from './PhaseHeader'
import { StateLine } from '../../../kit/States'

interface Phase3DetailProps {
  data: Phase3IntentTrace[]
  activeTab: number
  onTabChange: (idx: number) => void
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean | undefined
}

function resultColor(result: string): 'green' | 'amber' | 'red' | 'gray' {
  switch (result) {
    case 'resolved':
      return 'green'
    case 'still_ambiguous':
      return 'amber'
    case 'no_match':
      return 'red'
    case 'invalid_ai_output':
      return 'amber'
    default:
      return 'gray'
  }
}

function IntentPanel({ intent }: { intent: Phase3IntentTrace }) {
  return (
    <div className="space-y-4">
      {/* INPUT */}
      <KeyValueGroup label="Input">
        <KeyValueRow variant="debug" label="Target">
          {intent.target_name || <em className="text-muted-foreground">unnamed</em>}
        </KeyValueRow>
        <KeyValueRow variant="debug" label="Candidates Sent">
          {String(intent.candidates_sent.length)}
        </KeyValueRow>
      </KeyValueGroup>

      {/* ACTION */}
      <KeyValueGroup label="Action">
        <KeyValueRow variant="debug" label="AI Ran">
          {<Badge label={intent.ran ? 'Yes' : 'Skipped'} color={intent.ran ? 'green' : 'gray'} />}
        </KeyValueRow>
        {intent.ran && intent.ai_selection !== null && (
          <KeyValueRow variant="debug" label="AI Selection" mono>
            {String(intent.ai_selection)}
          </KeyValueRow>
        )}
        {intent.ran && intent.ai_reasoning && (
          <div className="bg-muted rounded-lg p-3">
            <p className="text-muted-foreground mb-1 text-xs font-semibold">AI Reasoning</p>
            <p className="text-foreground text-sm">{intent.ai_reasoning}</p>
          </div>
        )}
        {intent.ran && intent.ai_reasoning_summary && (
          <KeyValueRow variant="debug" label="AI Summary">
            {intent.ai_reasoning_summary}
          </KeyValueRow>
        )}
      </KeyValueGroup>

      {/* OUTPUT */}
      <KeyValueGroup label="Output">
        <div className="flex flex-wrap gap-2">
          <Badge label={intent.result} color={resultColor(intent.result)} />
          {intent.reranked && <Badge label="Reranked" color="blue" />}
          {intent.no_match_signal && <Badge label="No Match" color="red" />}
        </div>
        {intent.ran && (
          <div className="bg-muted rounded-lg p-3">
            <KeyValueRow variant="debug" label="Confidence Before">
              {intent.confidence_before !== null ? String(intent.confidence_before) : '—'}
            </KeyValueRow>
            {intent.ai_confidence != null && (
              <KeyValueRow variant="debug" label="AI Confidence">
                {String(intent.ai_confidence)}
              </KeyValueRow>
            )}
            <KeyValueRow variant="debug" label="Confidence After">
              {intent.confidence_after !== null ? String(intent.confidence_after) : '—'}
            </KeyValueRow>
            {intent.jw_score != null && (
              <KeyValueRow variant="debug" label="JW Score">
                {String(intent.jw_score)}
              </KeyValueRow>
            )}
          </div>
        )}
      </KeyValueGroup>

      {/* ADDITIONAL DATA */}
      {intent.ran && (
        <>
          <DisclosureSection title={`Candidates Sent (${intent.candidates_sent.length})`}>
            {intent.candidates_sent.length === 0 ? (
              <StateLine tone="mutedXs">No candidates</StateLine>
            ) : (
              <div className="space-y-2">
                {intent.candidates_sent.map((c, idx) => {
                  const cmId = c['person_cm_id'] as number
                  const name = c['name'] as string
                  const grade = c['grade'] as number | undefined
                  const aiConf =
                    typeof c['ai_confidence'] === 'number' ? c['ai_confidence'] : undefined
                  const isSelected = cmId === intent.ai_selection
                  return (
                    <div
                      key={idx}
                      className={`rounded border p-2 text-xs ${isSelected ? 'border-blue-300 bg-blue-50 dark:border-blue-700 dark:bg-blue-900/20' : 'border-border'}`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-foreground font-medium">{name}</span>
                        <span className="text-muted-foreground">#{cmId}</span>
                        {isSelected && <Badge label="Selected" color="blue" />}
                      </div>
                      <div className="text-muted-foreground mt-1 flex flex-wrap gap-2">
                        {grade != null && <span>Grade: {grade}</span>}
                        {aiConf != null && <span>AI: {aiConf.toFixed(2)}</span>}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </DisclosureSection>

          {Object.keys(intent.ai_context).length > 0 && (
            <DisclosureSection title="AI Context">
              <pre className="text-foreground max-h-48 overflow-auto text-xs">
                {JSON.stringify(intent.ai_context, null, 2)}
              </pre>
            </DisclosureSection>
          )}
        </>
      )}
    </div>
  )
}

export function Phase3Detail({
  data,
  activeTab,
  onTabChange,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: Phase3DetailProps) {
  const ranCount = data.filter((i) => i.ran).length
  const resolvedCount = data.filter((i) => i.result === 'resolved').length

  let phaseStatus: 'not_run' | 'skipped' | 'ran'
  let phaseStatusLabel: string
  if (data.length === 0) {
    phaseStatus = 'not_run'
    phaseStatusLabel = 'not run'
  } else if (ranCount === 0) {
    phaseStatus = 'skipped'
    phaseStatusLabel = 'skipped'
  } else {
    phaseStatus = 'ran'
    phaseStatusLabel = `${ranCount} ran`
  }

  return (
    <div className="space-y-5">
      <PhaseHeader
        phase="phase3"
        status={phaseStatus}
        statusLabel={phaseStatusLabel}
        metrics={
          data.length > 0 && ranCount > 0 ? (
            <>
              <KeyValueRow variant="debug" label="Intents">
                {String(data.length)}
              </KeyValueRow>
              <KeyValueRow
                variant="debug"
                label="Matched"
              >{`${resolvedCount}/${ranCount}`}</KeyValueRow>
            </>
          ) : null
        }
      />

      {data.length === 0 ? (
        <StateLine tone="mutedSmItalic">No disambiguation data.</StateLine>
      ) : (
        <>
          <IntentTabs items={data} activeTab={activeTab} onTabChange={onTabChange} />
          {data[activeTab] != null && <IntentPanel intent={data[activeTab]} />}
        </>
      )}

      <ActionButtons
        onRerunPhase={onRerunPhase}
        onRunFromHere={onRunFromHere}
        isRunning={isRunning}
      />
    </div>
  )
}
