/**
 * The Waitlist and Cancellations nested donuts (#2898): the inner ring lists every gender identity label in the
 * fixed order (#76 a) with the kit's colour tokens, and the outer ring wears the same colour as its gender at the
 * part's opacity (the kit's colours are hex and var(), so shading by parsing an HSL string no longer works).
 */
import { cloneElement, type ReactElement } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { NestedGenderDonut } from './NestedGenderDonut'
import { nestedGenderRings } from './nestedGenderRings'
import { WaitlistGenderChart } from './WaitlistGenderChart'
import { CancellationGenderChart } from './CancellationGenderChart'
import {
  GENDER_BOY_MAN,
  GENDER_GIRL_WOMAN,
  GENDER_NOT_GIVEN,
  GENDER_TRANSGENDER_BOY_MAN,
} from '../camperships/kit/genderIdentity'
import type { GenderBreakdown } from '../../types/metrics'

const tooltipContents: unknown[] = []
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  Tooltip: ({ content }: { content?: unknown }) => {
    tooltipContents.push(content)
    return null
  },
}))

const PARTS = [
  { key: 'no_enrollment', label: 'No Other Sessions', opacity: 1 },
  { key: 'has_enrollment', label: 'Has Other Sessions', opacity: 0.5 },
] as const

const data: GenderBreakdown[] = [
  { gender: 'not given', count: 1, percentage: 10, no_enrollment: 1, has_enrollment: 0 },
  { gender: 'Boy/man', count: 4, percentage: 40, no_enrollment: 1, has_enrollment: 3 },
  { gender: 'Transgender boy/man', count: 1, percentage: 10, no_enrollment: 0, has_enrollment: 1 },
  { gender: 'Girl/woman', count: 4, percentage: 40, no_enrollment: 3, has_enrollment: 1 },
]

describe('nestedGenderRings', () => {
  it('orders the inner ring by the fixed identity order, with display names and kit colours', () => {
    const { inner } = nestedGenderRings(data, PARTS)
    expect(inner.map((d) => [d.name, d.gender, d.color])).toEqual([
      ['Girl/woman', 'Girl/woman', GENDER_GIRL_WOMAN],
      ['Boy/man', 'Boy/man', GENDER_BOY_MAN],
      ['Transgender boy/man', 'Transgender boy/man', GENDER_TRANSGENDER_BOY_MAN],
      ['Not given', 'not given', GENDER_NOT_GIVEN],
    ])
  })

  it('shades the outer ring by opacity on the gender colour, skipping empty parts', () => {
    const { outer } = nestedGenderRings(data, PARTS)
    expect(outer.slice(0, 3).map((d) => [d.name, d.value, d.color, d.opacity])).toEqual([
      ['Girl/woman · No Other Sessions', 3, GENDER_GIRL_WOMAN, 1],
      ['Girl/woman · Has Other Sessions', 1, GENDER_GIRL_WOMAN, 0.5],
      ['Boy/man · No Other Sessions', 1, GENDER_BOY_MAN, 1],
    ])
  })

  it('puts what the parts leave uncounted into the remainder part', () => {
    const rows: GenderBreakdown[] = [{ gender: 'Girl/woman', count: 5, percentage: 100 }]
    const unknown = { key: 'unknown', label: 'Unknown Status', opacity: 1, color: GENDER_NOT_GIVEN }
    expect(nestedGenderRings(rows, PARTS, unknown).outer).toEqual([
      expect.objectContaining({ value: 5, color: GENDER_NOT_GIVEN, part: 'Unknown Status' }),
    ])
  })
})

describe('NestedGenderDonut side table (PM-5 = A)', () => {
  it('keeps a hover tooltip on a slice with its count and its share of all (owner, 2026-12-08)', () => {
    tooltipContents.length = 0
    render(<NestedGenderDonut data={data} parts={PARTS} outerRing="other sessions" />)
    expect(tooltipContents.length).toBeGreaterThan(0)
    const tip = tooltipContents[0] as ReactElement
    render(
      cloneElement(tip, {
        active: true,
        payload: [{ payload: { name: 'Boy/man · Has Other Sessions', value: 3 } }],
      } as object)
    )
    const card = screen.getByText('Boy/man · Has Other Sessions').parentElement!
    // 3 of the 10 campers in the chart
    expect(within(card).getByText('30.0%')).toBeInTheDocument()
    expect(within(card).getByText('3')).toBeInTheDocument()
  })

  const rowsOf = () => within(screen.getByRole('table')).getAllByRole('row')

  it('lists every label on its own row in the fixed order, with its total and each part', () => {
    render(<NestedGenderDonut data={data} parts={PARTS} outerRing="other sessions" />)
    const rows = rowsOf()
    expect(rows).toHaveLength(data.length + 1)
    const cells = (r: HTMLElement) =>
      within(r)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    expect(
      within(rows[0]!)
        .getAllByRole('columnheader')
        .map((c) => c.textContent)
    ).toEqual(['Gender', 'Total', 'No Other Sessions', 'Has Other Sessions'])
    expect(cells(rows[1]!)).toEqual(['Girl/woman', '4', '3', '1'])
    expect(cells(rows[2]!)).toEqual(['Boy/man', '4', '1', '3'])
    // A part with nobody in it reads as a dash, not 0
    expect(cells(rows[3]!)).toEqual(['Transgender boy/man', '1', '–', '1'])
    expect(cells(rows[4]!)).toEqual(['Not given', '1', '1', '–'])
  })

  it('puts each name on the card once: the table replaces the legend', () => {
    render(<NestedGenderDonut data={data} parts={PARTS} outerRing="other sessions" />)
    expect(screen.getAllByText('Transgender boy/man')).toHaveLength(1)
  })

  it('says what the two rings are', () => {
    render(<NestedGenderDonut data={data} parts={PARTS} outerRing="other sessions" />)
    expect(
      screen.getByText(
        "Inner ring: gender. Outer ring: other sessions, shaded by the gender's own colour, as the table shows."
      )
    ).toBeInTheDocument()
  })

  it('opens a label’s drill-down from its row', async () => {
    const onSegmentClick = vi.fn()
    render(
      <NestedGenderDonut
        data={data}
        parts={PARTS}
        outerRing="other sessions"
        onSegmentClick={onSegmentClick}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Transgender boy/man' }))
    expect(onSegmentClick).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'gender', value: 'Transgender boy/man' })
    )
  })

  it('shows its footer line', () => {
    render(
      <NestedGenderDonut
        data={data}
        parts={PARTS}
        outerRing="other sessions"
        footer={<p>the note line</p>}
      />
    )
    expect(screen.getByText('the note line')).toBeInTheDocument()
  })
})

describe('the two tabs keep their parts and pass the footer through', () => {
  it('Waitlist', () => {
    render(<WaitlistGenderChart data={data} footer={<p>waitlist line</p>} />)
    expect(screen.getByRole('columnheader', { name: 'No Other Sessions' })).toBeInTheDocument()
    expect(screen.getByText(/Outer ring: whether they hold another session/)).toBeInTheDocument()
    expect(screen.getByText('waitlist line')).toBeInTheDocument()
    expect(screen.getByText('Not given')).toBeInTheDocument()
  })

  it('Cancellations', () => {
    const rows: GenderBreakdown[] = [
      { gender: 'Girl/woman', count: 3, percentage: 75, was_enrolled: 1, was_waitlisted: 1 },
      { gender: 'self-described', count: 1, percentage: 25, was_applied: 1 },
    ]
    render(<CancellationGenderChart data={rows} footer={<p>cancel line</p>} />)
    // The mock's short column names; the ring note says what the outer ring is
    expect(screen.getByRole('columnheader', { name: 'Enrolled' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Unknown' })).toBeInTheDocument()
    expect(screen.getByText(/Outer ring: status before cancelling/)).toBeInTheDocument()
    expect(screen.getByText('Self-described')).toBeInTheDocument()
    expect(screen.getByText('cancel line')).toBeInTheDocument()
  })
})
