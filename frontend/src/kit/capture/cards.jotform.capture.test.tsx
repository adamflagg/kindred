// Kit capture 02b (cards): the Jotform admin surfaces: the weekend queue's cards, the per-weekend
// form card and the unresolved-cabin-name queue. Mocks follow JotformQueue*.test.tsx,
// JotformPanel.test.tsx and UnresolvedAliasQueue.test.tsx; data is fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import { JotformFormCard } from '../../components/admin/lodging/JotformFormCard'
import { JotformQueue } from '../../components/admin/lodging/JotformQueue'
import { UnresolvedAliasQueue } from '../../components/admin/lodging/UnresolvedAliasQueue'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import type { JotformFormRowData } from '../../types/jotform'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const act = { mutate: vi.fn(), isPending: false }
const queue = { data: undefined as unknown, isLoading: false, error: null as Error | null }
const pull = { pull: vi.fn(), isPulling: false }
const save = { mutateAsync: vi.fn(), isPending: false }
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformWeekendQueue: () => queue,
  useJotformSubmissionAction: () => act,
  useJotformPull: () => pull,
  useSaveJotformForm: () => save,
}))

const listUnresolvedAliasIssues = vi.fn()
const listLodgingUnits = vi.fn()
const listLodgingAliases = vi.fn()
vi.mock('../../services/lodgingCrud', () => ({
  listUnresolvedAliasIssues: (...args: unknown[]) => listUnresolvedAliasIssues(...args),
  listLodgingUnits: (...args: unknown[]) => listLodgingUnits(...args),
  listLodgingAliases: (...args: unknown[]) => listLodgingAliases(...args),
  mapUnresolvedAlias: vi.fn(),
  extendAliasForIssue: vi.fn(),
  ignoreIngestIssue: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

const WW = 1000002

const filing = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  submission_id: id,
  session_cm_id: WW,
  submitted_name: name,
  submitted_at: '2026-08-31 09:00:00',
  ...extra,
})

const QUEUE = {
  year: 2026,
  unmatched: [
    filing('6600000000000000002', 'Emma Ohnson', {
      match_status: 'unmatched',
      bunking_request: 'Olivia Chen',
      suggestions: [
        {
          kind: 'did_you_mean',
          label: 'Did you mean Emma Johnson?',
          person_cm_id: 1000005,
          guest_name: 'Emma Johnson',
        },
      ],
    }),
  ],
  resolved: [
    filing('6600000000000000003', 'Liam Riley', {
      match_status: 'staff',
      person_cm_id: 1000006,
      guest_name: 'Liam Garcia',
    }),
    filing('6600000000000000004', 'Riley Sam', { match_status: 'ignored', person_cm_id: 0 }),
  ],
  cancelled: [
    filing('6600000000000000012', 'Liam Garcia', {
      match_status: 'cancelled',
      registration_status: 'cancelled',
    }),
  ],
  write_ins: [
    filing('6600000000000000014', 'Olivia Chen', {
      match_status: 'write_in',
      write_in_name: 'Liv C.',
      write_in_unit: 'Fern 1',
    }),
  ],
  write_in_options: [],
  write_in_link_suggestions: [
    {
      option_id: 'u_cedar/Patty Doe',
      unit_id: 'u_cedar',
      unit_name: 'Cedar 3',
      occupant_name: 'Patty Doe',
      submission_id: '6600000000000000020',
      filer_name: 'Pat Doe',
      linked_in: '',
      label: "Link to Pat Doe's filing",
      similar: false,
    },
  ],
  duplicates: [
    {
      person_cm_id: 1000004,
      guest_name: 'Olivia Chen',
      session_cm_id: WW,
      change_kind: 'list',
      submissions: [
        filing('66a', 'Olivia Chen', { match_status: 'auto', bunking_request: 'Emma Johnson' }),
        filing('66b', 'Olivia Chen', {
          match_status: 'auto',
          bunking_request: 'Emma Johnson, Riley Sam',
        }),
      ],
    },
  ],
  guests: [
    {
      person_cm_id: 1000005,
      display_name: 'Emma Johnson',
      session_cm_id: WW,
      has_submission: false,
    },
  ],
}

const FORM_ROW = {
  session_cm_id: WW,
  session_name: "Women's Weekend",
  form_id: '261700000000001',
  form_title: "Women's Weekend 2026",
  field_map: { first_name: '3', last_name: '4', bunking_request: '21' },
  field_map_meta: {
    first_name: { question_id: '3', text: 'First Name', source: 'carried' },
    last_name: { question_id: '4', text: 'Last Name', source: 'guessed' },
  },
  questions: [
    { question_id: '3', text: 'First Name', type: 'control_textbox' },
    { question_id: '4', text: 'Last Name', type: 'control_textbox' },
    { question_id: '21', text: 'Who would you like to room with?', type: 'control_textarea' },
  ],
  enabled: true,
  last_pull_status: 'ok · 3 submissions · 1 matched · 2 unmatched',
  submission_count: 3,
} as unknown as JotformFormRowData

const ALIAS_ISSUE = {
  id: 'q1',
  kind: 'unresolved_alias' as const,
  raw_value: 'North Lodge - 1and2',
  source_field: 'Family Camp Cabin',
  year: 2026,
  household_cm_id: 0,
  person_cm_id: 0,
  suggested_session: '',
  candidate_session_cm_ids: [],
  occurrences: 4,
  resolved_alias: '',
  first_seen: '2026-07-31 03:31:18.711Z',
  last_seen: '2026-07-31 10:04:24.058Z',
  is_resolved: false,
  resolution_note: '',
}

const YEAR_CONTEXT: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026],
  isTransitioning: false,
  isYearReady: true,
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CurrentYearContext.Provider value={YEAR_CONTEXT}>{children}</CurrentYearContext.Provider>
    </QueryClientProvider>
  )
}

describe('card surfaces: jotform admin', () => {
  it('card-jotform-queue', () => {
    queue.data = QUEUE
    const { container } = render(<JotformQueue year={2026} sessionCmId={WW} scenario="" />)
    const pick = (testId: string): Element => {
      const el = container.querySelector(`[data-testid="${testId}"]`)
      if (!el) throw new Error(`${testId} not found`)
      return el
    }
    const needs = Array.from(container.querySelectorAll('section.card-lodge')).find((s) =>
      s.textContent.includes('Needs a guest')
    )
    const dupes = Array.from(container.querySelectorAll('section.card-lodge')).find((s) =>
      s.textContent.includes('Filed more than once')
    )
    if (!needs || !dupes) throw new Error('queue cards not found')
    expectFixture('card', 'jotform-queue-634', normalisedOuterHtml(needs))
    expectFixture('card', 'jotform-queue-702', normalisedOuterHtml(dupes))
    expectFixture('card', 'jotform-queue-502', normalisedOuterHtml(pick('jotform-suggested-links')))
    expectFixture(
      'card',
      'jotform-queue-444',
      ['jotform-staff-links', 'jotform-write-ins', 'jotform-cancelled', 'jotform-ignored']
        .map((id) => normalisedOuterHtml(pick(id)))
        .join('\n')
    )
  })

  it('card-jotform-form-card', () => {
    const { container } = render(<JotformFormCard row={FORM_ROW} year={2026} />, { wrapper })
    const card = container.querySelector('section.card-lodge')
    if (!card) throw new Error('form card not found')
    expectFixture('card', 'jotform-form-card-142', normalisedOuterHtml(card))
  })

  it('card-unresolved-alias-queue', async () => {
    listUnresolvedAliasIssues.mockResolvedValue([ALIAS_ISSUE])
    listLodgingUnits.mockResolvedValue([])
    listLodgingAliases.mockResolvedValue([])
    const { container } = render(<UnresolvedAliasQueue />, { wrapper })
    await screen.findByText('North Lodge - 1and2', undefined, CAPTURE_WAIT)
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('alias queue card not found')
    expectFixture('card', 'unresolved-alias-queue-128', normalisedOuterHtml(card))
  })
})
