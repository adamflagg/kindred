/**
 * Form intake B3 (owner 2026-12-08): a registration's CampMinder status as one small square before the session's name,
 * ✓ enrolled (forest), WL waitlisted (amber), ✕ cancelled, withdrawn or no longer registered (stone, round). It sits
 * before text that may wrap, never cuts, and its title says the status in a sentence.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { RegStatusMark } from './RegStatusMark'
import { REG_STATUS_MARK, regStatusOf } from './regStatus'

describe('RegStatusMark', () => {
  it.each([
    ['enrolled', '✓', REG_STATUS_MARK.enrolled],
    ['waitlisted', 'WL', REG_STATUS_MARK.waitlisted],
    ['left', '✕', REG_STATUS_MARK.left],
  ] as const)('%s draws "%s" in its own dress, titled', (status, glyph, dress) => {
    render(<RegStatusMark status={status} title="Enrolled in Session 2" />)
    const mark = screen.getByText(glyph)
    expect(mark.className).toBe(dress)
    expect(mark).toHaveAttribute('title', 'Enrolled in Session 2')
    // never cut, never wraps: a fixed square before the words
    expect(mark).toHaveClass('flex-none', 'inline-flex')
  })

  it('takes forest for enrolled, amber for waitlisted and stone for the rest, from the kit', () => {
    expect(REG_STATUS_MARK.enrolled).toContain('bg-forest-700')
    expect(REG_STATUS_MARK.waitlisted).toContain('bg-amber-100')
    expect(REG_STATUS_MARK.left).toContain('bg-stone-200')
    expect(REG_STATUS_MARK.left).toContain('rounded-full')
  })

  it.each([
    ['enrolled', 'enrolled'],
    ['waitlisted', 'waitlisted'],
    ['cancelled', 'left'],
    ['withdrawn', 'left'],
    ['dismissed', 'left'],
    ['other', 'left'],
    ['not_registered', 'left'],
  ] as const)('the read\'s "%s" draws as %s', (word, status) => {
    expect(regStatusOf(word)).toBe(status)
  })
})
