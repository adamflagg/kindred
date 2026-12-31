import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

import { PROGRAM_NAMED, summerNamed } from './shortNamesTypes'

const page = (path: string) => readFileSync(resolve(__dirname, '../pages', path), 'utf-8')

/** Ruling 271: the pages that list a season's sessions by short name say when one has none. */
it.each([
  ['WeekendSessionList.tsx', 'WEEKEND_NAMED'],
  ['metrics/today/TodayPage.tsx', 'summerNamed('],
  ['metrics/registration/RegistrationOverview.tsx', 'summerNamed('],
  ['metrics/registration/SessionAvailability.tsx', 'summerNamed('],
  ['metrics/registration/ForecastPage.tsx', 'PROGRAM_NAMED'],
  ['metrics/registration/WaitlistAnalysis.tsx', 'summerNamed('],
  ['metrics/registration/CancellationAnalysis.tsx', 'summerNamed('],
])('%s has the line, for the sessions it lists', (path, types) => {
  const [line = ''] = /<ShortNamesLine[\s\S]*?\/>/.exec(page(path)) ?? []
  expect(line).toContain(types)
})

it('counts only what the page is set to show, and never a teen program', () => {
  expect(summerNamed(['main', 'embedded', 'ag'])).toEqual(['main', 'embedded', 'ag'])
  expect(summerNamed(['main', 'embedded', 'ag', 'quest', 'scit', 'tli'])).toContain('quest')
  expect(summerNamed(['scit'])).toEqual([])
})

it('leaves Hebrew classes out on Forecast, which has one row for all of them', () => {
  expect(PROGRAM_NAMED).not.toContain('hebrew')
  expect(PROGRAM_NAMED).toContain('school')
})
