/** What the weekend pages list by short name. An Adult Reg takes its weekend's, so it never lacks one of its own. */
export const WEEKEND_NAMED: readonly string[] = ['family', 'adult']
/** What the Analytics pages list by short name: a teen program reads as its program there, never as a session. */
export const SUMMER_NAMED: readonly string[] = ['main', 'embedded', 'ag', 'quest']
/** Forecast's programs beside summer. */
export const PROGRAM_NAMED: readonly string[] = [...WEEKEND_NAMED, 'bmitzvah', 'hebrew', 'school']
