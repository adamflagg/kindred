/**
 * Which summer campers one cabin can hold together. A friend group that breaks this makes the solver place nobody, so
 * the panel warns with it, and every way of making or growing a group refuses with it.
 */
import type { Camper } from '../types/app-types'
import { normalizeGender } from './genderUtils'
import { isAgSession } from './sessionTypePredicates'

/** What a cabin sleeps. The solver places nobody when a group is larger than that. */
export const MAX_GROUP_SIZE = 12

interface MateSession {
  cm_id: number
  name: string
  session_type: string
}

export interface GroupMate {
  gender: 'M' | 'F' | 'NB'
  /** Undefined when the record came without it: it then counts as no session at all, not as another one. */
  session: MateSession | undefined
}

interface EnrolmentRow {
  expand?: { attendee?: { status_id?: number | null; retired_at?: string | null } }
}

/** A saved member's row. Gender is on the person, in CampMinder's codes: attendees has none. */
export interface GroupMemberRow {
  expand?: {
    attendee?: {
      expand?: { person?: { gender?: string }; session?: Partial<MateSession> }
    }
  }
}

/**
 * Whether a saved member is shown and counted. One who cancelled, or is gone from CampMinder, is left out everywhere,
 * as on the board and in the solver. Their row is never deleted: if they enroll again they are back in the group.
 */
export function needsBed({ expand }: EnrolmentRow): boolean {
  const { status_id: status, retired_at: retiredAt } = expand?.attendee ?? {}
  return (status ?? 2) === 2 && !retiredAt
}

export function memberAsMate(member: GroupMemberRow): GroupMate {
  const { person, session } = member.expand?.attendee?.expand ?? {}
  return {
    gender: normalizeGender(person?.gender ?? ''),
    session: session as MateSession | undefined,
  }
}

export function camperAsMate(camper: Camper): GroupMate {
  const { gender, session_cm_id: cmId } = camper
  const unnamed = cmId ? { cm_id: cmId, name: `Session ${cmId}`, session_type: 'main' } : undefined
  return { gender, session: camper.expand?.session ?? unnamed }
}

/** What keeps these campers out of one cabin, in words for staff. Empty when nothing does. */
export function groupProblems(mates: GroupMate[]): string[] {
  const problems: string[] = []
  const sessions = new Map(
    mates.flatMap(({ session }) => (session ? [[session.cm_id, session] as const] : []))
  )
  if (sessions.size > 1) {
    problems.push(`Cross-session: ${[...sessions.values()].map((s) => s.name).join(', ')}`)
  }

  // All-gender cabins take anyone. Elsewhere a non-binary camper may join either side.
  const genders = new Set(mates.map((mate) => mate.gender))
  if (genders.has('M') && genders.has('F') && ![...sessions.values()].some(isAgSession)) {
    problems.push('Cross-gender: Cannot group M and F campers together')
  }
  return problems
}
