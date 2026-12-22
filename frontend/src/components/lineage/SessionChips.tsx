import { StatusPill } from '../../kit/Pills'
import type { PillTone } from '../../kit/kitStyles'
import type { Chip, ChipKind } from './cardFacts'

/** Null: plain grey words, not a chip. */
const CHIP_TONE: Readonly<Record<ChipKind, PillTone | null>> = {
  marker: 'muted',
  new: 'ok',
  notsame: 'line',
  merge: 'purple',
  split: 'purple',
  was: null,
  check: 'amber',
  gap: 'line',
  len: 'muted',
  late: 'sky',
  end: null,
}

/** The rules' chips, on a card and in the history's timeline. */
export function SessionChips({ chips }: { readonly chips: readonly Chip[] }) {
  return chips.map(({ kind, text }) => {
    const tone = CHIP_TONE[kind]
    return tone ? (
      <StatusPill key={kind} tone={tone} title={text}>
        {text}
      </StatusPill>
    ) : (
      <span key={kind} className="max-w-full truncate" title={text}>
        {text}
      </span>
    )
  })
}
