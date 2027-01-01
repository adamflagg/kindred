// Capture proof for family `chip` (03a, commit A): the camper list chips (identity, session, bunk).
import { render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, it, vi } from 'vitest'

import AllCampersView from '../../components/AllCampersView'
import CampersView from '../../components/CampersView'
import type { Bunk, Camper } from '../../types/app-types'
import { createWrapper } from '../../test/testUtils'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

// jsdom has no layout, so the row virtualiser would render nothing: give the viewport a size.
const originalRect = Element.prototype.getBoundingClientRect
afterAll(() => {
  Element.prototype.getBoundingClientRect = originalRect
})
beforeAll(() => {
  for (const [prop, value] of [
    ['clientHeight', 2000],
    ['clientWidth', 1024],
    ['offsetHeight', 2000],
    ['offsetWidth', 1024],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, value })
  }
  Element.prototype.getBoundingClientRect = function (): DOMRect {
    const rect = originalRect.call(this)
    if (rect.width === 0 && rect.height === 0) {
      return {
        ...rect,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 1024,
        bottom: 2000,
        width: 1024,
        height: 2000,
        toJSON: () => ({}),
      }
    }
    return rect
  }
})

// Eight sessions: the session chip colour is a hash of the name, so several names cover the palette.
const SESSION_NAMES = [
  'Session 1',
  'Session 2',
  'Session 3',
  'Session 4',
  'Session 5',
  'Session 6',
  'Session 7',
  'Session 8',
  'Session 9',
  'Session 10',
  'Quest: Pacific Crest',
  'Mini Session',
]
const SESSIONS = SESSION_NAMES.map((name, i) => ({
  id: `pb-s${i}`,
  cm_id: 1000001 + i,
  name,
  session_type: 'main',
  start_date: '2026-06-01',
  end_date: '2026-06-14',
  year: 2026,
  created: '',
  updated: '',
}))

const BUNK_NAMES = ['B-1', 'G-2', 'AG-3', 'Cabin 4', undefined]
const IDENTITIES = ['Boy/Man', 'Girl/Woman', 'Non-binary', 'Boy/Man', 'Girl/Woman']

const CAMPERS: Camper[] = SESSIONS.map((s, i) => {
  const bunk = BUNK_NAMES[i % BUNK_NAMES.length]
  return {
    id: `${100 + i}:${s.cm_id}`,
    name: `Emma Johnson${i}`,
    first_name: 'Emma',
    last_name: `Johnson${i}`,
    age: 12,
    grade: 6,
    grade_name: '6th',
    gender: i % 2 === 0 ? 'M' : 'F',
    person_cm_id: 100 + i,
    session_cm_id: s.cm_id,
    gender_identity_name: IDENTITIES[i % IDENTITIES.length],
    ...(bunk ? { assigned_bunk: `bunk-${i}`, expand: { assigned_bunk: { name: bunk } } } : {}),
    created: '',
    updated: '',
  } as unknown as Camper
})
// One camper also attends a second session, so the additional-session chip renders.
const TWO_SESSION_CAMPERS: Camper[] = [
  ...CAMPERS,
  {
    ...CAMPERS[0],
    id: `100:${SESSIONS[1]?.cm_id}`,
    session_cm_id: SESSIONS[1]?.cm_id,
  } as unknown as Camper,
]

// The session filter's lineage (hooks/useSessionFilter.ts) is not what is under test here.
vi.mock('../../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve(SESSIONS) }) },
}))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => Promise.resolve({ bunks: [], bunkPlans: [] }),
}))
vi.mock('../../utils/transforms', () => ({
  buildCampersFromData: () => TWO_SESSION_CAMPERS,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))

// The ages in the stored captures are those of December 2026, so today is fixed there.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('chip capture 03a: camper lists', () => {
  it('components/AllCampersView.tsx:753 identity, session and bunk chips', async () => {
    const { container } = render(<AllCampersView />, { wrapper: createWrapper() })
    await waitFor(() => {
      if (!screen.queryAllByText('Unassigned').length) throw new Error('rows not rendered yet')
    }, CAPTURE_WAIT)
    expectFixture('chip', 'all-campers-view-rows', normalisedHtml(container))
  })

  it('components/CampersView.tsx:429 identity and bunk chips', async () => {
    const bunks = BUNK_NAMES.filter((n): n is string => !!n).map(
      (name, i) => ({ id: `bunk-${i}`, name }) as unknown as Bunk
    )
    const { container } = render(
      <CampersView
        sessionId="s1"
        session={undefined as never}
        campers={CAMPERS.slice(0, 5)}
        bunks={bunks}
      />,
      { wrapper: createWrapper() }
    )
    await waitFor(() => {
      if (!screen.queryAllByText('Unassigned').length) throw new Error('rows not rendered yet')
    }, CAPTURE_WAIT)
    expectFixture('chip', 'campers-view-rows', normalisedHtml(container))
  })
})
