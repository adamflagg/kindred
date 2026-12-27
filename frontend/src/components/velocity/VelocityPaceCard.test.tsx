import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { VelocityPaceCard } from './VelocityPaceCard'
import type { PaceModel, PaceRow } from './velocityPace'

let nextCmId = 1000001
function row(name: string, now: number, prior: number, more: Partial<PaceRow> = {}): PaceRow {
  const change = now - prior
  return {
    cmId: nextCmId++,
    name,
    now,
    prior,
    change,
    level: Math.abs(change) <= 2,
    embedded: false,
    addedIn: false,
    ...more,
  }
}

const model: PaceModel = {
  rows: [
    row('Session 1', 200, 230),
    row('Session 3', 90, 92),
    row('Session 2', 250, 250),
    row('Quest', 1_212, 1_209),
    row('Session 2a', 108, 78, { embedded: true }),
  ],
  counts: { behind: 1, level: 2, ahead: 2, new: 1 },
  scale: 30,
  notOffered: [
    { name: 'Session 5', prior: 40 },
    { name: 'Session 1b', prior: 20 },
  ],
  addedIn: [],
  length: null,
}

const props = {
  model,
  year: 2026,
  priorYear: 2025,
  basis: 'same_point' as const,
  firstNoteN: 2,
  count: 'applications' as const,
}

function rowOf(name: string): HTMLElement {
  const hit = screen.getAllByText(name).find((el) => el.closest('[data-pace-row]'))
  return hit?.closest('[data-pace-row]') as HTMLElement
}

describe('VelocityPaceCard', () => {
  it('heads the card and captions the comparison with its numbered note (#98)', () => {
    render(<VelocityPaceCard {...props} />)
    expect(screen.getByRole('heading', { name: 'Pace vs last year' })).toBeInTheDocument()
    expect(screen.getByText(/vs same registration day last season/)).toHaveTextContent(
      'vs same registration day last season3'
    )
  })

  it('a past season reads final against final', () => {
    render(<VelocityPaceCard {...props} basis="final" />)
    expect(screen.getByText(/2026 final vs 2025 final/)).toBeInTheDocument()
    expect(screen.getByText(/2026’s registration year is over/)).toBeInTheDocument()
  })

  it('shows now vs last under every name, and the change as ▲ / ▼ or level (#94, #93)', () => {
    render(<VelocityPaceCard {...props} />)
    expect(within(rowOf('Session 1')).getByText('200 vs 230')).toBeInTheDocument()
    expect(within(rowOf('Session 1')).getByText('▼ 30')).toBeInTheDocument()
    expect(within(rowOf('Session 3')).getByText('level (−2)')).toBeInTheDocument()
    expect(within(rowOf('Session 2')).getByText('level')).toBeInTheDocument()
    expect(within(rowOf('Quest')).getByText('1,212 vs 1,209')).toBeInTheDocument()
    expect(within(rowOf('Quest')).getByText('▲ 3')).toBeInTheDocument()
    expect(within(rowOf('Session 2a')).getByText('108 vs 78 · embedded')).toBeInTheDocument()
  })

  it('draws a bar to scale for each change outside level, in the kit tokens (#99)', () => {
    render(<VelocityPaceCard {...props} />)
    const behind = rowOf('Session 1').querySelector('[data-pace-bar]') as HTMLElement
    expect(behind.style.width).toBe('50%')
    expect(behind.className).toMatch(/bg-red-600/)
    const ahead = rowOf('Quest').querySelector('[data-pace-bar]') as HTMLElement
    expect(ahead.style.width).toBe('5%')
    expect(ahead.className).toMatch(/bg-forest-600/)
    expect(rowOf('Session 3').querySelector('[data-pace-bar]')).toBeNull()
  })

  it('ranks into two columns (#101)', () => {
    render(<VelocityPaceCard {...props} />)
    const columns = screen.getAllByTestId('pace-column')
    expect(columns).toHaveLength(2)
    expect(
      within(columns[0]!)
        .getAllByText(/^(Session|Quest)/)
        .map((el) => el.textContent)
    ).toEqual(['Session 1', 'Session 3', 'Session 2'])
  })

  it('legend chips count each kind, and the hints are one visible line (#102)', () => {
    render(<VelocityPaceCard {...props} />)
    const legend = screen.getByTestId('pace-legend')
    expect(legend).toHaveTextContent('1 behind2 level2 ahead1 new')
    expect(
      screen.getByText(/^Behind: fewer applications than last season at this point\./)
    ).toHaveTextContent(
      'Behind: fewer applications than last season at this point. Level: within 2 campers of last season2, no bar. Ahead: more. New: didn’t run last season, so no pace to measure, not shown above.'
    )
  })

  it('numbers its notes after the page notes: level, then the comparison', () => {
    render(<VelocityPaceCard {...props} />)
    const notes = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(notes[0]).toMatch(/^2\. Level: a session within 2 campers of last season draws no bar/)
    expect(notes[1]).toMatch(
      /^3\. Same registration day: everyone who had applied by then, in both seasons\./
    )
  })

  it('on Enrolled it compares who was enrolled, in its own words', () => {
    render(<VelocityPaceCard {...props} count="enrolled" />)
    expect(
      screen.getByText(/^Behind: fewer enrolled than last season at this point\./)
    ).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent(
      /^3\. Same registration day: who was enrolled on it, in both seasons\./
    )
  })

  it('lists sessions not offered this year on one line under the card (#96)', () => {
    render(<VelocityPaceCard {...props} />)
    expect(screen.getByText(/^Not offered this year, so not paced:/)).toHaveTextContent(
      'Not offered this year, so not paced: Session 5 (40 last year) · Session 1b (20 last year).'
    )
  })

  it('a row with sessions added in says so, and the foot names them; there is no switch', () => {
    const added: PaceModel = {
      ...model,
      rows: [row('Session 1', 200, 250, { addedIn: true }), row('Session 3', 90, 92)],
      addedIn: [{ cmId: 1, name: 'Session 1', added: [{ name: 'Session 1b', prior: 20 }] }],
      notOffered: [{ name: 'Session 5', prior: 40 }],
    }
    render(<VelocityPaceCard {...props} model={added} />)
    expect(within(rowOf('Session 1')).getByText('200 vs 250 · incl. added')).toBeInTheDocument()
    expect(within(rowOf('Session 3')).getByText('90 vs 92')).toBeInTheDocument()
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, 2025’s Session 1 also counts Session 1b (20), which ran during the same dates and isn’t offered in 2026.'
    )
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('with a length picked, paces the one total and never says a session is not offered', () => {
    const whole = row('All 2-week sessions', 120, 140)
    const sessions = [
      { name: 'Session 2a', prior: 30 },
      { name: 'Session 4', prior: 90 },
    ]
    render(
      <VelocityPaceCard
        {...props}
        model={{
          rows: [whole],
          counts: { behind: 1, level: 0, ahead: 0, new: 0 },
          scale: 20,
          notOffered: [],
          addedIn: [],
          length: { duration: '2-week', sessions },
        }}
      />
    )
    expect(within(rowOf('All 2-week sessions')).getByText('120 vs 140')).toBeInTheDocument()
    expect(screen.getByText(/only the total compares/)).toHaveTextContent(
      '2025’s 2-week sessions: 2a (30), 4 (90).'
    )
    expect(document.body.textContent).not.toMatch(/Not offered|New:|share one scale/)
    expect(screen.queryByTestId('pace-legend')).toBeNull()
  })

  it('names the year when the comparison is not last season', () => {
    render(<VelocityPaceCard {...props} priorYear={2024} />)
    expect(screen.getByRole('heading', { name: 'Pace vs 2024' })).toBeInTheDocument()
    expect(screen.getByText(/vs same registration day in 2024/)).toBeInTheDocument()
    expect(screen.getByText(/^Not offered this year/)).toHaveTextContent('Session 5 (40 in 2024)')
  })
})
