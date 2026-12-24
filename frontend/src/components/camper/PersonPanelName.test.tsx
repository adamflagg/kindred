/**
 * The name every person's side panel leads with. Fictional names only.
 */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PersonPanelName } from './PersonPanelParts'

const text = (first: string, preferred: string | undefined) =>
  render(<PersonPanelName first={first} preferred={preferred} last="Silverbrook" />).container
    .textContent

describe('PersonPanelName', () => {
  it('puts a nickname between the names', () => {
    expect(text('Jacqueline', 'Jacki')).toBe('Jacqueline "Jacki" Silverbrook')
    expect(text('Jacqueline', '"Jacki"')).toBe('Jacqueline "Jacki" Silverbrook')
  })

  it.each([
    ['the same word', 'Jacki', 'Jacki'],
    ['other capitals', 'Jacki', 'jacki'],
    ['a space after it', 'Jacki', 'Jacki '],
    ['a space after the first name', 'Jacki ', 'Jacki'],
    ['a space inside', 'Mary Ann', 'MaryAnn'],
    ['quotes round it', 'Jacki', '"jacki"'],
    ['nothing but a space', 'Jacki', ' '],
    ['none', 'Jacki', undefined],
  ])('prints the first name once: %s', (_label, first, preferred) => {
    expect(text(first, preferred)?.replace(/\s+/g, ' ')).toBe(`${first.trim()} Silverbrook`)
  })
})
