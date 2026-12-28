/**
 * Colours of a chart that lays seasons over each other (Trends > Velocity; owner's pick A, 2026-12-26). A season's
 * colour goes by how many seasons back it is, so it stays the same whatever else is ticked. They are tokens in `index.css`, with a
 * light and a dark value.
 */
const OLDEST = 5

/** This season is 0, last season 1; five seasons back and older share the last colour. */
export function seasonColor(back: number): string {
  return `var(--season-${String(Math.min(Math.max(back, 0), OLDEST))})`
}

/** Cancelled this season, under the week's columns. */
export const SEASON_CANCELLED = 'var(--season-cancelled)'
/** The bars of "Ahead or behind". */
export const SEASON_AHEAD = 'var(--season-ahead)'
export const SEASON_BEHIND = 'var(--season-behind)'

/** The day each kind of registration opened, by the server's phase name. */
export const OPENING_COLOR: Readonly<Record<string, string>> = {
  priority: 'var(--opening-priority)',
  early: 'var(--opening-early)',
  open: 'var(--opening-open)',
}
