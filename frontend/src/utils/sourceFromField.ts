/**
 * Derive RequestSource from a source_field value.
 *
 * Mirrors the Python `source_from_field` in
 * `bunking/sync/bunk_request_processor/core/models.py`.
 *
 * This is the authoritative 6→2 mapping that makes RequestSource a
 * deterministic projection of source_field rather than an independent axis.
 * See issue #1142 for context. 'manual' is what a family told us, typed in
 * by hand (CreateRequestModal): it is the family's, never staff's.
 */

import { SourceField } from '../types/sourceField'

type RequestSource = 'family' | 'staff'

const SOURCE_FIELD_MAP: Readonly<Record<string, RequestSource>> = {
  bunk_request_form: 'family',
  socialize_with: 'family',
  staff_not_bunk_with: 'staff',
  bunking_notes: 'staff',
  internal_notes: 'staff',
  manual: 'family',
}

/**
 * Whether it is the family's own words, on the form or typed in by hand: what counts as a material parent request
 * (`is_material_parent_request` in Python). The dropdown is the family's too, but is not counted.
 */
export const isFamilysWords = (sourceField: string | null | undefined): boolean =>
  sourceField === SourceField.BUNK_REQUEST_FORM || sourceField === SourceField.MANUAL

/**
 * Derive RequestSource from a source_field value.
 *
 * Returns null when the input is empty, null, undefined, or unknown so a
 * single bad row can't crash the surrounding render — callers fall back to
 * a safe default.
 *
 * The Python counterpart `source_from_field` raises on unknown input because
 * it has writer/validator callers that want strict failure. TS only has
 * render-path callers, so the safe variant is the only one exposed.
 */
export function safeSourceFromField(sourceField: string | null | undefined): RequestSource | null {
  if (!sourceField) return null
  return SOURCE_FIELD_MAP[sourceField] ?? null
}
