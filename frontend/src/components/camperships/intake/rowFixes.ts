/**
 * Form intake B4 (owner 2026-12-08: "i agree with the eight recs, yes"): each row's main button is the fix itself,
 * opened in place under the row, and each session in Sessions is a chip that opens the same fix for that session.
 * Tinted chips are where something needs doing (forest: a request to check; amber: no request, or a session to
 * settle; stone: a request left on a session); a plain chip just opens its request. Mark Reviewed stays, small and
 * quiet, for "I looked, nothing needs changing" (the page adds it). Pure.
 */
import type { SessionChipFix } from '../../../kit/SessionChip'
import type { BecameOut, FormIntakeRowOut } from './intakeTypes'
import { tinyName, type SessionIndex } from './intakeModel'
import type { SessionLine } from './sessionsAndTodo'

/** What a fix opens: an editor in the row's detail line ('view' only from a plain chip: the request, to read). */
export type FixKind = 'check' | 'update' | 'add' | 'cancel' | 'reason' | 'session' | 'view'

export interface RowFix {
  readonly kind: FixKind
  /** The button's words, Title Case with "…" (it opens a form). '' for 'view'. */
  readonly label: string
  /** The request the fix works on; '' for Add a Request…. */
  readonly requestId: string
  /** The session it is for (Add a Request… opens with it picked); null when the row's fix covers its sessions. */
  readonly sessionCmId: number | null
  /** Rule 29: the session's tiny name when the row has more than one fix. */
  readonly tag?: string | undefined
}

export const FIX_LABEL: Readonly<Record<Exclude<FixKind, 'view'>, string>> = {
  check: 'Check Request…',
  update: 'Update Amount…',
  add: 'Add a Request…',
  cancel: 'Cancel Request…',
  reason: 'Give a Reason…',
  session: 'Settle Session…',
}

const LIVE: ReadonlySet<BecameOut['status']> = new Set([
  'active',
  'session_unclear',
  'duplicate_pending',
])

const fix = (
  kind: Exclude<FixKind, 'view'>,
  requestId: string,
  sessionCmId: number | null
): RowFix => ({ kind, label: FIX_LABEL[kind], requestId, sessionCmId })

/** The row's main buttons, in the order What to do says them. Empty when there is nothing to do. */
export function rowFixes(row: FormIntakeRowOut, names: SessionIndex): RowFix[] {
  const out: RowFix[] = []
  const reasons = new Set(row.look_reasons ?? [])
  const left = row.left_sessions ?? []
  for (const l of left)
    if ((l.request_id ?? '') !== '')
      out.push(
        fix(
          l.campminder_cancelled === true ? 'reason' : 'cancel',
          l.request_id ?? '',
          l.session_cm_id
        )
      )
  for (const b of row.became ?? []) {
    if (b.origin !== 'registration_ask' || !LIVE.has(b.status) || (b.addition_id ?? '') === '')
      continue
    // A request left on a session is the cancel fix's, above.
    if (left.some((l) => l.session_cm_id === b.session_cm_id)) continue
    const changed =
      b.ask_changed != null && !b.ask_changed.reviewed && reasons.has('registration_ask_changed')
    const fresh = b.reviewed !== true && reasons.has('registration_ask_unreviewed')
    if (changed) out.push(fix('update', b.request_id, b.session_cm_id))
    else if (fresh) out.push(fix('check', b.request_id, b.session_cm_id))
  }
  if (reasons.has('session_unclear'))
    for (const b of row.became ?? [])
      if (b.status === 'session_unclear' && (b.candidate_session_cm_ids ?? []).length > 0)
        out.push(fix('session', b.request_id, null))
  if (row.can_add === true && (row.gap_sessions ?? []).length > 0) out.push(fix('add', '', null))
  if (out.length < 2) return out
  return out.map((f) =>
    f.sessionCmId === null ? f : { ...f, tag: tinyName(f.sessionCmId, names) }
  )
}

export interface ChipFix {
  readonly fix: RowFix
  /** The chip's tint; null for a plain chip (it just opens the request). */
  readonly tint: SessionChipFix | null
}

/** What a session's chip opens, or null when it opens nothing (a family request, a session with nothing to add). */
export function chipFix(
  row: FormIntakeRowOut,
  line: SessionLine,
  names: SessionIndex
): ChipFix | null {
  const sid = line.session_cm_id
  const fixes = rowFixes(row, names)
  const gone = (row.left_sessions ?? []).find((l) => l.session_cm_id === sid)
  if (gone !== undefined) {
    const on = fixes.find(
      (f) => (f.kind === 'cancel' || f.kind === 'reason') && f.sessionCmId === sid
    )
    return on === undefined ? null : { fix: on, tint: 'stone' }
  }
  switch (line.request) {
    case 'request': {
      const on = fixes.find(
        (f) => (f.kind === 'check' || f.kind === 'update') && f.sessionCmId === sid
      )
      if (on !== undefined) return { fix: on, tint: 'ok' }
      return line.requestId === ''
        ? null
        : {
            fix: { kind: 'view', label: '', requestId: line.requestId, sessionCmId: sid },
            tint: null,
          }
    }
    case 'unclear': {
      const on = fixes.find((f) => f.kind === 'session' && f.requestId === line.requestId)
      return on === undefined ? null : { fix: { ...on, sessionCmId: sid }, tint: 'amber' }
    }
    case 'none': {
      const add = fixes.find((f) => f.kind === 'add')
      const gap = (row.gap_sessions ?? []).find((g) => g.session_cm_id === sid)
      // A gap someone marked reviewed (owner 2026-12-08), or one no form of the row's own covers (per camper, owner
      // 2026-12-09: it needs no look), needs nothing done: a plain chip, still Add a Request….
      return add !== undefined && gap !== undefined
        ? {
            fix: { ...add, sessionCmId: sid, tag: undefined },
            tint: gap.reviewed === true || gap.needs_look === false ? null : 'amber',
          }
        : null
    }
    default:
      return null
  }
}
