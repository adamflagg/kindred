import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { SidesGroup, SidesList, SidesRow } from './SidesList'

describe('SidesList', () => {
  it('names both sides once, over their columns, and stays put while the list scrolls', () => {
    render(
      <SidesList heading="Write-ins" sides={['In this plan', 'In CampMinder']}>
        <SidesGroup tone="amber" count={1} title="Different cabin">
          <SidesRow lead="Rowan Thornquist" sides={['Beta 1', 'Beta 2']} testId="row" />
        </SidesGroup>
      </SidesList>
    )
    const head = screen.getByText('In this plan').parentElement!
    expect([...head.children].map((c) => c.textContent)).toEqual([
      'Write-ins',
      'In this plan',
      'In CampMinder',
    ])
    expect(head).toHaveClass('sticky', 'top-0', 'bg-card')
    const cells = [...screen.getByTestId('row').children].map((c) => c.textContent)
    expect(cells).toEqual(['Rowan Thornquist', 'Beta 1', 'Beta 2'])
  })

  it('draws no head and one column for a list with no sides', () => {
    render(
      <SidesList>
        <SidesGroup tone="ok" count={1} title="Added">
          <SidesRow lead="Kitchen crew" testId="row" />
        </SidesGroup>
      </SidesList>
    )
    expect(screen.queryByText('In this plan')).toBeNull()
    expect(screen.getByTestId('row').children).toHaveLength(1)
    expect(screen.getByTestId('row').className).not.toContain('grid-cols')
  })

  it('wraps a long name and a long place instead of cutting them', () => {
    render(<SidesRow lead="A very long name" sides={['A long place', '']} testId="row" />)
    for (const cell of screen.getByTestId('row').children) {
      expect(cell.className).toContain('break-words')
      expect(cell.className).not.toContain('truncate')
    }
  })
})

describe('SidesGroup', () => {
  it.each([
    ['amber', 'bg-amber-100/70', 'dark:bg-amber-900/25'],
    ['ok', 'bg-emerald-100/70', 'dark:bg-emerald-900/25'],
    ['red', 'bg-red-100/60', 'dark:bg-red-900/25'],
    ['stone', 'bg-muted/60', 'text-muted-foreground'],
  ] as const)('puts the count in the %s heading, before its words', (tone, light, dark) => {
    render(
      <SidesGroup tone={tone} count={1234} title="Different cabin" aside="9 of them" testId="group">
        <i>rows</i>
      </SidesGroup>
    )
    const heading = within(screen.getByTestId('group')).getByRole('heading')
    expect(heading.textContent).toBe('1,234Different cabin9 of them')
    expect(heading.className).toContain(light)
    expect(heading.className).toContain(dark)
    expect(screen.getByText('rows')).toBeInTheDocument()
  })

  it('opens and closes from anywhere on the heading when it starts closed', () => {
    render(
      <SidesGroup tone="stone" count={10} title="The same in both" startsClosed>
        <i>rows</i>
      </SidesGroup>
    )
    const toggle = screen.getByRole('button', { name: /10\s*The same in both/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('rows')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('rows')).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.queryByText('rows')).toBeNull()
  })

  it('is no button when it has nothing to open', () => {
    render(<SidesGroup tone="amber" count={2} title="Replaced" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
