import { createElement, Fragment, type ReactNode } from 'react'

import { REQUEST_STRIP, HOUSEHOLD_CHIP, STRIP_BADGE_CLOSED } from '../kitStyles'
import { DECIDED_INK } from '../reportStyles'
import { HouseholdLinkChip } from '../NameChips'
import { ClosedChip, HouseholdChip } from '../Pills'
import { ReversedAmount } from '../MoneyText'
import { SentenceParts } from '../SentenceParts'
import { BurnUp } from '../BurnUp'
import { Meter, ShareBar } from '../Cards'
import { WeekCard } from '../WeekCard'
import { ReportTable } from '../ReportTable'
import { textValue, countValue, moneyValue, type ReportColumn, type ReportRow } from '../report'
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

const REPORT_COLUMNS: ReportColumn[] = [
  { key: 'name', header: 'Household' },
  { key: 'count', header: 'Requests' },
  { key: 'dollars', header: 'Awarded' },
]
const REPORT_ROWS: ReportRow[] = [
  { key: 'a', kind: 'body', cells: [textValue('Johnson'), countValue(2), moneyValue(1200)] },
  { key: 'total', kind: 'total', cells: [textValue('All'), countValue(2), moneyValue(1200)] },
]
const reportSpecimen = () => (
  <ReportTable
    heading={{
      title: 'By household',
      season: 2027,
      figuresOn: '2027-06-03',
      live: true,
      basis: null,
    }}
    columns={REPORT_COLUMNS}
    rows={REPORT_ROWS}
    csvFilename="specimen.csv"
    link="/specimen"
  />
)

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
        {([1, 2, 3, 'neutral'] as const).map((key) => (
          <Fragment key={key}>{worn(HOUSEHOLD_CHIP[key], String(key))}</Fragment>
        ))}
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
  make(
    'chart.meter',
    'chart',
    'Meter',
    [`${COMMON}Cards.tsx`],
    ['legend.swatch-legend', 'hero.hero-bar'],
    'committed vs allocated, one fill per round, amber stripes past 100%; Analytics SessionFillCard draws a near-copy (left 0 vs 0%)',
    () => (
      <Meter
        title="Camp & Quest: 98% committed"
        segments={[
          { tone: 'r1', left: 0, width: 60 },
          { tone: 'r2', left: 60, width: 40 },
          { tone: 'over', left: 70, width: 30 },
        ]}
      />
    )
  ),
  make(
    'chart.share-bar',
    'chart',
    'ShareBar',
    [`${COMMON}Cards.tsx`],
    ['chart.meter'],
    'one rounded segment per part grown by share, gap 3px, red stripes past the season total',
    () => (
      <ShareBar
        segments={[
          { key: 'a', grow: 60, fill: 40, over: 0, tone: 'p0' },
          { key: 'b', grow: 30, fill: 100, over: 25, tone: 'p1' },
          { key: 'c', grow: 10, fill: 100, over: 0, tone: 'red' },
        ]}
      />
    )
  ),
  make(
    'chart.burn-up',
    'chart',
    'BurnUp',
    [`${COMMON}BurnUp.tsx`, 'frontend/src/kit/BurnUp.tsx'],
    ['hero.hero-bar'],
    'posted by week vs a dashed budget, amber step to committed; Analytics PaceCard is the nearest chart',
    () => (
      <BurnUp
        budget={1000000}
        committed={800000}
        points={[
          { week_of: '2031-01-06', posted: 0 },
          { week_of: '2031-03-10', posted: 600000 },
        ]}
        words={{
          empty: 'Nothing posted yet this season.',
          budget: 'Budget',
          committed: 'committed',
          committedAfter: 'once waiting is offered',
          posted: 'posted',
        }}
      />
    )
  ),
  make(
    'card.week',
    'card',
    'WeekCard',
    [`${COMMON}WeekCard.tsx`],
    ['card.fold-card', 'tile.figure-cards'],
    'two-column figures against last week (up/down), then a dashed-rule feed with glyph, linked name, clock',
    () => (
      <WeekCard
        weekOf="2031-04-14"
        figures={[
          { key: 'posted', label: 'Offers posted', value: 14, previous: 9, unit: 'count' },
          { key: 'avg', label: 'Avg award', value: 2080, previous: 2140, unit: 'dollars' },
        ]}
        feed={[
          {
            at: '2031-04-17T17:14:00Z',
            words: 'Offer posted for the Johnson family',
            name: 'Johnson',
          },
        ]}
        hrefOf={() => null}
        markOf={() => ({ glyph: '✓', tone: 'up' })}
      />
    )
  ),
  make(
    'table.report',
    'table',
    'ReportTable',
    [`${COMMON}ReportTable.tsx`, `${COMMON}reportStyles.ts`],
    ['table.data-table'],
    'Reports dialect: separated borders, bands, decided columns, Copy + CSV headed by title, season, as-of',
    reportSpecimen
  ),
  make(
    'csv.report-export',
    'csv',
    'useReportExport',
    [`${COMMON}useReportExport.ts`],
    ['csv.csv-button'],
    'Copy and Download CSV for a ReportTable, usable from a page controls row',
    reportSpecimen
  ),
]

export const captured: readonly KitFamily[] = []
