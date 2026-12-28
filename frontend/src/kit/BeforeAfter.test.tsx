import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { BeforeAfter, BeforeAfterRow } from './BeforeAfter'

describe('BeforeAfter', () => {
  it('names the two columns once, over the figures', () => {
    render(
      <BeforeAfter title="How they compare" before="Before" after="After">
        <BeforeAfterRow label="Families to call" before="5" after="4" testId="row" />
      </BeforeAfter>
    )
    const head = screen.getByText('How they compare').parentElement!
    expect([...head.children].map((c) => c.textContent)).toEqual([
      'How they compare',
      'Before',
      'After',
    ])
    expect([...screen.getByTestId('row').children].map((c) => c.textContent)).toEqual([
      'Families to call',
      '5',
      '4',
    ])
  })

  it.each([
    ['up', 'better', 'lucide-trending-up', 'text-emerald-700', 'dark:text-emerald-300'],
    ['down', 'better', 'lucide-trending-down', 'text-emerald-700', 'dark:text-emerald-300'],
    ['up', 'worse', 'lucide-trending-up', 'text-red-600', 'dark:text-red-400'],
    ['down', 'worse', 'lucide-trending-down', 'text-red-600', 'dark:text-red-400'],
  ] as const)('a figure that went %s and is %s says both', (moved, verdict, icon, light, dark) => {
    render(
      <BeforeAfterRow label="L" before="5" after="4" change={{ moved, verdict }} testId="row" />
    )
    const after = screen.getByText('4')
    expect(after).toHaveClass(light, dark)
    expect(after.querySelector('svg')).toHaveClass(icon)
    expect(screen.getByText('5').querySelector('svg')).toBeNull()
  })

  it('a figure that did not change is plain, with no arrow', () => {
    render(<BeforeAfterRow label="L" before="5" after="5 " testId="row" />)
    const after = screen.getByTestId('row').children[2]!
    expect(after).toHaveClass('text-foreground')
    expect(after.querySelector('svg')).toBeNull()
  })

  it('a side that asks for action is red, whatever the arrow says', () => {
    render(
      <BeforeAfterRow
        label="L"
        before="5"
        after="4"
        change={{ moved: 'down', verdict: 'better' }}
        alarm={{ before: true, after: true }}
      />
    )
    expect(screen.getByText('5')).toHaveClass('text-red-600', 'dark:text-red-400')
    expect(screen.getByText('5')).not.toHaveClass('text-muted-foreground')
    expect(screen.getByText('4')).toHaveClass('text-red-600', 'dark:text-red-400')
    expect(screen.getByText('4').querySelector('svg')).toHaveClass('text-emerald-700')
  })

  it('puts the counts behind a share on a line of their own', () => {
    render(<BeforeAfterRow label="L" before="63%" after="48%" detail="37 of 59 before" />)
    expect(screen.getByText('37 of 59 before')).toHaveClass('col-span-3', 'text-xs')
  })
})
