/**
 * Shared status badge component for displaying attendee enrollment status.
 * Renders a colored pill for non-enrolled statuses, nothing for enrolled.
 */
import { Chip } from '../kit/Chip'
import type { ChipTone } from '../kit/chipLooks'

interface StatusConfig {
  label: string
  tone: ChipTone
}

const STATUS_CONFIG: Record<string, StatusConfig> = {
  waitlisted: {
    label: 'Waitlisted',
    tone: 'amber-100.amber-800.d-amber-900_30.amber-300',
  },
  cancelled: {
    label: 'Cancelled',
    tone: 'red-100.red-800.d-red-900_30.red-300',
  },
  dismissed: {
    label: 'Dismissed',
    tone: 'red-100.red-800.d-red-900_30.red-300',
  },
  left_early: {
    label: 'Left Early',
    tone: 'orange-100.orange-800.d-orange-900_30.orange-300',
  },
  applied: {
    label: 'Applied',
    tone: 'blue-100.blue-800.d-blue-900_30.blue-300',
  },
  withdrawn: {
    label: 'Withdrawn',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
  inquiry: {
    label: 'Inquiry',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
  incomplete: {
    label: 'Incomplete',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
  none: {
    label: 'No Status',
    tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
  },
}

const DEFAULT_CONFIG: StatusConfig = {
  label: 'Unknown',
  tone: 'stone-100.stone-700.d-stone-900_30.stone-400',
}

interface StatusBadgeProps {
  status: string | undefined
}

export function StatusBadge({ status }: StatusBadgeProps) {
  if (!status || status === 'enrolled') return null

  const config = STATUS_CONFIG[status] ?? DEFAULT_CONFIG

  return (
    <Chip shape="full-1.5x0.5-xs-m" tone={config.tone}>
      {config.label}
    </Chip>
  )
}
