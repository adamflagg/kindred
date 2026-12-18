/**
 * Plan 14a commit A, Today page cases: BurnUp, WeekCard and the development ReportTable as the page draws them today.
 * A second file because `vi.mock` is file-scoped and the page's hook mocks must not leak into the other cases.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import {
  BUDGET,
  line,
  REGISTRAR_TODAY,
  SOURCES,
} from '../../components/camperships/today/todayFixtures'
import AidTodayPage from '../../pages/camperships/AidTodayPage'
import type { ApiAidDevelopment, ApiAidToday, ApiAidTodayWeek } from '../../types/api-types'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const state = vi.hoisted(() => ({ granted: [] as string[] }))

const feed = (
  kind: string,
  at: string,
  words: string,
  name: string,
  household: number | null,
  href: string
) => ({ kind, at, words, name, household_cm_id: household, href_kind: href })

const weekData = {
  year: 2027,
  week_of: '2027-04-05',
  registrar: [{ key: 'posted', label: 'Offers posted', value: 14, previous: 9, unit: 'count' }],
  finance: [
    { key: 'approved', label: 'You approved', value: 30, previous: 41, unit: 'count' },
    { key: 'avg', label: 'Avg award', value: 2080, previous: 2140, unit: 'dollars' },
    { key: 'helped', label: 'Families helped', value: 12, previous: 8, unit: 'count' },
    { key: 'noted', label: 'Noted one', value: 5, previous: 5, unit: 'count', note: 'a note' },
    { key: 'blank', label: 'Blank one', value: 0, previous: 0, unit: 'count', blank: true },
  ],
  development: [{ key: 'grants', label: 'Grants in', value: 2, previous: 1, unit: 'count' }],
  feed: [
    feed(
      'funder',
      '2027-04-06T17:14:00Z',
      'Regional Fund updated',
      'Regional Fund',
      null,
      'funders'
    ),
    feed('accepted', '2027-04-07T17:14:00Z', 'Rivera accepted', 'Rivera', 1000001, 'household'),
    feed('section', '2027-04-07T18:14:00Z', 'Tiers section approved', 'Tiers', null, 'rules'),
    feed('posted', '2027-04-08T18:14:00Z', 'Offer posted', 'Chen', 1000002, 'household'),
    feed('approved', '2027-04-08T19:14:00Z', 'Request approved', 'Garcia', 1000003, 'household'),
    feed('grant', '2027-04-08T20:14:00Z', 'Grant recorded', 'Johnson', 1000001, 'household'),
    feed('overdue', '2027-04-09T08:14:00Z', 'Line overdue', 'Okafor', 1000004, 'household'),
  ],
} as unknown as ApiAidTodayWeek

const DEVELOPMENT_READ = {
  year: 2027,
  figures_on: '2027-04-10',
  groups: [],
  not_built: [],
  sources: SOURCES,
  campers_helped: 470,
  families_helped: 30,
  other_funders: { names: ['Cedar Grove Society', 'Willow Bend Grant'], campers: 6, families: 1 },
  columns: [
    { season: 2026, basis: 'r', as_of: null, label: '2026' },
    { season: 2027, basis: 'P', as_of: '2027-04-10', label: '2027' },
  ],
  rows: [
    {
      key: 'awards',
      section: 'money',
      label: 'Grants/Awards',
      group: null,
      unit: 'count',
      definition: '',
      values: [480, 521],
    },
  ],
} as unknown as ApiAidDevelopment

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => state.granted.includes(p) }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useConfiguredYear: () => 2027,
}))
vi.mock('../../hooks/camperships/useAidToday', () => ({
  useAidToday: () => ({ data: todayData(), isLoading: false, error: null }),
}))
vi.mock('../../hooks/camperships/useAidTodayWeek', () => ({
  useAidTodayWeek: () => ({ data: weekData, isLoading: false, error: null }),
}))
vi.mock('../../hooks/camperships/useAidBudget', () => ({
  useAidBudget: () => ({ data: BUDGET, isLoading: false, error: null }),
}))
vi.mock('../../hooks/camperships/useAidDevelopment', () => ({
  useAidDevelopment: () => ({ data: DEVELOPMENT_READ, isLoading: false, error: null }),
}))
vi.mock('../../components/camperships/shell/AidDefinitionNotes', () => ({
  AidDefinitionNotes: ({ surface }: { surface: string }) => <div>notes:{surface}</div>,
}))
vi.mock('../PermissionDeniedPage', () => ({ default: () => <div>Permission denied</div> }))

function todayData(): ApiAidToday {
  return {
    ...REGISTRAR_TODAY,
    finance: [line('pending_approval', 6), line('rules_sections', 1), line('sources', 3)],
    posted_by_week: [
      { week_of: '2027-01-04', posted: 0 },
      { week_of: '2027-02-01', posted: 120000 },
      { week_of: '2027-03-29', posted: 843380 },
    ],
    development: [
      line('needs_decision', 2, { item_kind: 'descriptions', names: ['Riverbend', 'Lakeside'] }),
      line('needs_group', 1, { item_kind: 'funders', names: ['Pinewood'] }),
    ],
  }
}

const FINANCE = ['financial_aid.view', 'financial_aid.casework', 'financial_aid.rules']
const DEVELOPMENT = ['financial_aid.summary', 'financial_aid.grantors']

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-10T18:00:00Z'))
})
afterEach(() => vi.useRealTimers())

const page = () =>
  render(
    <MemoryRouter initialEntries={['/aid/today']}>
      <AidTodayPage />
    </MemoryRouter>
  )

describe('Camperships: the Today page', () => {
  it('chart/aid-today-burn-up and card/aid-today-week-card render as captured', async () => {
    state.granted = FINANCE
    page()
    await screen.findByText('Committed by week', undefined, CAPTURE_WAIT)
    const chart = screen.getByText('Committed by week').closest('section') as HTMLElement
    const week = screen.getByText('This week').closest('section') as HTMLElement
    expectFixture('chart', 'aid-today-burn-up', normalisedHtml(chart))
    expectFixture('card', 'aid-today-week-card', normalisedOuterHtml(week))
  })

  it('card surfaces: the committed-by-week card renders as captured', async () => {
    state.granted = FINANCE
    page()
    await screen.findByText('Committed by week', undefined, CAPTURE_WAIT)
    const chart = screen.getByText('Committed by week').closest('section') as HTMLElement
    expectFixture('card', 'aid-today-page-156', normalisedOuterHtml(chart))
  })

  it('table/aid-today-development renders as captured', async () => {
    state.granted = DEVELOPMENT
    page()
    const heading = await screen.findByText('By program group', undefined, CAPTURE_WAIT)
    // The report table's own card: the nearest ancestor holding both the heading and a table.
    let card = heading.parentElement as HTMLElement
    while (card.querySelector('table') === null) card = card.parentElement as HTMLElement
    expectFixture('table', 'aid-today-development', normalisedHtml(card))
  })
})
