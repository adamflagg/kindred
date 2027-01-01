import type { ApiForecastPrograms } from '../types/api-types'
import { datesUnreadableLine } from './samePointUnavailable'

type Gaps = Pick<ApiForecastPrograms, 'not_loaded' | 'prior_unavailable_reason'>

/**
 * What a Forecast answer could not read, in the page's one line (`FailedLine`): its columns are blank for that reason,
 * not because there is nothing there. Undefined when every read worked. A season with no registration dates set is no
 * failure, and Forecast says nothing about it (MG-8).
 */
export function forecastNotLoaded(year: number, data: Gaps | null | undefined): string | undefined {
  const parts = data?.not_loaded ?? []
  const dates = datesUnreadableLine(year, data?.prior_unavailable_reason, '')
  const seasons = [
    ...(parts.includes('prior') ? [year - 1] : []),
    ...(parts.includes('two_year') ? [year - 2] : []),
  ]
  const lines = [
    // Without this season's dates no earlier season is shown, so which of them failed says nothing more
    ...(dates !== null
      ? [dates]
      : [
          ...(seasons.length > 0
            ? [
                `${seasons.join(' and ')} could not be loaded, so nothing is compared with ${seasons.length > 1 ? 'them' : 'it'}.`,
              ]
            : []),
          ...(parts.includes('pairing')
            ? [
                'The list that matches sessions across seasons could not be loaded, so no session is compared.',
              ]
            : []),
        ]),
    ...(parts.includes('maxes') ? ['Max could not be loaded.'] : []),
  ]
  return lines.length > 0 ? lines.join(' ') : undefined
}
