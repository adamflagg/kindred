/** Forecast's Weekend and Bay Area programs (kindred#3696): what each row is called, and their lines in the file. */
import { splitWeekendName } from '../../../components/weekend/weekendNames'
import type {
  ApiForecastPrograms,
  ApiForecastProgramSection,
  ApiProgramForecast,
} from '../../../types/api-types'
import { formatCount } from '../../../utils/numberFormat'
import { seasonNamer, sessionName } from '../../../utils/sessionName'
import type { PriorBasis } from './forecastFormat'
import {
  comparesNothing,
  csvLine,
  outsideLabel,
  type CsvColumns,
  type CsvLine,
} from './forecastRows'

type NamedProgram = Pick<ApiProgramForecast, 'name' | 'program_type'>

/** As the summer rows are named. A weekend's theme moves between numbers, so it is in the second line (`rowWords`). */
export const programName = ({ name }: Pick<NamedProgram, 'name'>, year: number) =>
  sessionName(name, 'short', year)

/** `programName` over programs of one season: two that would print the same both print in full (kindred#2790). */
export function programNamer(
  season: readonly NamedProgram[],
  year: number
): (program: NamedProgram) => string {
  const typed = ({ name, program_type }: NamedProgram) => ({ name, session_type: program_type })
  const nameOf = seasonNamer(season.map(typed), 'short', year)
  return (program) => nameOf(typed(program))
}

const counted = (n: number, one: string, many: string) =>
  `${formatCount(n)} ${n === 1 ? one : many}`

/** Under a Family Camp's name: its theme, unless `shown` (its name in the row) has it, and its children and adults. */
export function rowWords(row: ApiProgramForecast, shown: string): string {
  if (row.program_type !== 'family') return ''
  const people =
    row.enrolled > 0
      ? `${counted(row.children ?? 0, 'child', 'children')}, ${counted(row.adults ?? 0, 'adult', 'adults')}`
      : ''
  const theme = shown === row.name ? '' : splitWeekendName(row.name).qualifier
  return [theme, people].filter(Boolean).join(' · ')
}

export interface ProgramSectionInView extends ApiForecastProgramSection {
  readonly key: 'weekend' | 'bay_area'
}

/** The sections with a program this year or in the two before. */
export const sectionsOf = (data: ApiForecastPrograms): ProgramSectionInView[] =>
  (['weekend', 'bay_area'] as const)
    .map((key) => ({ key, ...data[key] }))
    .filter((s) => s.rows.length > 0 || s.not_offered != null)

/** Whether last year cancelled this row's program, so that nothing stands beside it. */
const cancelledLastYear = (section: ApiForecastProgramSection, row: ApiProgramForecast) =>
  (section.not_compared?.this_year ?? []).some((s) => row.session_cm_ids?.includes(s.cm_id))

/** The day a section's last-year figures are read at: "final" once every program compared has started. Summer's basis
 * when it compares none. */
export function basisOf({ rows }: ApiForecastProgramSection, summers: PriorBasis): PriorBasis {
  const compared = rows.filter((r) => r.prior_year_count != null)
  if (compared.length === 0) return summers
  return compared.every((r) => r.prior_as_of_date == null) ? 'final' : 'same_point'
}

/** The file has one change column for every table, so it names a day only when they all share it. */
export const csvBasisOf = (summers: PriorBasis, data: ApiForecastPrograms | null) =>
  summers !== 'unavailable' &&
  data !== null &&
  sectionsOf(data).some((s) => basisOf(s, summers) !== summers)
    ? 'mixed'
    : summers

/** Both sections as on screen, each with its Total, then the row of every program. */
export function programCsvRows(data: ApiForecastPrograms, columns: CsvColumns): CsvLine[] {
  const sections = sectionsOf(data)
  if (sections.length === 0) return []
  const out = sections.flatMap((section) => {
    const line = (name: string, figures: ApiProgramForecast) =>
      csvLine(columns, section.total.name, name, figures)
    const gone = section.not_offered
    const nameOf = programNamer(section.rows, data.year)
    return [
      ...section.rows.map((r) =>
        line(
          columns.showPrior && cancelledLastYear(section, r)
            ? `${nameOf(r)} (cancelled in ${String(data.year - 1)})`
            : nameOf(r),
          r
        )
      ),
      ...(gone && columns.showPrior
        ? [
            csvLine(columns, section.total.name, outsideLabel('not_offered', data.year), null, {
              prior_year_count: gone.prior_year_count ?? null,
              participants_vs_prior_year:
                gone.prior_year_count == null || comparesNothing(section.total)
                  ? null
                  : -gone.prior_year_count,
              two_year_prior_count: gone.two_year_prior_count ?? null,
            }),
          ]
        : []),
      line('Total', section.total),
    ]
  })
  return [...out, csvLine(columns, '', data.all_programs.name, data.all_programs)]
}
