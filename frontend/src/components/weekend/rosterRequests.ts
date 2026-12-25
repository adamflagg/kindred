/**
 * What the Roster tab's Requests column says beside the board's icons
 * (kindred#2532): the party's own words on one line, and the staff note.
 */
import { Tent } from 'lucide-react'

import type { RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import type { MarkRunSpec } from './markSpec'
import { NOTE_CHIP_CLASS } from './panelRows'
import { NAMES_SOURCE, requestBlockText, SHARED_REQUEST_SOURCE } from './shareMarks'

/** The staff-written note, as the side panel's row and the roster's icon both name it. */
export const BUNKING_NOTES = {
  sourceField: 'BunkingNotes Notes',
  label: 'Bunking Notes',
  Icon: Tent,
} as const

/**
 * The party's own words, or '' for none.
 *
 * An adult guest's is their Jotform request. A family's is its two form notes.
 * Only when both are blank does an older source stand in, never beside them:
 * without it, a family that used just that one would lose its line. The joined
 * column is last, as in `ShareRequestPanel`. Family-written text only:
 * `requestBlockText` reads no staff block unless asked for one.
 */
export function requestWords(party: RosterPartyRow, sessionType: string | undefined): string {
  if (isAdultSessionType(sessionType)) {
    const request = party.bunking_request
    return request?.state === 'request' ? (request.current_text ?? '').trim() : ''
  }
  const share = party.share
  const formNotes = [SHARED_REQUEST_SOURCE, NAMES_SOURCE]
    .map((source) => requestBlockText(share, source))
    .filter((text) => text !== '')
    .join(' · ')
  return (
    formNotes ||
    requestBlockText(share, 'FAM CAMP-Share Comments') ||
    requestBlockText(share, 'Share Bunk With') ||
    (share?.request_text ?? '').trim()
  )
}

/**
 * The staff note as an icon, its text on hover. No permission check here: the
 * server leaves the block out for a caller without `bunking.manage`
 * (`_may_read_private_notes`, api/routers/lodging.py), so a note that arrived is
 * one this viewer may read.
 */
export function staffNoteRuns(party: RosterPartyRow): MarkRunSpec[] {
  const text = requestBlockText(party.share, BUNKING_NOTES.sourceField, 'staff')
  if (text === '') return []
  return [
    {
      key: 'staff-note',
      hot: false,
      marks: [
        {
          key: 'staff-note',
          Icon: BUNKING_NOTES.Icon,
          className: NOTE_CHIP_CLASS,
          tooltip: `${BUNKING_NOTES.label} (staff): ${text}`,
          ariaLabel: BUNKING_NOTES.label,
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
      // kindred#2330: 32 rostered 2026 households carry their ask ONLY in the
      // bunking-CSV lane, which `family_camp_registrations.request_text` is
      // not fed from — so the joined column alone under-counts requests.
      (share.request_blocks ?? []).length > 0
    )
  })
}
