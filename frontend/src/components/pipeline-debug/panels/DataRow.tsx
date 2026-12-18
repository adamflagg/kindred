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
  green: 'green-100.green-700.d-green-900_40.green-300',
  amber: 'amber-100.amber-700.d-amber-900_40.amber-300',
  red: 'red-100.red-700.d-red-900_40.red-300',
  blue: 'blue-100.blue-700.d-blue-900_40.blue-300',
  gray: 'muted.muted-foreground.nodark',
}

export function Badge({ label, color = 'gray' }: BadgeProps) {
  return (
    <Chip shape="md-2x0.5-xs-m+f" tone={BADGE_TONE[color]}>
      {label}
    </Chip>
  )
}
