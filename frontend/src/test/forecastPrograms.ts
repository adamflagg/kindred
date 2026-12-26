import type { ApiForecastPrograms, ApiProgramForecast } from '../types/api-types'

const NOTHING: ApiProgramForecast = {
  name: 'Total',
  program_type: 'total',
  enrolled: 0,
  waitlisted: null,
}

/** `/forecast/programs` for a season with no weekend or Bay Area program: Forecast shows its summer tables alone. */
export const NO_PROGRAMS: ApiForecastPrograms = {
  year: 2026,
  weekend: { rows: [], not_offered: null, total: NOTHING },
  bay_area: { rows: [], not_offered: null, total: NOTHING },
  all_programs: NOTHING,
}
