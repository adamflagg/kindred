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
    tone: 'amber',
  },
  cancelled: {
    label: 'Cancelled',
    tone: 'red',
  },
  dismissed: {
    label: 'Dismissed',
    tone: 'red',
  },
  left_early: {
    label: 'Left Early',
    tone: 'orange',
  },
  applied: {
    label: 'Applied',
    tone: 'sky',
  },
  withdrawn: {
    label: 'Withdrawn',
    tone: 'stone',
  },
  inquiry: {
    label: 'Inquiry',
    tone: 'stone',
  },
  incomplete: {
    label: 'Incomplete',
    tone: 'stone',
  },
  none: {
    label: 'No Status',
    tone: 'stone',
  },
}

const DEFAULT_CONFIG: StatusConfig = {
  label: 'Unknown',
  tone: 'stone',
}

interface StatusBadgeProps {
  status: string | undefined
}

export function StatusBadge({ status }: StatusBadgeProps) {
  if (!status || status === 'enrolled') return null

  const config = STATUS_CONFIG[status] ?? DEFAULT_CONFIG

  return (
    <Chip shape="pill" tone={config.tone}>
      {config.label}
    </Chip>
  )
}
