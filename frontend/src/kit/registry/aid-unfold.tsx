import { createElement, type ReactNode } from 'react'

import { REQUEST_STRIP, HOUSEHOLD_CHIP, STRIP_BADGE_CLOSED } from '../kitStyles'
import { DECIDED_INK } from '../reportStyles'
import { HouseholdLinkChip } from '../NameChips'
import { ClosedChip, HouseholdChip } from '../Pills'
import { ReversedAmount } from '../MoneyText'
import { SentenceParts } from '../SentenceParts'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

const COMMON = 'frontend/src/components/camperships/common/'

function make(
  id: string,
  family: KitFamily,
  exp: string,
  origin: string[],
  nearest: string[],
  note: string,
  specimen: KitEntry['specimen']
): KitEntry {
  return { id, family, export: exp, status: 'final', origin, nearest, note, specimen }
}

/** A token has no component, so its specimen is a span wearing it. */
const worn = (classes: string, words: string) =>
  createElement('span', { className: classes }, words)

/** A specimen row (the registry source passes no class strings as JSX attributes). */
const Row = ({ children }: { children: ReactNode }) =>
  createElement('div', { className: 'flex flex-wrap gap-2' }, children)

export const entries: KitEntry[] = [
  make(
    'chip.household-index',
    'chip',
    'HouseholdChip',
    [`${COMMON}Pills.tsx`, `${COMMON}aidStyles.ts`],
    ['chip.status-pill', 'chip.name-chips'],
    '"1 · Name": sky, purple, forest-ok, then neutral muted',
    () => (
      <Row>
        <HouseholdChip index={1} name="Johnson" />
        <HouseholdChip index={2} name="Garcia" />
        <HouseholdChip index={3} name="Chen" />
        <HouseholdChip index={4} name="Okafor" />
      </Row>
    )
  ),
  make(
    'chip.household-link',
    'chip',
    'HouseholdLinkChip',
    [`${COMMON}NameChips.tsx`],
    ['chip.name-with-chip', 'chip.name-chips'],
    '⌂ chip linking to the household, at most 45% of the cell; dashed "no household" when unlinked',
    () => (
      <Row>
        <HouseholdLinkChip label="Mia & Noah Johnson" href="/aid/household/1000001" />
        <HouseholdLinkChip href={null} />
      </Row>
    )
  ),
  make(
    'chip.closed',
    'chip',
    'ClosedChip',
    [`${COMMON}ClosedChip.tsx`],
    ['switch.request-strip'],
    'the strip\'s badge shape (BADGE_SHAPE) in stone, "Closed N", never a link',
    () => <ClosedChip count={12} title="Closed: this season is closed." />
  ),
  make(
    'switch.request-strip',
    'switch',
    'REQUEST_STRIP',
    [`${COMMON}aidStyles.ts`],
    ['switch.segmented'],
    'lenses │ chevron pipeline │ exception badges (STRIP_BADGE), one line; Season › Rules ChapterBar is a near-copy',
    () => (
      <Row>
        {(['box', 'lensOn', 'segTodo', 'segOn', 'countAmber', 'badgeOn'] as const).map((key) =>
          createElement('span', { key, className: REQUEST_STRIP[key] }, key)
        )}
      </Row>
    )
  ),
  make(
    'type.reversed-amount',
    'type',
    'ReversedAmount',
    [`${COMMON}MoneyText.tsx`],
    ['type.money'],
    'struck-through amount, muted "reversed <date>"',
    () => <ReversedAmount value={1500} reversedOn="2027-06-03" />
  ),
  make(
    'type.sentence-parts',
    'type',
    'SentenceParts',
    [`${COMMON}Receipt.tsx`, 'frontend/src/components/camperships/household/ReceiptChipLine.tsx'],
    ['type.binding-text'],
    'bold tabular figures (red when negative) and amber binding words inside a sentence',
    () => (
      <p>
        <SentenceParts
          parts={[
            { text: 'Posted ', kind: 'plain' },
            { text: '$1,200', kind: 'figure' },
            { text: ' under ', kind: 'plain' },
            { text: 'the family cap', kind: 'bound' },
            { text: ', short by ', kind: 'plain' },
            { text: '-$300', kind: 'figure', negative: true },
          ]}
        />
      </p>
    )
  ),
  make(
    'type.binding-text',
    'type',
    'BINDING_TEXT',
    [`${COMMON}aidStyles.ts`],
    ['type.decided-ink'],
    "the binding limit's words: medium amber-700, dark amber-400; near AMBER_INK (kit/reportStyles.ts, dark 300)",
    () => (
      <p>
        <SentenceParts parts={[{ text: 'the family cap', kind: 'bound' }]} />
      </p>
    )
  ),
  make(
    'type.decided-ink',
    'type',
    'DECIDED_INK',
    [`${COMMON}reportStyles.ts`],
    ['type.binding-text'],
    'BINDING_TEXT without font-medium; AMBER_INK differs only at dark 300 vs 400',
    () => worn(DECIDED_INK, 'Decided (not yet offered)')
  ),
  make(
    'chip.household-tones',
    'chip',
    'HOUSEHOLD_CHIP',
    [`${COMMON}aidStyles.ts`],
    ['chip.household-index'],
    "the household chip's tone strings (a token)",
    () => (
      <Row>
        {([1, 2, 3, 'neutral'] as const).map((key) => worn(HOUSEHOLD_CHIP[key], String(key)))}
      </Row>
    )
  ),
  make(
    'chip.closed-badge',
    'chip',
    'STRIP_BADGE_CLOSED',
    [`${COMMON}aidStyles.ts`],
    ['chip.closed'],
    "the Closed chip's class (a token)",
    () => worn(STRIP_BADGE_CLOSED, 'Closed')
  ),
]
export const captured: readonly KitFamily[] = []
