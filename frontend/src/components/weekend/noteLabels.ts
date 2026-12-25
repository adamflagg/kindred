/**
 * What staff read for each written note, in the one place both the side panel
 * (`panel`) and the Roster tab's Requests line (`roster`) take it from.
 *
 * DISPLAY only. The key is the CampMinder source field, which the ingest,
 * `REQUEST_TEXT_SOURCES` and the permission gate all key on: edit the right
 * side to change what staff read, never a key.
 *
 * A family's note is named by the FORM it was asked on, never by the sound of its
 * CampMinder name. Two were once labelled backwards that way (corrected
 * 2026-08-23), so measure first: `docs/reference/family-camp-field-provenance.md`
 * has the write times behind each one.
 *
 * Staff should never read CampMinder's raw field name (owner, 2026-12-23), with
 * one exception he kept: `Internal Bunk Notes` stays as it is, so it isn't listed.
 */
import { formatSourceField } from '../../utils/formatSourceField'
import { NAMES_SOURCE, SHARED_REQUEST_SOURCE } from './shareMarks'

/** The registration form's comments box in 2024 and 2025. `Shared-request` replaced it. */
export const EARLIER_REG_SOURCE = 'FAM CAMP-Share Comments'
/** The bunk request form, from the bunking CSV. */
export const BUNK_FORM_SOURCE = 'Share Bunk With'
export const BUNKING_NOTES_SOURCE = 'BunkingNotes Notes'
export const INTERNAL_NOTES_SOURCE = 'Internal Bunk Notes'

const REG_FORM = { panel: 'Reg Form Bunk Notes', roster: 'Reg Form' }

export const NOTE_LABELS = {
  [SHARED_REQUEST_SOURCE]: REG_FORM,
  // The same box on the same form, so the same name. No season has both.
  [EARLIER_REG_SOURCE]: REG_FORM,
  [NAMES_SOURCE]: { panel: 'Fam Info Form Bunk Notes', roster: 'Fam Info' },
  // The camper pages' own name for this column.
  [BUNK_FORM_SOURCE]: { panel: formatSourceField('bunk_request_form'), roster: 'Bunk Form' },
  // An icon on the Roster tab, never a line.
  [BUNKING_NOTES_SOURCE]: { panel: 'Bunking Notes' },
} as const

/** The side panel's label for any note, one nobody has named included. */
export function panelNoteLabel(sourceField: string): string {
  return Object.hasOwn(NOTE_LABELS, sourceField)
    ? NOTE_LABELS[sourceField as keyof typeof NOTE_LABELS].panel
    : sourceField
}
