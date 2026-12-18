import type { ChipTone } from '../kit/chipLooks'

/**
 * Utilities for filtering attendees by enrollment status.
 *
 * Core logic: show enrolled sessions; if none exist for a year,
 * fall back to the single most relevant non-enrolled status.
 */

/** Priority order for picking the "best" non-enrolled status (lower = better) */
const STATUS_PRIORITY: Record<string, number> = {
  waitlisted: 1,
  applied: 2,
  cancelled: 3,
  withdrawn: 4,
  left_early: 5,
  dismissed: 6,
  incomplete: 7,
  inquiry: 8,
  unknown: 9,
  none: 10,
}

/** Compact single-letter indicator for non-enrolled statuses */
interface StatusIndicator {
  letter: string
  tone: ChipTone
}

const STATUS_INDICATORS: Record<string, StatusIndicator> = {
  waitlisted: {
    letter: 'W',
    tone: 'amber-100.amber-800.d-amber-900_30.amber-300',
  },
  applied: {
    letter: 'A',
    tone: 'blue-100.blue-800.d-blue-900_30.blue-300',
  },
  cancelled: {
    letter: 'C',
    tone: 'red-100.red-800.d-red-900_30.red-300',
  },
  withdrawn: {
    letter: 'X',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
  dismissed: {
    letter: 'D',
    tone: 'red-100.red-800.d-red-900_30.red-300',
  },
  left_early: {
    letter: 'L',
    tone: 'orange-100.orange-800.d-orange-900_30.orange-300',
  },
  incomplete: {
    letter: 'I',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
  inquiry: {
    letter: '?',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
  unknown: {
    letter: '?',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
  none: {
    letter: '-',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
}

/**
 * Get compact status indicator for a non-enrolled status.
 * Returns null for enrolled or statuses not in the indicator map.
 */
export function getStatusIndicator(status: string | undefined): StatusIndicator | null {
  if (!status || status === 'enrolled') return null
  return STATUS_INDICATORS[status] ?? null
}

/**
 * Get the priority of a status for picking the "best" fallback.
 * Lower number = higher priority.
 */
export function getStatusPriority(status: string | undefined): number {
  return STATUS_PRIORITY[status ?? ''] ?? 999
}

export interface FilteredEnrollment<T> {
  /** Only actually enrolled items */
  enrolled: T[]
  /** If no enrolled items, the single best non-enrolled item */
  fallback: T | null
}

/**
 * Filter items by enrollment status.
 *
 * Returns enrolled items only. If none are enrolled,
 * picks the single most relevant non-enrolled item
 * (by status priority: waitlisted > applied > cancelled > ...).
 *
 * Treats undefined/missing status as enrolled (defensive default).
 *
 * @param items - Array of items to filter
 * @param getStatus - Accessor to extract the status string from each item
 */
export function filterEnrollmentsByStatus<T>(
  items: T[],
  getStatus: (item: T) => string | undefined
): FilteredEnrollment<T> {
  const enrolled = items.filter((item) => {
    const status = getStatus(item)
    return !status || status === 'enrolled'
  })

  if (enrolled.length > 0) {
    return { enrolled, fallback: null }
  }

  // No enrolled — pick best non-enrolled by status priority
  if (items.length === 0) {
    return { enrolled: [], fallback: null }
  }

  const sorted = items.toSorted(
    (a, b) => getStatusPriority(getStatus(a)) - getStatusPriority(getStatus(b))
  )

  return { enrolled: [], fallback: sorted[0] ?? null }
}

/**
 * Convert a FilteredEnrollment to a flat display list:
 * enrolled items if any, otherwise the fallback wrapped in an array.
 */
export function toDisplayList<T>(result: FilteredEnrollment<T>): T[] {
  if (result.enrolled.length > 0) return result.enrolled
  return result.fallback ? [result.fallback] : []
}
