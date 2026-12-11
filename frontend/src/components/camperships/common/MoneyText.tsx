import { formatShortDate } from '../../../kit/dates'
import { formatMoney } from '../../../kit/money'

/** D74, D54: a reversed line stays one row, its amount struck through, left out of every net. */
export function ReversedAmount({ value, reversedOn }: { value: number; reversedOn: string }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <s className="tabular-nums">{formatMoney(value)}</s>
      <span className="text-muted-foreground text-xs">reversed {formatShortDate(reversedOn)}</span>
    </span>
  )
}
