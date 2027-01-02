/** Shared source field tones for badges (#682). */
import type { ChipTone } from '../kit/chipLooks'

const SOURCE_FIELD_TONES: Record<string, ChipTone> = {
  bunk_request_form: 'ok',
  manual: 'ok',
  staff_not_bunk_with: 'red',
  bunking_notes: 'amber',
  internal_notes: 'purple',
  socialize_with: 'sky',
}

const DEFAULT_TONE: ChipTone = 'stone'

/** The chip tone for a source field badge. */
export function sourceFieldTone(field: string): ChipTone {
  return SOURCE_FIELD_TONES[field] ?? DEFAULT_TONE
}
