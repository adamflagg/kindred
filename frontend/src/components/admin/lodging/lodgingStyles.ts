/**
 * The lodging admin surface's visual grammar, in one place.
 *
 * This is the summer session area's language, extended — not a second one.
 * Buttons take the pill radius and semibold weight `SessionTabs` uses, table
 * headers and group headings take the uppercase-xs treatment the roster's
 * `HouseholdRosterTable` uses, and pills match `LodgingUnitCard`'s badge
 * shape. Six files render this surface; without one definition they drift
 * into six dialects, which is how an admin screen stops looking like the
 * product it edits.
 *
 * Every colour here is either a semantic token (`bg-muted`, `text-primary`)
 * that already resolves per theme, or is paired with a `dark:` counterpart.
 * `text-xs` is the floor — nothing smaller.
 */

import { KIT_FIELD_LOOKS } from '../../../kit/fieldLooks'
import { KIT_CAPTION_LOOKS } from '../../../kit/captionLooks'

/**
 * One text, number or select control. `FIELD_INLINE` carries no width, so a
 * caller can size it (`${FIELD_INLINE} w-20`) without fighting `w-full`.
 */
export const FIELD_INLINE = KIT_FIELD_LOOKS.lodging
export const FIELD = `${FIELD_INLINE} w-full`

/** The caption above a control. */
export const LABEL = `${KIT_CAPTION_LOOKS.lodging} mb-1`

/** A one-line amber note, as the unit editors draw one. */
export const AMBER_NOTE = 'text-xs text-amber-700 dark:text-amber-400'

/** The heading over a group of rows. */
export const GROUP_HEADING = 'text-muted-foreground text-xs font-semibold tracking-wide uppercase'
