import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { BINDING_TEXT } from './kitStyles'
import { NEGATIVE_INK } from './moneyInk'
import { SentenceParts } from './SentenceParts'

describe('SentenceParts', () => {
  it('draws a figure bold and tabular', () => {
    const { container } = render(<SentenceParts parts={[{ text: '$1,200', kind: 'figure' }]} />)
    const b = container.querySelector('b')
    expect(b?.className).toBe('tabular-nums')
    expect(b).toHaveTextContent('$1,200')
  })

  it('inks a negative figure red', () => {
    const { container } = render(
      <SentenceParts parts={[{ text: '-$300', kind: 'figure', negative: true }]} />
    )
    expect(container.querySelector('b')?.className).toBe(`tabular-nums ${NEGATIVE_INK}`)
    expect(NEGATIVE_INK).toBe('text-red-700 dark:text-red-400')
  })

  it('inks bound words with BINDING_TEXT', () => {
    const { container } = render(
      <SentenceParts parts={[{ text: 'the family cap', kind: 'bound' }]} />
    )
    expect(container.querySelector('span')?.className).toBe(BINDING_TEXT)
  })

  it('adds no wrapper element', () => {
    const { container } = render(
      <SentenceParts
        parts={[
          { text: 'Posted ', kind: 'plain' },
          { text: '$50', kind: 'figure' },
        ]}
      />
    )
    expect(container.firstChild?.nodeType).toBe(Node.TEXT_NODE)
    expect(container.childNodes).toHaveLength(2)
  })
})
