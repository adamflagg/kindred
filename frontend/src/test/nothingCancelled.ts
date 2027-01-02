/** `useNotCompared`'s answer while camp cancelled nothing, for a page test that stubs the page's other reads. */
import type { ApiSeasonsNotCompared } from '../types/api-types'

const data: ApiSeasonsNotCompared = {
  this_year: [],
  prior: [],
  two_year: [],
  cancelled_seasons: [],
  nothing_left: false,
}

export const nothingCancelled = {
  data,
  error: null,
  isLoading: false,
  isFetched: true,
  isPlaceholderData: false,
  refetch: () => Promise.resolve(),
}
