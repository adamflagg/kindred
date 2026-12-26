import { NEGATIVE_INK, POOL_NEGATIVE_INK } from './moneyInk'
import { campDay, formatShortDate } from './dates'
import { formatExactMoney, formatMoney, formatMoneyCompact, isNegativeMoney } from './money'

interface MoneyProps {
  value: number | null | undefined
  className?: string | undefined
  /** A pool's Remaining: its negative reads amber (D74 amended), every other negative red. */
  tone?: 'pool' | undefined
  /** Keep the cents: a figure staff match to CampMinder (the Money tabs, Grants, a family's postings). */
  exact?: boolean | undefined
}

function figure(format: typeof formatMoney, { value, className, tone }: Omit<MoneyProps, 'exact'>) {
  const negative = isNegativeMoney(value, format)
    ? tone === 'pool'
      ? POOL_NEGATIVE_INK
      : NEGATIVE_INK
    : ''
  return (
    <span className={['tabular-nums', negative, className ?? ''].filter(Boolean).join(' ')}>
      {format(value)}
    </span>
  )
}

/** A money figure as D74 rules: "—" or "$0" or "$1,800", a negative in red (a pool's in amber). */
export function Money({ exact = false, ...rest }: MoneyProps) {
  return figure(exact ? formatExactMoney : formatMoney, rest)
}

/** The Remaining line's "$153k" (Decision 2). */
export function MoneyCompact(props: Omit<MoneyProps, 'exact'>) {
  return figure(formatMoneyCompact, props)
}

/** D74, D54: a reversed posting stays one row, its amount (to the cent) struck through, left out of every net. */
export function ReversedAmount({ value, reversedOn }: { value: number; reversedOn: string }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <s className="tabular-nums">{formatExactMoney(value)}</s>
      <span className="text-muted-foreground text-xs">
        reversed {formatShortDate(campDay(reversedOn))}
      </span>
    </span>
  )
}
