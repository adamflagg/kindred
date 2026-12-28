/**
 * The name every person's side panel leads with. Fictional names only.
 */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PersonPanelName } from './PersonPanelParts'

const text = (first: string, preferred: string | undefined) =>
  render(<PersonPanelName first={first} preferred={preferred} last="Umber" />).container.textContent

describe('PersonPanelName', () => {
  it('puts a nickname between the names', () => {
    expect(text('Margaret', 'Maggie')).toBe('Margaret "Maggie" Umber')
    expect(text('Margaret', '"Maggie"')).toBe('Margaret "Maggie" Umber')
  })

  it('puts one there that is the last name too', () => {
    expect(text('Margaret', 'Umber')).toBe('Margaret "Umber" Umber')
  })

  it.each([
    ['the same word', 'Maggie', 'Maggie'],
    ['other capitals', 'Maggie', 'maggie'],
    ['a space after it', 'Maggie', 'Maggie '],
    ['a space after the first name', 'Maggie ', 'Maggie'],
    ['a space inside', 'Anna Lise', 'AnnaLise'],
    ['quotes round it', 'Maggie', '"maggie"'],
    ['nothing but a space', 'Maggie', ' '],
    ['none', 'Maggie', undefined],
  ])('prints the first name once: %s', (_label, first, preferred) => {
    expect(text(first, preferred)?.replace(/\s+/g, ' ')).toBe(`${first.trim()} Umber`)
  })
})
