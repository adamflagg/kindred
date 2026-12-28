import { render, screen, within } from '@testing-library/react'
import { Tent } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { SessionHead } from './SessionHead'

const draw = (more: Partial<Parameters<typeof SessionHead>[0]> = {}) =>
  render(
    <SessionHead
      icon={Tent}
      title="Session 2"
      line={<span>Draft</span>}
      actions={<button>Act</button>}
      {...more}
    />
  )

/** The green band of the Summer and Weekend boards (owner, 2026-12-28, question 287: "2 without numbers"). */
describe('SessionHead', () => {
  it("heads the page on the green band of Camperships' headings, 4px above the tabs", () => {
    draw()
    const root = screen.getByRole('banner')
    expect(root).toHaveClass('mb-1')
    expect(root.firstElementChild).toHaveClass(
      'from-forest-700',
      'to-forest-800',
      'rounded-xl',
      'sm:px-6',
      'sm:py-4'
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Session 2')
    expect(root.querySelector('svg')!.parentElement).toHaveClass(
      'sm:size-[38px]',
      'sm:p-0',
      'flex-none'
    )
  })

  it('keeps the band one height: the second line is 20px, also while it is empty', () => {
    const { container } = draw({ line: undefined })
    expect(container.querySelector('h1 + div')).toHaveClass('h-5')
  })

  it('leaves more room under itself while there are no tabs yet', () => {
    draw({ tabsBelow: false })
    expect(screen.getByRole('banner')).toHaveClass('mb-4')
  })

  it('draws the scenario line under the title and the actions at the right end', () => {
    draw({ tag: <span>Family</span> })
    expect(within(screen.getByRole('heading')).getByText('Family')).toBeInTheDocument()
    expect(screen.getByText('Draft').closest('h1')).toBeNull()
    expect(screen.getByRole('button', { name: 'Act' })).toBeInTheDocument()
  })

  it('says what failed under the band, not between the buttons', () => {
    draw({ alert: 'The check failed' })
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('The check failed')
    expect(alert.previousElementSibling).toHaveClass('from-forest-700')
  })

  it('leaves the paper only for the printed board, and prints its green otherwise', () => {
    const { rerender } = draw()
    const root = screen.getByRole('banner')
    expect(root).not.toHaveClass('print:hidden')
    // White words on a background the browser leaves off the paper would print as nothing.
    expect(root.firstElementChild).toHaveClass('[print-color-adjust:exact]')
    rerender(<SessionHead icon={Tent} title="Session 2" line={null} actions={null} printHidden />)
    expect(root).toHaveClass('print:hidden')
  })
})
