import type { ValidationStatistics } from '../services/solver'

/** No request counts toward the plan's rate, so there is none: show a dash. The rate itself says 0, as for a bad plan. */
export const nothingToScore = ({ request_score }: ValidationStatistics) =>
  request_score === 'no_requests' || request_score === 'none_count'
