/**
 * PipelineDetailPanel - Routes the selected granular stage to its detail panel.
 *
 * Stages that share a parent phase (e.g., staff_detect + na_strip → PrePhase1Detail)
 * render the same panel. The four Finalization stages each get their own panel.
 */

import type { TraceData, PipelineStage, PipelinePhase } from './types'
import { STAGE_TO_PHASE } from './types'
import { PrePhase1Detail } from './panels/PrePhase1Detail'
import { Phase1Detail } from './panels/Phase1Detail'
import { ValidationDetail } from './panels/ValidationDetail'
import { Phase2Detail } from './panels/Phase2Detail'
import { HistoricalDetail } from './panels/HistoricalDetail'
import { Phase3Detail } from './panels/Phase3Detail'
import { BatchSignalsDetail } from './panels/BatchSignalsDetail'
import { ConflictDetail } from './panels/ConflictDetail'
import { DispositionDetail } from './panels/DispositionDetail'
import { DedupDetail } from './panels/DedupDetail'
import { Card } from '../../kit/CardSurface'

/**
 * Traces saved before 2026-12-22 can miss a name in phases 2 and 3; the name is in phase 1, but the filters between
 * them drop and reorder requests. So a name is borrowed only when both lists hold the same number of requests and
 * every name that was recorded sits at its phase 1 position. Otherwise the tab says "unnamed", never a wrong name.
 * A request that names nobody (an age preference) is called by its kind, on its tab alone.
 */
function withNames<T extends { target_name: string }>(
  items: T[],
  traceData: TraceData
): Array<T & { tab_label?: string }> {
  const parsed = traceData.phase1_parse.parsed_intents
  const linedUp =
    parsed.length === items.length &&
    items.every((item, idx) => !item.target_name || item.target_name === parsed[idx]?.target_name)
  if (!linedUp) return items
  return items.map((item, idx) => {
    const intent = parsed[idx]
    if (item.target_name || !intent) return item
    if (intent.target_name) return { ...item, target_name: intent.target_name }
    const kind = intent.request_type.replace(/_/g, ' ').toLowerCase()
    return { ...item, tab_label: kind.charAt(0).toUpperCase() + kind.slice(1) }
  })
}

interface PipelineDetailPanelProps {
  selectedStage: PipelineStage
  traceData: TraceData
  activeIntentIndex: number
  onTabChange: (idx: number) => void
  onRerunPhase: (phase: PipelinePhase) => void
  onRunFromHere: (phase: PipelinePhase) => void
  isRunning?: boolean
}

export function PipelineDetailPanel({
  selectedStage,
  traceData,
  activeIntentIndex,
  onTabChange,
  onRerunPhase,
  onRunFromHere,
  isRunning,
}: PipelineDetailPanelProps) {
  const parentPhase = STAGE_TO_PHASE[selectedStage]

  const sharedProps = {
    onRerunPhase: () => onRerunPhase(parentPhase),
    onRunFromHere: () => onRunFromHere(parentPhase),
    ...(isRunning !== undefined ? { isRunning } : {}),
  }

  function renderPanel() {
    switch (selectedStage) {
      // Pre-Processing — both stages use PrePhase1Detail
      case 'staff_detect':
      case 'na_strip':
        return <PrePhase1Detail data={traceData.pre_phase1} {...sharedProps} />

      // AI Parse
      case 'phase1_parse':
        return <Phase1Detail data={traceData.phase1_parse} {...sharedProps} />

      // Validation — all three sub-stages use ValidationDetail
      case 'type_validation':
      case 'temporal_filter':
      case 'source_text_validation':
        return <ValidationDetail data={traceData.validation} {...sharedProps} />

      // Resolution
      case 'phase2_resolve':
        return (
          <Phase2Detail
            data={withNames(traceData.phase2_resolution, traceData)}
            activeTab={activeIntentIndex}
            onTabChange={onTabChange}
            {...sharedProps}
          />
        )
      case 'historical':
        return <HistoricalDetail data={traceData.historical_verification} {...sharedProps} />
      case 'phase3_disambig':
        return (
          <Phase3Detail
            data={withNames(traceData.phase3_disambiguation, traceData)}
            activeTab={activeIntentIndex}
            onTabChange={onTabChange}
            {...sharedProps}
          />
        )

      // Finalization — each gets its own panel
      case 'batch_signals':
        return (
          <BatchSignalsDetail
            data={traceData.batch_signals}
            disposition={traceData.disposition}
            {...sharedProps}
          />
        )
      case 'conflict_detect':
        return <ConflictDetail data={traceData.conflict_detection} {...sharedProps} />
      case 'disposition':
        return <DispositionDetail data={traceData.disposition} {...sharedProps} />
      case 'dedup_save':
        return (
          <DedupDetail
            data={traceData.dedup_save}
            disposition={traceData.disposition}
            {...sharedProps}
          />
        )

      default:
        return null
    }
  }

  return <Card pad="6">{renderPanel()}</Card>
}
