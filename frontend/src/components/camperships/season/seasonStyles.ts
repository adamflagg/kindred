/**
 * Season's tables and cards (slice 2), in the kit's compact admin dialect (D19; kitStyles.ts).
 * Semantic tokens only, so both themes resolve on their own; amber notes reuse lodgingStyles'
 * AMBER_NOTE, which carries its `dark:` partner. One text-align per class string: a header never
 * carries both `text-left` and `text-right` (the kit ledger's lesson), seasonStyles.test.ts holds it.
 */
/** A figure that opens its rows (D20). */
export const FIGURE_LINK = 'hover:underline'
/** A small card for a strip or a block under the table. */
export const SEASON_CARD = 'card-lodge px-3 py-2 text-sm'
