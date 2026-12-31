/** What the weekend pages list by short name. An Adult Reg takes its weekend's, so it never lacks one of its own. */
export const WEEKEND_NAMED: readonly string[] = ['family', 'adult']
/** What the Analytics pages list by short name: a teen program reads as its program there, never as a session. */
const SUMMER_NAMED: readonly string[] = ['main', 'embedded', 'ag', 'quest']
/** The ones among the types a page is set to show ("At Camp" has no quests). */
export const summerNamed = (scope: readonly string[]): string[] =>
  SUMMER_NAMED.filter((type) => scope.includes(type))
/** Forecast's programs beside summer. Its Hebrew classes share one row, so none is named there. */
export const PROGRAM_NAMED: readonly string[] = [...WEEKEND_NAMED, 'bmitzvah', 'school']
