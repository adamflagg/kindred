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

import { KIT_FIELD, KIT_FIELD_LABEL, KIT_SMALL } from '../../../kit/tokens'

/** One text or number control across its cell. One with its own width takes `KIT_FIELD` itself. */
export const FIELD = `${KIT_FIELD} w-full`

/** The caption above a control. */
export const LABEL = `${KIT_FIELD_LABEL} mb-1`

/** A quiet caption over read-only text. Not a field's label, so it stays muted. */
export const CAPTION = `${KIT_SMALL} mb-1 block font-medium`
