import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AddedInLine, AddedInSeasonsLine, type AddedInRow } from './AddedInLine'
import { setSessionNames } from '../../utils/sessionNameBook'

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

describe('AddedInSeasonsLine', () => {
  const inside = (year: number, ...added: Array<[string, number]>) => ({
    year,
    added: added.map(([session, prior]) => ({ name: session, prior })),
  })
  const seasons = (...read: Array<ReturnType<typeof inside>>) =>
    render(<AddedInSeasonsLine name="Session 2" year={2027} seasons={read} />).container.textContent

  it('names what each earlier season added, the newest first', () => {
    expect(
      seasons(
        inside(2024),
        inside(2025, ['Session 2a', 24]),
        inside(2026, ['Session 2a', 14], ['Starter Camp 2', 1010])
      )
    ).toBe(
      'To compare fairly, earlier seasons of Session 2 also count sessions that ran during the same dates and aren’t offered in 2027: Session 2a (14) and Starter Camp 2 (1,010) in 2026, and Session 2a (24) in 2025.'
    )
  })

  it('reads as a list with three seasons', () => {
    expect(
      seasons(
        inside(2024, ['Session 2a', 5]),
        inside(2025, ['Session 2a', 6]),
        inside(2026, ['Session 2a', 7])
      )
    ).toMatch(
      /: Session 2a \(7\) in 2026, Session 2a \(6\) in 2025, and Session 2a \(5\) in 2024\.$/
    )
  })

  it('with one season it is the sentence the other pages show', () => {
    expect(seasons(inside(2025), inside(2026, ['Session 1b', 36]))).toBe(
      'To compare fairly, 2026’s Session 2 also counts Session 1b (36), which ran during the same dates and isn’t offered in 2027.'
    )
  })

  it("ends with the page's own note, however many seasons added one", () => {
    const noted = (...read: Array<ReturnType<typeof inside>>) =>
      render(<AddedInSeasonsLine name="Session 2" year={2027} seasons={read} note="A note." />)
        .container.textContent
    expect(noted(inside(2025, ['Session 2a', 24]), inside(2026, ['Session 2a', 14]))).toBe(
      'To compare fairly, earlier seasons of Session 2 also count sessions that ran during the same dates and aren’t offered in 2027: Session 2a (14) in 2026, and Session 2a (24) in 2025. A note.'
    )
    expect(noted(inside(2026, ['Session 1b', 36]))).toBe(
      'To compare fairly, 2026’s Session 2 also counts Session 1b (36), which ran during the same dates and isn’t offered in 2027. A note.'
    )
    expect(noted(inside(2026))).toBe('')
  })

  describe('with several sessions picked (#3513)', () => {
    const joined = (year: number, ...added: Array<[string, number, number]>) => ({
      year,
      added: added.map(([name, prior, added_to]) => ({ name, prior, added_to })),
    })
    const several = (...read: Array<ReturnType<typeof joined>>) =>
      render(
        <AddedInSeasonsLine
          name={(cmId) => `Session ${String(cmId - 1000)}`}
          year={2027}
          seasons={read}
        />
      ).container.textContent

    it('says which picked session each one was added to', () => {
      expect(
        several(
          joined(2025, ['Session 2a', 24, 1002]),
          joined(2026, ['Session 2a', 14, 1002], ['Session 3a', 9, 1003])
        )
      ).toBe(
        'To compare fairly, earlier seasons also count sessions that ran during the same dates and aren’t offered in 2027: Session 2a (14) with Session 2 and Session 3a (9) with Session 3 in 2026, and Session 2a (24) with Session 2 in 2025.'
      )
    })

    it('reads as the one-season line does when one season added any', () => {
      expect(
        several(joined(2025), joined(2026, ['Session 2a', 14, 1002], ['Session 3a', 9, 1003]))
      ).toBe(
        'To compare fairly, 2026’s Session 2 also counts Session 2a (14), and Session 3 also counts Session 3a (9). They ran during the same dates and aren’t offered in 2027.'
      )
    })

    it('reads as one session does when only one of them had any', () => {
      expect(
        several(joined(2025, ['Session 2a', 24, 1002]), joined(2026, ['Session 2a', 14, 1002]))
      ).toBe(
        'To compare fairly, earlier seasons of Session 2 also count sessions that ran during the same dates and aren’t offered in 2027: Session 2a (14) in 2026, and Session 2a (24) in 2025.'
      )
    })
  })

  it('is not there when no season added one', () => {
    expect(seasons(inside(2025), inside(2026))).toBe('')
  })

  describe('an added session staff gave a short name', () => {
    afterEach(() => setSessionNames([]))

    it('goes by it, each season by its own', () => {
      setSessionNames([
        {
          ...{ year: 2026, cm_id: 1000201, name: 'Session 2a', session_type: 'embedded' },
          ...{ parent_id: 0, short_name: 'Mini Two', tiny_name: '' },
        },
      ])
      expect(seasons(inside(2026, ['Session 2a', 14]))).toContain('also counts Mini Two (14)')
      expect(seasons(inside(2025, ['Session 2a', 24]), inside(2026, ['Session 2a', 14]))).toContain(
        ': Mini Two (14) in 2026, and Session 2a (24) in 2025.'
      )
    })
  })
})
