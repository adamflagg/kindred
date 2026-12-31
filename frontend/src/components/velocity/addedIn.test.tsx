import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { PriorYearSessionSummary, VelocityCurve } from '../../types/velocity'
import { addedInRows, breakdownOf, sessionsOfLength } from './addedIn'
import { AddedInLine } from '../metrics/AddedInLine'
import { LengthLine } from './ComparedWithLine'
import { setSessionNames } from '../../utils/sessionNameBook'

const part = (name: string, applied: number, enrolled: number, folded = true) => ({
  name,
  folded,
  applications_at_current_week: applied,
  final_applications: applied + 10,
  enrolled_at_current_week: enrolled,
  final_enrolled: enrolled + 5,
})

function summary(over: Partial<PriorYearSessionSummary>): PriorYearSessionSummary {
  return {
    year: 2025,
    session_name: 'Session 2',
    session_cm_id: 2,
    current_session_cm_id: 2,
    applications_at_current_week: 44,
    final_applications: 74,
    enrolled_at_current_week: 33,
    final_enrolled: 48,
    ...over,
  }
}

const withParts = summary({
  parts: [
    part('Session 2', 20, 18, false),
    part('Session 2a', 14, 10),
    part('Starter Camp 2', 10, 5),
  ],
})
const session = (id: number, name: string) =>
  ({
    year: 2026,
    session_cm_id: id,
    session_name: name,
    weekly: [],
    daily: [],
  }) as unknown as VelocityCurve

describe('breakdownOf', () => {
  it('splits each figure the way the shared dotted figure reads it', () => {
    expect(breakdownOf(withParts, 'applications', 'same_point')).toEqual([
      { name: 'Session 2', prior: 20, folded: false },
      { name: 'Session 2a', prior: 14, folded: true },
      { name: 'Starter Camp 2', prior: 10, folded: true },
    ])
    expect(breakdownOf(withParts, 'enrolled', 'final')?.map((p) => p.prior)).toEqual([23, 15, 10])
  })

  it('is plain for a session with nothing added in, or nothing yet on that day', () => {
    expect(breakdownOf(summary({}), 'applications', 'same_point')).toBeNull()
    expect(breakdownOf(undefined, 'applications', 'same_point')).toBeNull()
    const none = summary({ parts: [part('Session 2', 20, 18, false), part('Session 2a', 0, 0)] })
    expect(breakdownOf(none, 'applications', 'same_point')).toBeNull()
    expect(breakdownOf(none, 'applications', 'final')).toHaveLength(2)
  })

  it('takes off campers in more than one of them, where any were on that day', () => {
    const repeats = {
      ...part('in more than one', 0, 0, false),
      final_applications: -2,
      final_enrolled: -1,
    }
    const row = summary({ parts: [...(withParts.parts ?? []), repeats] })
    expect(breakdownOf(row, 'applications', 'same_point')?.map((p) => p.name)).toEqual([
      'Session 2',
      'Session 2a',
      'Starter Camp 2',
    ])
    expect(breakdownOf(row, 'applications', 'final')?.at(-1)).toEqual({
      name: 'in more than one',
      prior: -2,
      folded: false,
    })
  })
})

describe('AddedInLine', () => {
  const three = summary({
    session_name: 'Session 3',
    parts: [part('Session 3', 5, 5, false), part('Session 3a', 20, 15)],
  })
  const rows = addedInRows(
    [session(1, 'Session 1'), session(2, 'Session 2'), session(3, 'Closing Session')],
    new Map([
      [1, summary({ session_name: 'Session 1' })],
      [2, withParts],
      [3, three],
    ]),
    'applications',
    'same_point'
  )

  it("names every session added in, under this year's session name, with no hover needed", () => {
    render(<AddedInLine rows={rows} year={2026} priorYear={2025} />)
    expect(screen.getByText(/^To compare fairly,/).textContent).toBe(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14) and Starter Camp 2 (10), and Closing Session also counts Session 3a (20). They ran during the same dates and aren’t offered in 2026.'
    )
  })

  it('is nothing when nothing was added in', () => {
    const { container } = render(<AddedInLine rows={[]} year={2026} priorYear={2025} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('LengthLine', () => {
  const ofLength = [
    summary({ session_name: 'Session 4', applications_at_current_week: 90 }),
    summary({ session_name: 'Session 3a', applications_at_current_week: 20 }),
    summary({ session_name: 'Session 2a', applications_at_current_week: 30 }),
  ]

  it("names last year's sessions of the length, in session order", () => {
    render(
      <LengthLine
        duration="2-week"
        priorYear={2025}
        sessions={sessionsOfLength(ofLength, 'applications', 'same_point')}
        notRun={null}
      />
    )
    expect(screen.getByText(/2-week sessions/).textContent).toBe(
      'A session can change length from one year to the next, so only the total compares. 2025’s 2-week sessions: 2a (30), 3a (20), 4 (90).'
    )
  })

  it('says a season ran none, in the words every page uses', () => {
    render(
      <LengthLine
        duration="2.5-week"
        priorYear={2025}
        sessions={[]}
        notRun="No 2.5-week program in 2025"
      />
    )
    expect(screen.getByText('No 2.5-week program in 2025.')).toBeInTheDocument()
  })
})

describe('a name staff gave a camp session', () => {
  afterEach(() => setSessionNames([]))

  it('is what each season calls its own sessions', () => {
    setSessionNames([
      {
        year: 2026,
        cm_id: 2,
        name: 'Session 2',
        session_type: 'main',
        parent_id: 0,
        short_name: 'Second Session',
        tiny_name: '',
      },
      {
        year: 2025,
        cm_id: 3,
        name: 'Session 2a',
        session_type: 'embedded',
        parent_id: 0,
        short_name: 'Mini Two',
        tiny_name: '',
      },
    ])
    expect(breakdownOf(withParts, 'applications', 'same_point')?.map((p) => p.name)).toEqual([
      'Session 2',
      'Mini Two',
      'Starter Camp 2',
    ])
    const rows = addedInRows(
      [session(2, 'Session 2')],
      new Map([[2, withParts]]),
      'applications',
      'same_point'
    )
    expect(rows[0]?.name).toBe('Second Session')
    expect(rows[0]?.added.map((a) => a.name)).toEqual(['Mini Two', 'Starter Camp 2'])
    expect(
      sessionsOfLength([summary({ session_name: 'Session 2a' })], 'applications', 'same_point')
    ).toEqual([{ name: 'Mini Two', prior: 44 }])
  })
})
