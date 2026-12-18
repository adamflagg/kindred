import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { SplitPane } from './SplitPane'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')

describe('SplitPane', () => {
  it('split: two scroll columns with the rule on the left one', () => {
    const { container } = render(
      <SplitPane
        left={<span>Left</span>}
        right={<span>Right</span>}
        leftTestId="left-panel"
        rightTestId="right-panel"
      />
    )
    expect(classSet(container.firstElementChild!)).toEqual(set('grid min-h-0 flex-1 grid-cols-2'))
    expect(classSet(screen.getByTestId('left-panel'))).toEqual(
      set('border-border space-y-4 overflow-y-auto border-r p-3')
    )
    expect(classSet(screen.getByTestId('right-panel'))).toEqual(set('overflow-y-auto p-3'))
    expect(screen.getByText('Left').parentElement).toBe(screen.getByTestId('left-panel'))
  })

  it('split: no test ids when none are given', () => {
    const { container } = render(<SplitPane left="a" right="b" />)
    expect(container.querySelectorAll('[data-testid]').length).toBe(0)
  })
})
