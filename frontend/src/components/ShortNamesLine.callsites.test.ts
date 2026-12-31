import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const page = (path: string) => readFileSync(resolve(__dirname, '../pages', path), 'utf-8')

/** Ruling 271: the pages that list a season's sessions by short name say when one has none. */
it.each([
  ['WeekendSessionList.tsx', 'WEEKEND_NAMED'],
  ['metrics/today/TodayPage.tsx', 'SUMMER_NAMED'],
  ['metrics/registration/RegistrationOverview.tsx', 'SUMMER_NAMED'],
  ['metrics/registration/SessionAvailability.tsx', 'SUMMER_NAMED'],
  ['metrics/registration/ForecastPage.tsx', 'PROGRAM_NAMED'],
  ['metrics/registration/WaitlistAnalysis.tsx', 'SUMMER_NAMED'],
  ['metrics/registration/CancellationAnalysis.tsx', 'SUMMER_NAMED'],
])('%s has the line, for the sessions it lists', (path, types) => {
  const [line = ''] = /<ShortNamesLine[^/]*\/>/.exec(page(path)) ?? []
  expect(line).toContain(types)
})
