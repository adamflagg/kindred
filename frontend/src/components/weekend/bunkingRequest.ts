/**
 * An adult-weekend guest's Jotform bunking request, graded into the board's
 * mark vocabulary (kindred#2759; owner picks locked in the design lab).
 *
 * ONE Handshake anchor carries the whole state, in the family anchor's own
 * tones (`ANCHOR_CLASS`): solid = a request, muted = submitted with none,
 * dotted = no form yet. Only the solid one glows. An amber corner dot means
 * the request changed across filings. "Coming with" is its own muted circle,
 * one per tick, flushed into a capsule — icon set A — and never glows.
 *
 * Everything that DECIDES (normalisation, the change rule, whether it
 * changed) is server-side (`api/services/jotform_bunking.py`); this module
 * only draws the payload.
 */
import { campDayOfEastern, formatShortDate } from '../../kit/dates'
import { Handshake, Heart, House, UserRound, UsersRound, type LucideIcon } from 'lucide-react'

import type { BunkingRequest, ComingWith } from '../../types/lodging'
import type { MarkRunSpec } from './markSpec'
import { ANCHOR_CLASS } from './shareMarks'

type RequestState = BunkingRequest['state']

export const BUNKING_ANCHOR_CLASS: Record<RequestState, string> = {
  request: ANCHOR_CLASS.yes,
  none: ANCHOR_CLASS.no,
  no_form: ANCHOR_CLASS.unanswered,
}

export const BUNKING_ANCHOR_LABEL: Record<RequestState, string> = {
  request: 'Has a bunking request',
  none: 'Submitted, no bunking request',
  no_form: 'No Jotform yet',
}

/** Icon set A (owner pick, 2026-09-24). */
export const COMING_WITH_ICON: Record<ComingWith, LucideIcon> = {
  solo: UserRound,
  family: House,
  friends: UsersRound,
  partner: Heart,
}

const COMING_WITH_PHRASE: Record<ComingWith, string> = {
  solo: 'solo',
  family: 'with family',
  friends: 'with friends',
  partner: 'with a partner',
}

/** Muted — context, never an ask. The anchor's own `no` tone. */
export const COMING_WITH_CLASS = ANCHOR_CLASS.no

export function comingWithLabel(tokens: readonly ComingWith[]): string {
  return `Coming ${tokens.map((token) => COMING_WITH_PHRASE[token]).join(' + ')}`
}

/**
 * The card's "changed" signal. Reads the server's `changed` flag (P15), which
 * compares EVERY consecutive pair of filings — NOT `change.kind`, which is the
 * net first-vs-latest markup: a request that moved and moved back
 * (A → A+B → A) has changed, though its net markup is all keep.
 */
export function requestChanged(request: BunkingRequest): boolean {
  return request.changed === true
}

/**
 * "Aug 31" from Jotform's "YYYY-MM-DD HH:MM:SS", on its day at camp. Jotform writes the time on an
 * Eastern clock and names no zone (measured on our filings, 2026-12-22), so one after 9pm at camp
 * carries the next day's date.
 */
export function shortDate(stamp: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(stamp)) return stamp
  return formatShortDate(campDayOfEastern(stamp))
}

export function changeCaption(request: BunkingRequest): string {
  const change = request.change
  if (!change) return ''
  const span = `${shortDate(change.from_date ?? '')} → ${shortDate(change.to_date ?? '')}`
  if (change.kind === 'identical') {
    // The server puts the blank filing and the one that asked again in
    // `versions` when the request was withdrawn in between (kindred#2828).
    return (change.versions ?? []).length > 0
      ? `Withdrawn, then asked again · ${span}`
      : `Filed ${String(change.count ?? 0)} times · identical`
  }
  return `Changed · ${span}`
}

/** Whose answer it is, where one write-in holds several people's forms. */
export function filerName(name: string | undefined): string {
  return name?.trim() ? name : 'No name on the form'
}

function withChange(text: string, request: BunkingRequest): string {
  if (!requestChanged(request)) return text
  return `${text} · Changed across ${String((request.versions ?? []).length)} submissions`
}

/**
 * What the anchor says. A write-in for several people gets one line for each who asked, or whose request
 * changed, by name (owner, 2026-12-26): their forms are separate requests, not one person's change.
 */
function anchorTooltip(request: BunkingRequest): string | string[] {
  const people = request.people ?? []
  if (people.length > 0) {
    return [
      request.state === 'request' ? 'Bunking requests' : BUNKING_ANCHOR_LABEL[request.state],
      ...people
        .filter(({ request: own }) => own.state === 'request' || requestChanged(own))
        .map(({ name, request: own }) => {
          const asked = own.state === 'request' ? (own.current_text ?? '') : 'no request'
          return withChange(`${filerName(name)}: ${asked}`, own)
        }),
    ]
  }
  return withChange(
    request.state === 'request'
      ? `Bunking request: ${request.current_text ?? ''}`
      : BUNKING_ANCHOR_LABEL[request.state],
    request
  )
}

/** What a "coming with" icon says: on a write-in for several people, also who ticked it, by name. */
function comingWithTooltip(token: ComingWith, request: BunkingRequest): string {
  const names = (request.people ?? [])
    .filter(({ request: own }) => own.coming_with?.includes(token))
    .map(({ name }) => filerName(name))
  const label = comingWithLabel([token])
  return names.length > 0 ? `${label}: ${names.join(', ')}` : label
}

export function resolveBunkingRequestRuns(request: BunkingRequest): MarkRunSpec[] {
  const state = request.state
  const runs: MarkRunSpec[] = [
    {
      key: 'bunking-anchor',
      // Only a non-empty request glows; muted and dotted never do.
      hot: state === 'request',
      dotTestId: requestChanged(request) ? 'bunking-request-changed-dot' : undefined,
      marks: [
        {
          key: 'anchor',
          Icon: Handshake,
          className: BUNKING_ANCHOR_CLASS[state],
          tooltip: anchorTooltip(request),
          ariaLabel: `Jotform: ${BUNKING_ANCHOR_LABEL[state]}`,
        },
      ],
    },
  ]
  const tokens = request.coming_with ?? []
  if (tokens.length > 0) {
    runs.push({
      key: 'coming-with',
      hot: false,
      testId: 'coming-with-capsule',
      marks: tokens.map((token) => ({
        key: token,
        Icon: COMING_WITH_ICON[token],
        className: COMING_WITH_CLASS,
        tooltip: comingWithTooltip(token, request),
        ariaLabel: comingWithLabel([token]),
      })),
    })
  }
  return runs
}

export interface WordOp {
  op: 'same' | 'add' | 'del'
  text: string
}

/** Word-level LCS diff for the prose fallback's highlight (display only). */
export function wordDiff(before: string, after: string): WordOp[] {
  const a = before.split(/\s+/).filter(Boolean)
  const b = after.split(/\s+/).filter(Boolean)
  const key = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0)
  )
  for (let i = a.length - 1; i >= 0; i--) {
    const row = lcs[i] as number[]
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] =
        key(a[i] ?? '') === key(b[j] ?? '')
          ? (lcs[i + 1]?.[j + 1] ?? 0) + 1
          : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const ops: WordOp[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (key(a[i] ?? '') === key(b[j] ?? '')) {
      ops.push({ op: 'same', text: b[j] ?? '' })
      i++
      j++
    } else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) {
      ops.push({ op: 'del', text: a[i] ?? '' })
      i++
    } else {
      ops.push({ op: 'add', text: b[j] ?? '' })
      j++
    }
  }
  while (i < a.length) ops.push({ op: 'del', text: a[i++] ?? '' })
  while (j < b.length) ops.push({ op: 'add', text: b[j++] ?? '' })
  return ops
}

/**
 * A push/compare write-in row's linked request, or null. ADULT WEEKENDS ONLY,
 * read from the weekend's own `session_type`: a Family Camp surface draws
 * nothing, whatever a row carries.
 */
export function linkedRequest(
  row: { bunking_request?: BunkingRequest | null | undefined },
  isAdult: boolean
): BunkingRequest | null {
  return isAdult ? (row.bunking_request ?? null) : null
}
