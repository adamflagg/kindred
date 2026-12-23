import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AddedInLine, type AddedInRow } from './AddedInLine'

const row = (name: string, ...added: Array<[string, number]>): AddedInRow => ({
  cmId: Number(name.replace(/\D/g, '')),
  name,
  added: added.map(([session, prior]) => ({ name: session, prior })),
})
const words = (rows: AddedInRow[]) =>
  render(<AddedInLine rows={rows} year={2027} priorYear={2026} />).container.textContent

describe('AddedInLine', () => {
  it('says in a sentence which session was added, how many, and why', () => {
    expect(words([row('Session 2', ['Session 1b', 36])])).toBe(
      'To compare fairly, 2026’s Session 2 also counts Session 1b (36), which ran during the same dates and isn’t offered in 2027.'
    )
  })

  it('reads as a sentence with several sessions added to one', () => {
    expect(words([row('Session 2', ['Session 2a', 14], ['Starter Camp 2', 1010])])).toBe(
      'To compare fairly, 2026’s Session 2 also counts Session 2a (14) and Starter Camp 2 (1,010). They ran during the same dates and aren’t offered in 2027.'
    )
  })

  it('and with sessions added to two or three', () => {
    const two = [row('Session 2', ['Session 1b', 36]), row('Session 3', ['Session 3a', 32])]
    expect(words(two)).toBe(
      'To compare fairly, 2026’s Session 2 also counts Session 1b (36), and Session 3 also counts Session 3a (32). They ran during the same dates and aren’t offered in 2027.'
    )
    expect(words([...two, row('Session 4', ['Session 4a', 5])])).toBe(
      'To compare fairly, 2026’s Session 2 also counts Session 1b (36), Session 3 also counts Session 3a (32), and Session 4 also counts Session 4a (5). They ran during the same dates and aren’t offered in 2027.'
    )
  })

  it('is not there when nothing was added', () => {
    expect(words([])).toBe('')
  })
})
