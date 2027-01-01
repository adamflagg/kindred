/**
 * Utilities for the AllCampers view
 * - Filtering bunks to only summer camp bunks
 * - Handling session dropdown with embedded sessions as independent
 * - Session relationships for AG grouping
 */

import type { BunksResponse, BunkPlansResponse } from '../types/pocketbase-types'
import type { Session } from '../types/app-types'
import { groupOf, type AnalyticsPick } from './analyticsPick'
import { runningOnly } from './cancelled'
import { sortSessionsByDate } from './sessionUtils'
import {
  isSummerCampSession,
  isInDropdown,
  isMainOrEmbedded,
  isQuestSession,
  isAgSession,
  isMainSession,
  isEmbeddedSession,
  isAtCampSession,
  isTeenProgram,
  getSummerWindow,
  isSummerTeenSession,
} from './sessionTypePredicates'

// Export type alias for sessions with type information
export type SessionWithType = Session

/**
 * Filter bunks to only include those linked to summer camp sessions (main, ag, embedded)
 * Excludes family camp bunks like Acorns, Azaleas, etc.
 */
export function filterSummerCampBunks(
  bunks: BunksResponse[],
  bunkPlans: BunkPlansResponse[],
  sessions: Session[]
): BunksResponse[] {
  // Create a set of session IDs that are summer camp sessions
  const summerCampSessionIds = new Set(sessions.filter(isSummerCampSession).map((s) => s.id))

  // Create a set of bunk IDs that are linked to summer camp sessions
  const summerCampBunkIds = new Set(
    bunkPlans.filter((bp) => summerCampSessionIds.has(bp.session)).map((bp) => bp.bunk)
  )

  // Filter bunks to only include those linked to summer camp sessions
  const filteredBunks = bunks.filter((b) => summerCampBunkIds.has(b.id))

  // Sort bunks by name (alphabetically, which puts AG-, B-, G- in correct order)
  return filteredBunks.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Get sessions for the dropdown in AllCampers view
 * - Includes: main, embedded, quest sessions
 * - Includes: scit/tli teen sessions that overlap the summer main-session window
 * - Excludes: AG (grouped with parent), family, training, off-season teen sessions, etc.
 * - Embedded, quest, and teen sessions are independent entries (not grouped with main)
 * - Excludes cancelled sessions, though a cancelled main still bounds the summer window, as in
 *   `useAdminSessions`: pass the season's every session, or a teen program could fall outside it
 */
export function getDropdownSessions(sessions: Session[]): Session[] {
  const window = getSummerWindow(sessions)
  const filtered = runningOnly(sessions).filter(
    (s) => isInDropdown(s) || isSummerTeenSession(s, window)
  )
  return sortSessionsByDate(filtered)
}

/**
 * Get session relationships for filtering campers
 * - AG sessions are grouped with their parent main session (via parent_id)
 * - Embedded sessions are independent (NOT grouped with main)
 * - Main sessions include only themselves and any AG children
 *
 * Returns a Map where:
 * - Key: session ID
 * - Value: array of session IDs that should be included when filtering by this session
 */
export function getSessionRelationshipsForCamperView(
  sessions: SessionWithType[]
): Map<string, string[]> {
  const relationships = new Map<string, string[]>()

  // Create a lookup for sessions by cm_id for finding parents
  const sessionByCmId = new Map<number, SessionWithType>()
  sessions.forEach((s) => sessionByCmId.set(s.cm_id, s))

  // Process each session
  sessions.forEach((session) => {
    if (isAgSession(session)) {
      // AG sessions don't get their own entry - they're grouped with parent
      // But we need to add them to their parent's list
      if (session.parent_id) {
        const parentSession = sessionByCmId.get(session.parent_id)
        if (parentSession) {
          const existing = relationships.get(parentSession.id) ?? [parentSession.id]
          if (!existing.includes(session.id)) {
            existing.push(session.id)
          }
          relationships.set(parentSession.id, existing)
        }
      }
    } else if (isMainSession(session)) {
      // Main sessions include only themselves initially
      // AG children will be added above
      if (!relationships.has(session.id)) {
        relationships.set(session.id, [session.id])
      }
    } else if (isEmbeddedSession(session)) {
      // Embedded sessions are independent - only include themselves
      relationships.set(session.id, [session.id])
    } else if (isQuestSession(session)) {
      // Quest sessions are independent - only include themselves
      relationships.set(session.id, [session.id])
    } else if (isTeenProgram(session)) {
      // Teen sessions are independent - only include themselves
      relationships.set(session.id, [session.id])
    }
  })

  return relationships
}

/**
 * Split an already-filtered dropdown session list into camp sessions
 * (main + embedded) and quest sessions, each sorted by date.
 *
 * Caller is responsible for passing the output of `getDropdownSessions`
 * (i.e. AG and teen sessions are already excluded).
 */
export function splitDropdownSessionsByType(sessions: Session[]): {
  campSessions: Session[]
  questSessions: Session[]
} {
  const campSessions = sortSessionsByDate(sessions.filter(isMainOrEmbedded))
  const questSessions = sortSessionsByDate(sessions.filter(isQuestSession))
  return { campSessions, questSessions }
}

/**
 * The sessions of the list that are picked: those of a group picked whole, and those picked one by one. All-gender
 * sessions are not in the list; `getSessionRelationshipsForCamperView` adds them to their parent's.
 */
export function resolveScopedSessions(pick: AnalyticsPick, dropdownSessions: Session[]): Session[] {
  return dropdownSessions.filter((s) => {
    const group = groupOf(s.session_type)
    return pick.sessions.includes(s.cm_id) || (group !== null && pick.groups.includes(group))
  })
}

/**
 * Return the collective noun for the /campers page header based on which
 * session types are represented in `sessions`.
 *
 * Rules (spec #5 + #10):
 *   - At-camp only (main / embedded / ag)  → "camper" / "campers"
 *   - Quest only                            → "quester" / "questers"
 *   - Teen only (scit / tli)                → "teen" / "teens"
 *   - Mixed two cohorts                     → Oxford "X and Y"
 *   - All three cohorts                     → Oxford "campers, questers, and teens"
 *
 * `count` controls singular vs plural.
 * Only collective count nouns are affected; individual-referring copy
 * ("this camper's…") is NOT changed by this function.
 */
export function getCampersHeadlineNoun(sessions: Session[], count: number): string {
  const plural = count !== 1
  const parts: string[] = []

  if (sessions.some(isAtCampSession)) parts.push(plural ? 'campers' : 'camper')
  if (sessions.some(isQuestSession)) parts.push(plural ? 'questers' : 'quester')
  if (sessions.some(isTeenProgram)) parts.push(plural ? 'teens' : 'teen')

  if (parts.length === 0 || parts[0] === undefined) return plural ? 'campers' : 'camper'
  if (parts.length === 1) return parts[0]
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`
  return `${parts[0]}, ${parts[1]}, and ${parts[2]}`
}
