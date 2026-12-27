/**
 * Resolving which scenario a weekend is being read in.
 *
 * `ScenarioContext` keeps a selection per session and season, but shows the one
 * for `currentSessionId`, a single slot a page sets after its first draw. So the
 * selection has to be checked against the weekend on screen before it is used,
 * not merely read.
 */

/** The minimum a caller needs to know about a selection. */
export interface ScenarioRef {
  id: string
  session_cm_id: number
}

/**
 * The scenario id to read this weekend with; `''` means the CampMinder mirror.
 *
 * A scenario belonging to a DIFFERENT session resolves to the mirror rather
 * than being passed through. Navigating between two weekends leaves the
 * previous weekend's selection in context for a render, and summer's session
 * view sets the same slot — so without this check a weekend could be read
 * against a scenario that has nothing to do with it. The server would not
 * catch it: `scenario` is a free-text id, and a scenario with no placements
 * for this weekend reads as a legitimately empty plan.
 */
export function scenarioForWeekend(
  currentScenario: ScenarioRef | null,
  sessionCmId: number | null
): string {
  if (currentScenario === null || sessionCmId === null) return ''
  return currentScenario.session_cm_id === sessionCmId ? currentScenario.id : ''
}
