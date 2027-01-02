/**
 * Registration › Overview reads gender identity (#2898): every label in the donuts and the comparison table, the
 * five groups in the stacked bars (#75 a) with the Another identity line, and ruling 58's Gender field count as a
 * visible line under each chart (#72 a) and a page-foot note, never at 0 (#73 a).
 */
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import RegistrationOverview from './RegistrationOverview'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useMetricsSession } from '../../../hooks/useMetricsSession'

vi.mock('../../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../../hooks/useOverviewPairs', () => ({
  useOverviewPairs: () => ({ data: undefined }),
}))

const base = {
  total_waitlisted: 0,
  total_cancelled: 0,
  by_grade: [],
  by_session: [],
  by_years_at_camp: [],
  new_vs_returning: {
    new_count: 0,
    returning_count: 0,
    new_percentage: 0,
    returning_percentage: 0,
  },
}

const y2018 = {
  ...base,
  year: 2018,
  total_enrolled: 20,
  gender_fallback_count: 12,
  by_gender: [
    { gender: 'Girl/woman', count: 10, percentage: 50 },
    { gender: 'Boy/man', count: 7, percentage: 35 },
    { gender: 'Transgender boy/man', count: 2, percentage: 10 },
    { gender: 'not given', count: 1, percentage: 5 },
  ],
  by_gender_grade: [
    { grade: 5, total: 12, by_gender: { 'Girl/woman': 6, 'Boy/man': 5, 'Transgender boy/man': 1 } },
    {
      grade: 6,
      total: 8,
      by_gender: { 'Girl/woman': 4, 'Boy/man': 2, 'Transgender boy/man': 1, 'not given': 1 },
    },
  ],
  by_gender_by_session_length: [
    {
      length_category: '2-week',
      total: 20,
      by_gender: { 'Girl/woman': 10, 'Boy/man': 7, 'Transgender boy/man': 2, 'not given': 1 },
    },
  ],
}

const y2017 = {
  ...y2018,
  year: 2017,
  total_enrolled: 18,
  gender_fallback_count: 15,
  by_gender: [
    { gender: 'Girl/woman', count: 10, percentage: 55.6 },
    { gender: 'Boy/man', count: 8, percentage: 44.4 },
  ],
}

vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2018 })),
}))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), drilldownModal: null })),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: vi.fn(),
}))

function setup(compareYear: number | null, primary = y2018, comparison = y2017) {
  vi.mocked(useMetricsSession).mockReturnValue({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear,
    isComparing: compareYear !== null,
    durationParam: undefined,
    filterOptions: {},
  } as unknown as ReturnType<typeof useMetricsSession>)
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary: { data: primary, isLoading: false, error: null, refetch: vi.fn() },
    comparison: compareYear === null ? null : { data: comparison, isPlaceholderData: false },
  } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  return render(<RegistrationOverview />)
}

function card(title: string): HTMLElement {
  const heading = screen.getByRole('heading', { name: new RegExp(`^${title}\\d*$`) })
  return heading.closest('.card-lodge') as HTMLElement
}

describe('Registration › gender identity (#2898)', () => {
  it('states the Gender field count under the gender chart, numbered, and defines Gender at the page foot', () => {
    setup(null)
    // PM-6 = A: short under the pie, the note number last; the page foot holds the rest
    const line = within(card('Enrollment by Gender')).getByText(/counted by the Gender field/)
    expect(line.textContent).toBe('12 campers counted by the Gender field.2')
    expect(
      screen.getByText(/gender identity from CampMinder; a write-in counts as Self-described/)
        .textContent
    ).toContain('12 campers in 2018 with no gender identity answer are counted by the Gender field')
  })

  it('folds the stacked bars into the groups; the Another identity words go to the page foot (owner, 2026-12-08)', () => {
    setup(null)
    const grade = card('Gender by Grade')
    expect(within(grade).getByText('Another identity', { selector: 'span' })).toBeInTheDocument()
    expect(within(grade).getByText('No answer', { selector: 'span' })).toBeInTheDocument()
    expect(within(grade).queryByText('Transgender boy/man', { selector: 'span' })).toBeNull()
    // PM-6 = A: no long "Another identity = ..." line on the card, so the card stays no taller than its row-mate
    expect(
      [...grade.querySelectorAll('p')].some((p) => p.textContent.includes('Another identity ='))
    ).toBe(false)
    // one short line, the same one the gender donut carries, and a note number on the title
    expect(within(grade).getByText(/counted by the Gender field/).textContent).toBe(
      '12 campers counted by the Gender field.2'
    )
    expect(
      within(grade)
        .getByRole('heading', { name: /Gender by Grade/ })
        .querySelector('sup')?.textContent
    ).toBe('2')
    // the page foot holds the words, with the counts
    const note = screen.getByText(/gender identity from CampMinder/)
    expect(note.textContent).toContain('Another identity: Transgender boy/man 2')
    expect(note.textContent).toContain('No answer: Prefer not to answer + Not given')
  })

  it('still numbers a page-foot note for Another identity when no camper fell back', () => {
    setup(null, { ...y2018, gender_fallback_count: 0 })
    const grade = card('Gender by Grade')
    expect(grade.querySelector('h3 sup')?.textContent).toBe('2')
    expect(screen.getByText(/gender identity from CampMinder/).textContent).toContain(
      'Another identity: Transgender boy/man 2'
    )
  })

  it('lists every label on the comparison table, with both seasons on its note line', () => {
    setup(2017)
    const table = card('Gender Comparison')
    expect(within(table).getByText('Transgender boy/man')).toBeInTheDocument()
    expect(within(table).getByText('Not given')).toBeInTheDocument()
    expect(within(table).getByText(/: campers with no gender identity answer/).textContent).toBe(
      '2 12 in 2018 and 15 in 2017: campers with no gender identity answer, counted by the Gender field.'
    )
  })

  it('ends the comparison table at its last row when no camper fell back: no empty strip (owner, 2027-01-01)', () => {
    setup(2017, { ...y2018, gender_fallback_count: 0 }, { ...y2017, gender_fallback_count: 0 })
    expect(card('Gender Comparison').lastElementChild?.querySelector('table')).not.toBeNull()
  })

  it('draws no note line and no note when no camper fell back (#73 a)', () => {
    setup(null, { ...y2018, gender_fallback_count: 0 })
    expect(screen.queryByText(/counted by the Gender field/)).toBeNull()
  })
})
