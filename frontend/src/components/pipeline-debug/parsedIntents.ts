import type { ParsedIntentTrace, TraceData } from './types'

/**
 * True when a later phase's list is phase 1's list, request for request. A filter between the phases can
 * drop a request and move the rest up, so position means nothing unless the lengths match and every name
 * that was recorded sits at its phase 1 position.
 */
export function linesUpWithParsed(
  items: ReadonlyArray<{ target_name: string }>,
  parsed: readonly ParsedIntentTrace[]
): boolean {
  return (
    parsed.length === items.length &&
    items.every((item, idx) => !item.target_name || item.target_name === parsed[idx]?.target_name)
  )
}

/**
 * What phase 1 parsed for the request on tab `idx`: by position when the lists line up, else by the tab's
 * name when only one parsed request has it. Undefined rather than another request's words.
 */
export function parsedIntentForTab(
  traceData: TraceData,
  idx: number
): ParsedIntentTrace | undefined {
  const parsed = traceData.phase1_parse.parsed_intents
  const tabs = traceData.phase2_resolution
  if (tabs.length === 0 || linesUpWithParsed(tabs, parsed)) return parsed[idx] ?? parsed[0]
  const name = (tabs[idx] ?? tabs[0])?.target_name
  const named = name ? parsed.filter((intent) => intent.target_name === name) : []
  return named.length === 1 ? named[0] : undefined
}
