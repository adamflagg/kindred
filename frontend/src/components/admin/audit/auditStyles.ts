/**
 * The Audit Log tab's visual grammar, lifted from the approved mockup v8 and the
 * real components it cites: the toolbar is SyncTab.tsx's (:455-491), the table
 * SheetsTab.tsx's (:199-233), buttons lodgingStyles.ts's. Every colour is a
 * semantic token or is paired with its `dark:` counterpart; auditStyles.test.ts
 * holds that line. `text-xs` is the floor (lodgingStyles.ts).
 */
import type { ChipTone } from '../../../kit/chipLooks'
import type { AuditType } from '../../../types/auditLog'

/** The type pill's colour, one per type (mockup v8 .c-*). */
export const TYPE_TONE: Record<AuditType, ChipTone> = {
  access: 'purple-100.purple-700.d-purple-900_30.purple-400',
  roles: 'emerald-100.emerald-700.d-emerald-900_30.emerald-300',
  view_as: 'amber-100.amber-700.d-amber-900_30.amber-300',
  settings: 'sky-100.sky-700.d-sky-900_35.sky-300',
  pb_admin: 'red-100.red-700.d-red-900_30.red-300',
  sign_in: 'muted.muted-foreground.nodark',
}

/** Collection and record id under a PB Admin sentence; field names in Before/After. */
export const MONO_NOTE = 'text-muted-foreground font-mono text-xs'

/** The Before / After highlight the full-value dialog's panes keep (the inline value marks are kit chips). */
const OLD_VALUE = 'rounded bg-red-100 px-1.5 py-px dark:bg-red-900/35'
const NEW_VALUE = 'rounded bg-emerald-100 px-1.5 py-px dark:bg-emerald-900/35'

// ── Long Before/After values (kindred#2880 owner report) ───────────────────────
// A long unbroken value widened the column past its `w-[190px]`; a long value
// with spaces made the row absurdly tall. Both are fixed the same way: wrap
// instead of grow, and clamp instead of sprawl.

/** Lets a value wrap anywhere rather than widen its `w-[190px]` column. */
export const VALUE_WRAP = '[overflow-wrap:anywhere] break-words'
/** A long value's clamped preview, before the "full value" control reveals the rest. */
export const VALUE_CLAMP = 'line-clamp-3'
/** The "full value" control — same look as "show all N". */
export const LINK_BUTTON = 'text-primary text-xs hover:underline'
/** The full-value dialog's Before/After panes: same highlight, as a scrollable monospace block. */
export const OLD_VALUE_BLOCK = `${OLD_VALUE} block max-h-[60vh] overflow-auto p-3 font-mono text-xs whitespace-pre-wrap ${VALUE_WRAP}`
export const NEW_VALUE_BLOCK = `${NEW_VALUE} block max-h-[60vh] overflow-auto p-3 font-mono text-xs whitespace-pre-wrap ${VALUE_WRAP}`
