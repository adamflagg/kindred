/**
 * What the Roster tab's Requests column says beside the board's icons
 * (kindred#2532): the party's own words, a line for each note, and the staff notes.
 */
import { Tent } from 'lucide-react'

import type { RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import type { MarkRunSpec } from './markSpec'
import {
  BUNK_FORM_SOURCE,
  BUNKING_NOTES_SOURCE,
  INTERNAL_NOTES_SOURCE,
  NOTE_LABELS,
  panelNoteLabel,
} from './noteLabels'
import { NOTE_CHIP_CLASS } from './panelRows'
import {
  EARLIER_REG_SOURCE,
  NAMES_SOURCE,
  requestBlockText,
  SHARED_REQUEST_SOURCE,
} from './shareMarks'

/** The staff's Bunking Notes: the side panel's row and the roster's icon draw the same tent. */
export const BUNKING_NOTES = {
  sourceField: BUNKING_NOTES_SOURCE,
  Icon: Tent,
} as const

export interface RequestLine {
  /** The form the words came from. None for a Jotform, or for the joined text. */
  label?: string
  text: string
}

/**
 * A family's two form notes, the registration form's first. Its box had another
 * CampMinder name in 2024 and 2025, and no season has both.
 */
const FORM_NOTES = [SHARED_REQUEST_SOURCE, EARLIER_REG_SOURCE, NAMES_SOURCE] as const

/**
 * The party's own words, one line for each note, or none.
 *
 * An adult guest's is their Jotform request. A family's is its two form notes,
 * never joined: on one cut line a long first note hid the second (owner,
 * 2026-12-23). Only when both are blank does the bunk request form stand in,
 * never beside them: without it, a family that used just that one would lose its
 * line. The joined column is last, as in `ShareRequestPanel`. Family-written
 * text only: `requestBlockText` reads no staff block unless asked for one.
 */
export function requestLines(
  party: RosterPartyRow,
  sessionType: string | undefined
): RequestLine[] {
  if (isAdultSessionType(sessionType)) {
    const request = party.bunking_request
    const text = request?.state === 'request' ? (request.current_text ?? '').trim() : ''
    return text === '' ? [] : [{ text }]
  }
  const share = party.share
  const formNotes = FORM_NOTES.map((source) => ({
    label: NOTE_LABELS[source].roster,
    text: requestBlockText(share, source),
  })).filter(({ text }) => text !== '')
  if (formNotes.length > 0) return formNotes
  const bunkForm = requestBlockText(share, BUNK_FORM_SOURCE)
  if (bunkForm !== '') return [{ label: NOTE_LABELS[BUNK_FORM_SOURCE].roster, text: bunkForm }]
  const joined = (share?.request_text ?? '').trim()
  return joined === '' ? [] : [{ text: joined }]
}

/** The notes staff wrote, in the side panel's order. */
const STAFF_NOTES = [BUNKING_NOTES_SOURCE, INTERNAL_NOTES_SOURCE] as const

/**
 * The staff notes as one icon, each note's name and text on hover. No permission
 * check here: the server leaves both blocks out for a caller without
 * `bunking.manage` (`_may_read_private_notes`, api/routers/lodging.py), so a note
 * that arrived is one this viewer may read.
 */
export function staffNoteRuns(party: RosterPartyRow): MarkRunSpec[] {
  const notes = STAFF_NOTES.map((source) => ({
    label: panelNoteLabel(source),
    text: requestBlockText(party.share, source, 'staff'),
  })).filter(({ text }) => text !== '')
  if (notes.length === 0) return []
  return [
    {
      key: 'staff-note',
      hot: false,
      marks: [
        {
          key: 'staff-note',
          Icon: BUNKING_NOTES.Icon,
          className: NOTE_CHIP_CLASS,
          tooltip: notes.map(({ label, text }) => `${label} (staff): ${text}`),
          ariaLabel: notes.map(({ label }) => label).join(', '),
        },
      ],
    },
  ]
}

/**
 * Whether the weekend has anything to put in the column. An adult weekend's
 * share fields are never asked, so only a filed Jotform counts there: the
 * server sends `no_form` for every guest who has not filed, and a weekend of
 * those has nothing to show.
 */
export function hasAnyRequest(
  parties: readonly RosterPartyRow[],
  sessionType: string | undefined
): boolean {
  if (isAdultSessionType(sessionType)) {
    return parties.some((p) => p.bunking_request != null && p.bunking_request.state !== 'no_form')
  }
  return parties.some((p) => {
    const share = p.share
    if (!share) return false
    return (
      (share.preference !== undefined && share.preference !== 'unknown') ||
      (share.proximity ?? []).length > 0 ||
      (share.request_text ?? '').length > 0 ||
      // kindred#2330: some rostered 2026 households carry their ask ONLY in the
      // bunking-CSV lane, which `family_camp_registrations.request_text` is
      // not fed from — so the joined column alone under-counts requests.
      (share.request_blocks ?? []).length > 0
    )
  })
}
