/** Shared source field tones for badges (#682). */
import type { ChipTone } from '../kit/chipLooks'

const SOURCE_FIELD_TONES: Record<string, ChipTone> = {
  bunk_request_form: 'forest-100.forest-700.d-forest-900_40.forest-400',
  staff_not_bunk_with: 'rose-100.rose-700.d-rose-900_40.rose-400',
  bunking_notes: 'amber-100.amber-700.d-amber-900_40.amber-400',
  internal_notes: 'violet-100.violet-700.d-violet-900_40.violet-400',
  socialize_with: 'sky-100.sky-700.d-sky-900_40.sky-400',
}

const DEFAULT_TONE: ChipTone = 'bark-100.bark-600.d-bark-800.bark-400'

/** The chip tone for a source field badge. */
export function sourceFieldTone(field: string): ChipTone {
  return SOURCE_FIELD_TONES[field] ?? DEFAULT_TONE
}
