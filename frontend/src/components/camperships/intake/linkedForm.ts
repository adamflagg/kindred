/**
 * An adult aid form that is already linked to a person (owner 2026-12-23): which of a row's forms staff can link to
 * someone else or ignore, and what the opened row's panel, the two editors and the toolbar say becomes of the request
 * the form made. Pure; the outcome is the server's own (`request.if_unlinked`), so the screen never promises one the
 * rebuild won't make.
 */
import type { FormEffect, RowForm } from './adultFormModel'
import { campDayOf, tinyName, type SessionIndex } from './intakeModel'
import type { FormResponseOut } from './intakeTypes'

/** Whose row the form is on, and the sessions the words name. */
export interface Holder {
  readonly name: string
  readonly names: SessionIndex
}

/** One linked form of an opened row, and what staff can do to it. */
export interface FormFix {
  readonly response: FormResponseOut
  readonly link: boolean
  readonly ignore: boolean
  /** The day it was sent, when the panel shows two responses: it says which one the buttons are for. */
  readonly sent: string
}

const isLinked = (r: FormResponseOut) => r.match_status === 'auto' || r.match_status === 'staff'

/**
 * The forms a panel's buttons work on. A request flagged for a second response is drawn on the one it was decided on,
 * but the second is usually the linked one (the hourly read marks the first replaced), so it takes the buttons. One
 * deleted in Google makes no request for anyone, so it can only be ignored, and only while that changes its request:
 * after a decision nothing does.
 */
export function formFixes(form: RowForm): readonly FormFix[] {
  const shown = form.flagged === null ? [form.response] : [form.response, form.flagged]
  return shown.filter(isLinked).flatMap((response): FormFix[] => {
    const sent = shown.length > 1 && response.submitted_at ? campDayOf(response.submitted_at) : ''
    if (response.form_status !== 'deleted') return [{ response, link: true, ignore: true, sent }]
    const outcome = response.request?.if_unlinked
    return outcome === 'withdrawn' || outcome === 'repriced'
      ? [{ response, link: false, ignore: true, sent }]
      : []
  })
}

/** ", sent Nov 5" in an editor's title: one adult's forms all carry the one name. */
export const sentWords = (r: FormResponseOut) =>
  r.submitted_at ? `, sent ${campDayOf(r.submitted_at)}` : ''

/** "WW request", or "request" while its session is unclear. */
function requestWords(r: FormResponseOut, names: SessionIndex): string {
  const session = r.request?.session_cm_id ?? 0
  return session === 0 ? 'request' : `${tinyName(session, names)} request`
}

const NO_REQUEST = 'It has made no request yet'
const UNDECIDED = 'no decision on it yet'

/** What either button does to the request the form made, on the line under them. */
export function unlinkLine(fix: FormFix, names: SessionIndex): string {
  const { response: r } = fix
  const request = requestWords(r, names)
  const does = fix.link ? 'Either one' : 'Ignore…'
  switch (r.request?.if_unlinked) {
    case 'withdrawn':
      return `${does} withdraws the ${request} it made: ${UNDECIDED}.`
    case 'repriced':
      return `${does} puts the ${request} back on their earlier form: ${UNDECIDED}.`
    case 'kept':
      return `The ${request} it made has a decision, so either one keeps it as it is and flags it.`
    case 'unchanged':
      return `The ${request} is priced from their other form, so neither one changes it.`
    default:
      return `${NO_REQUEST}.`
  }
}

/** The same, as one of an editor's effects. */
export function unlinkEffect(r: FormResponseOut, { name, names }: Holder): FormEffect {
  const request = `${name}'s ${requestWords(r, names)}`
  switch (r.request?.if_unlinked) {
    case 'withdrawn':
      return { sym: 'ok', lead: `Withdraws ${request}`, then: `→ ${UNDECIDED}` }
    case 'repriced':
      return {
        sym: 'ok',
        lead: `Puts ${request} back on their earlier form`,
        then: `→ ${UNDECIDED}`,
      }
    case 'kept':
      return {
        sym: 'hand',
        lead: `Keeps ${request} as decided`,
        then: '→ flagged “response no longer linked” until Mark Reviewed',
      }
    case 'unchanged':
      return {
        sym: 'info',
        lead: '',
        rest: `${request} doesn't change`,
        then: '→ it is priced from their other form',
      }
    default:
      return { sym: 'info', lead: '', rest: NO_REQUEST }
  }
}

/** The toolbar's words once Ignore… is saved: where the response shows now. */
export function ignoredStatus(r: FormResponseOut): string {
  const done = `✓ Ignored “${r.name_typed ?? ''}”'s response`
  return r.form_status === 'deleted'
    ? `${done}, deleted in Google`
    : `${done}: All forms shows it, never matched again`
}

/** The end of the toolbar's words once it is saved. Empty when no request changed. */
export function unlinkedWords(r: FormResponseOut, name: string, names: SessionIndex): string {
  const request = `. ${name}'s ${requestWords(r, names)}`
  switch (r.request?.if_unlinked) {
    case 'withdrawn':
      return `${request} is withdrawn`
    case 'repriced':
      return `${request} goes back to their earlier form`
    case 'kept':
      return `${request} is kept as decided, and flagged`
    default:
      return ''
  }
}
