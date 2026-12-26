import { Chip } from '../../../kit/Chip'
import type { ChipTone } from '../../../kit/chipLooks'

/**
 * Badge - status pill for detail panels. (The key/value rows live in kit/KeyValue.)
 */

interface BadgeProps {
  label: string
  color?: 'green' | 'amber' | 'red' | 'blue' | 'gray'
}

const BADGE_TONE: Record<NonNullable<BadgeProps['color']>, ChipTone> = {
  green: 'ok',
  amber: 'amber',
  red: 'red',
  blue: 'sky',
  gray: 'stone',
}

export function Badge({ label, color = 'gray' }: BadgeProps) {
  return (
    <Chip shape="pill" tone={BADGE_TONE[color]}>
      {label}
    </Chip>
  )
}
