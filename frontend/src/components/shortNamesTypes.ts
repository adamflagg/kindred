/**
 * Whether a season says which of its sessions have no short name: this season and later. An older season's long names
 * stand as they are (owner, rulings 271 and 2026-12-31).
 */
export const flagsMissingNames = (year: number, configuredYear: number | undefined): boolean =>
  configuredYear !== undefined && configuredYear > 0 && year >= configuredYear

/** What the weekend pages list by short name. An Adult Reg takes its weekend's, so it never lacks one of its own. */
export const WEEKEND_NAMED: readonly string[] = ['family', 'adult']
/** What the Analytics pages list by short name: a teen program reads as its program there, never as a session. */
const SUMMER_NAMED: readonly string[] = ['main', 'embedded', 'ag', 'quest']
/** The ones among the types a page is set to show ("At Camp" has no quests). */
export const summerNamed = (scope: readonly string[]): string[] =>
  SUMMER_NAMED.filter((type) => scope.includes(type))
/** Forecast's programs beside summer. Its Hebrew classes share one row, so none is named there. */
export const PROGRAM_NAMED: readonly string[] = [...WEEKEND_NAMED, 'bmitzvah', 'school']
