import { formatGradeOrdinal } from '../../utils/gradeUtils'
import type { DeadReason } from '../impossibility/reasonHints'
import type { DeadRequest } from './checks'
import { firstName, flat } from './opposedWords'

/** What one request asks for. `friend` is a button when they are on the board; `about` is their sex and grade. */
export interface Asked {
  lead: string
  friend: string
  about: string
  wrote: string
}

const isFromNote = (source: string | null | undefined) =>
  source === 'bunking_notes' || source === 'internal_notes'

export function askedWords({ item }: DeadRequest): Asked {
  const byNote = isFromNote(item.source_field)
  const direction = item.detail['direction'] as string | undefined
  if (direction)
    return {
      lead: byNote ? `a note says ${direction} kids` : `asked for ${direction} kids`,
      friend: '',
      about: '',
      wrote: '',
    }
  if (item.reason_code === 'malformed')
    return {
      lead: item.wrote ? 'wrote' : '',
      friend: '',
      about: '',
      wrote: item.wrote ? `“${flat(item.wrote)}”` : '',
    }
  const friend = item.requestee
  const asked = item.request_type === 'not_bunk_with' ? 'asked not to be with' : 'asked for'
  return {
    lead: byNote ? (asked === 'asked for' ? 'a note asks for' : 'a note says not with') : asked,
    friend: friend?.name ?? (item.requested_name || 'a friend'),
    about: friend ? `(${friend.gender}) ${formatGradeOrdinal(friend.grade)}` : '',
    wrote: '',
  }
}

/** The friend's first name, where one is known. */
export const friendOf = ({ item }: DeadRequest) =>
  firstName(item.requestee?.name ?? item.requested_name ?? '')

const sex = (gender: string | undefined) => (gender === 'F' ? 'girl' : 'boy')

/** The fact that stands in the way, for one reason. `boardCmId` tells the all-gender session from the board's own. */
function fact(request: DeadRequest, reason: DeadReason, boardCmId: number): string {
  const { requester, requestee } = request.item
  const detail = request.details[reason] ?? {}
  switch (reason) {
    case 'grade_compatibility':
      return requestee && requester.grade !== undefined
        ? `${String(Math.abs(requester.grade - requestee.grade))} grades apart`
        : ''
    case 'pair_no_shared_bunk':
      // The same rule also finds two girls where no girls' cabin is planned.
      return requester.gender === requestee?.gender
        ? `no ${sex(requester.gender)}s' cabin is planned`
        : `a ${sex(requester.gender)} and a ${sex(requestee?.gender)}`
    case 'cross_session': {
      const isHome = (key: string) => detail[key] === boardCmId
      if (isHome('requestee_session')) return `${firstName(requester.name ?? '')} is in all-gender`
      return isHome('requester_session')
        ? `${friendOf(request)} is in all-gender`
        : 'they are in two all-gender groups'
    }
    case 'age_pref_no_eligible_grade':
      // Without the grades of the others there are no others of their own sex at all.
      if (detail['pool_max_grade'] === undefined) return `no other ${sex(requester.gender)}s here`
      return `${formatGradeOrdinal(requester.grade)} is the ${detail['direction'] === 'younger' ? 'lowest' : 'highest'} grade here`
    case 'target_not_in_solver':
      return 'not in this session'
    case 'malformed':
      return 'no camper named'
  }
}

/** Why it can't be. Under one reason's own name that reason is left out where the name says it already. */
export function whyNot(request: DeadRequest, only: DeadReason | null, boardCmId: number): string {
  if (only === 'target_not_in_solver' || only === 'malformed') return ''
  return (only ? [only] : request.reasons)
    .map((reason) => fact(request, reason, boardCmId))
    .filter(Boolean)
    .join(', ')
}
