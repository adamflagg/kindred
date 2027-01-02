import { pairsShown, type PreCheckActions, type ShownPair } from '../../hooks/usePreCheck'
import type {
  ImpossibilityReport,
  ImpossibilityReportItem,
  OpposedAges,
  PendingRequest,
  PreCheckResults,
} from '../../services/solver'
import { isMaterialRequest } from '../../utils/requestBucket'
import { FRIENDLY_REASON_LABELS, REASON_NOTES, type DeadReason } from '../impossibility/reasonHints'
import { warningSentence } from './opposedWords'

const REASONS = [
  'target_not_in_solver',
  'grade_compatibility',
  'pair_no_shared_bunk',
  'cross_session',
  'age_pref_no_eligible_grade',
  'malformed',
] as const satisfies readonly DeadReason[]

export type CheckKey = 'room' | 'pairs' | 'pending' | 'nothing' | DeadReason | 'notes' | 'ages'

/** Every check, always in this order and under these headings. `soon`: how soon to see to it. */
export const PARTS: { key: string; name: string; soon: string; checks: readonly CheckKey[] }[] = [
  { key: 'stops', name: 'Can stop the solver', soon: 'Fix first', checks: ['room'] },
  { key: 'decide', name: 'To decide', soon: 'Best done first', checks: ['pairs', 'pending'] },
  {
    key: 'cant',
    name: "Can't be done",
    soon: 'Ignored by solver',
    checks: ['nothing', ...REASONS],
  },
  { key: 'know', name: 'Good to know', soon: 'No action needed', checks: ['notes', 'ages'] },
]
const CHECKS = PARTS.flatMap(({ checks }) => checks)

const NAMES: Record<Exclude<CheckKey, DeadReason>, string> = {
  room: 'Room in the cabins',
  pairs: 'Together and apart',
  pending: 'Requests still pending',
  nothing: 'Gets nothing they asked for',
  notes: 'Note against the form',
  ages: 'Older and younger kids',
}
const SENTENCES: Record<Exclude<CheckKey, DeadReason>, string> = {
  room: '',
  pairs: 'One answer asks for it, another says no. Pick the one that counts.',
  pending: "Optimize doesn't use them until somebody approves them.",
  nothing: "Every request of the family is one that can't be done.",
  notes: 'Optimize follows the form. Change one only if the note is right.',
  ages: 'One camper asked for both.',
}

/** A request that can't be done, with every reason for it. */
export interface DeadRequest {
  item: ImpossibilityReportItem
  reasons: DeadReason[]
  /** What the server found out for each of them; `item` holds only the first one's. */
  details: Partial<Record<DeadReason, ImpossibilityReportItem['detail']>>
  /** A family request of a camper none of whose family requests can be done. */
  isOfNothing: boolean
}

export const isReason = (key: CheckKey): key is DeadReason => key in REASON_NOTES

/**
 * Every request that can't be done, once. A form against itself is left out, because it stands with the pairs, and so
 * is the age dropdown, which the server leaves out already (Group 65 #1537).
 */
function deadRequests(report: ImpossibilityReport): DeadRequest[] {
  const nothing = new Set((report.mp_campers_entirely_impossible ?? []).map(({ cm_id }) => cm_id))
  const found = new Map<string, DeadRequest>()
  for (const reason of REASONS) {
    for (const item of report.by_reason[reason] ?? []) {
      if (!isMaterialRequest(item)) continue
      const known = found.get(item.request_id)
      if (known) {
        known.reasons.push(reason)
        known.details[reason] = item.detail
      } else
        found.set(item.request_id, {
          item,
          reasons: [reason],
          details: { [reason]: item.detail },
          isOfNothing: item.bucket === 'material_parent' && nothing.has(item.requester.cm_id),
        })
    }
  }
  return [...found.values()]
}

const isNote = ({ source_field }: PendingRequest) =>
  source_field === 'bunking_notes' || source_field === 'internal_notes'

/** How a check came out: it decides the mark on the left. */
export type Outcome = 'ok' | 'stop' | 'short' | 'decide' | 'nothing' | 'cant' | 'know'

export interface Findings {
  /** The server's sentences about the planned cabins. */
  room: string[]
  willStop: boolean
  pairs: ShownPair[]
  notes: ShownPair[]
  pending: PendingRequest[]
  /** Pending, and not from a note: only these wait for somebody. */
  waiting: PendingRequest[]
  dead: DeadRequest[]
  /** One entry a camper, with each of their family requests. */
  nothing: DeadRequest[][]
  ages: OpposedAges[]
  /** Pairs without an answer. */
  open: number
  /** Nothing waits, but an answer given here, or the beds, still get in the way of a good run. */
  isWarned: boolean
  /** The checks that found something, in their order. */
  found: CheckKey[]
  outcome: (key: CheckKey) => Outcome
  count: (key: CheckKey) => number
}

export function readResults(results: PreCheckResults, actions?: PreCheckActions): Findings {
  const settled = actions?.settled ?? []
  const rows = pairsShown(results.opposed_requests?.pairs ?? [], settled)
  const pairs = rows.filter(({ pair }) => pair.to_settle)
  const notes = rows.filter(({ pair }) => !pair.to_settle)
  const room = [...results.errors, ...results.warnings]
  const pending = results.pending_requests ?? []
  const waiting = pending.filter((request) => !isNote(request))
  const dead = deadRequests(results.impossibility_report)
  const nothing = [
    ...Map.groupBy(
      dead.filter(({ isOfNothing }) => isOfNothing),
      ({ item }) => item.requester.cm_id
    ).values(),
  ]
  const ages = results.opposed_requests?.ages ?? []
  const open = pairs.filter(({ done }) => !done).length

  const count = (key: CheckKey): number => {
    switch (key) {
      case 'room':
        return room.length
      case 'pairs':
        return open
      case 'pending':
        return waiting.length
      case 'nothing':
        return nothing.length
      case 'notes':
        return notes.filter(({ done }) => !done).length
      case 'ages':
        return ages.length
      default:
        return dead.filter(({ reasons }) => reasons.includes(key)).length
    }
  }
  /** Something to show, also when all of it is answered. */
  const has = (key: CheckKey) => {
    if (key === 'pairs') return pairs.length > 0
    if (key === 'notes') return notes.length > 0
    return key === 'pending' ? pending.length > 0 : count(key) > 0
  }
  const willStop = results.will_stop ?? results.errors.length > 0
  const outcome = (key: CheckKey): Outcome => {
    if (!has(key)) return 'ok'
    switch (key) {
      case 'room':
        return willStop ? 'stop' : 'short'
      case 'pairs':
        return open > 0 ? 'decide' : 'ok'
      case 'pending':
        return waiting.length > 0 ? 'decide' : 'know'
      case 'nothing':
        return 'nothing'
      case 'notes':
      case 'ages':
        return 'know'
      default:
        return 'cant'
    }
  }
  return {
    room,
    willStop,
    pairs,
    notes,
    pending,
    waiting,
    dead,
    nothing,
    ages,
    open,
    isWarned:
      room.length > 0 || settled.some(({ pair, answer }) => warningSentence(pair, answer) !== null),
    found: CHECKS.filter(has),
    outcome,
    count,
  }
}

/** Where the window opens: the first check that stops the run or waits for somebody, else the first that found something. */
export function firstToSee({ found, outcome }: Findings): CheckKey | null {
  const waits: Outcome[] = ['stop', 'short', 'decide']
  return found.find((key) => waits.includes(outcome(key))) ?? found[0] ?? null
}

/** What stands beside a part's heading: only when something under it was found, and waits or stops where it can. */
export function headingLine(part: (typeof PARTS)[number], findings: Findings): string {
  const came = part.checks.map(findings.outcome)
  const isSaid =
    part.key === 'stops'
      ? came.includes('stop')
      : part.key === 'decide'
        ? came.includes('decide') && !findings.willStop
        : came.some((outcome) => outcome !== 'ok')
  return isSaid ? part.soon : ''
}

/** Notes against notes, or against what a family told us, have no form to follow. */
const isOnlyNotes = (key: CheckKey, { notes }: Findings) =>
  key === 'notes' &&
  notes.some(
    ({ pair }) =>
      pair.code !== 'likely_together' ||
      !pair.sides.some(
        ({ request_type, source_field }) =>
          request_type === 'bunk_with' && source_field === 'bunk_request_form'
      )
  )

export function checkName(key: CheckKey, findings: Findings): string {
  if (isReason(key)) return FRIENDLY_REASON_LABELS[key]
  return isOnlyNotes(key, findings) ? 'Kept apart only by a note' : NAMES[key]
}

export function checkSentence(key: CheckKey, findings: Findings): string {
  if (isReason(key)) return REASON_NOTES[key]
  return isOnlyNotes(key, findings) ? '' : SENTENCES[key]
}

const some = (count: number, one: string, more: string) =>
  `${String(count)} ${count === 1 ? one : more}`

export function windowTitle({ willStop, open, isWarned }: Findings): string {
  if (willStop) return 'Optimize will stop'
  if (open > 0) return `${some(open, 'pair', 'pairs')} to decide`
  return isWarned ? 'Ready to run, with a warning' : 'Ready to run'
}

/** The line under the title: what nobody has to decide, but should know before a run. */
export function windowLine({ willStop, open, nothing, dead, waiting, found }: Findings): string {
  const said = [
    willStop &&
      open > 0 &&
      `There ${open === 1 ? 'is' : 'are'} also ${some(open, 'pair', 'pairs')} to decide`,
    nothing.length > 0 &&
      `${some(nothing.length, 'camper gets', 'campers get')} nothing they asked for`,
    dead.length > 0 && `${some(dead.length, "request can't", "requests can't")} be done`,
    waiting.length > 0 && some(waiting.length, 'request still waits', 'requests still wait'),
  ].filter((words) => words !== false)
  if (said.length > 0) return `${said.join('. ')}.`
  return found.length > 0
    ? 'Nothing is left to decide'
    : `All ${String(CHECKS.length)} checks found nothing`
}
