import type { ScenarioRef } from '../components/weekend/weekendScenario'
import { isAgSession, type SessionChildLike } from './sessionTypePredicates'

/**
 * The scenario's id when it is a scenario of this session, else null: read CampMinder.
 *
 * `ScenarioContext` keeps the last board's scenario open when staff go on to another page, and a scenario holds
 * nobody of another session, so the server would answer "not assigned" for everyone. An all-gender session is a
 * session of its own, but its cabins are in its main session's scenario: name that one as `agParentCmId`.
 */
export function scenarioIdForSession(
  scenario: ScenarioRef | null | undefined,
  sessionCmId: number,
  agParentCmId?: number
): string | null {
  if (!scenario) return null
  const its = scenario.session_cm_id
  return its === sessionCmId || its === agParentCmId ? scenario.id : null
}

/**
 * The main session an all-gender session belongs to; undefined for any other. An embedded session has a `parent_id`
 * too, but its own board and scenarios.
 */
export function agParentCmId(session: SessionChildLike | null | undefined): number | undefined {
  const parent = session?.parent_id ?? 0
  return session && isAgSession(session) && parent > 0 ? parent : undefined
}
