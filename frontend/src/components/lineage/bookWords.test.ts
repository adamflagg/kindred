import { describe, expect, it } from 'vitest'
import { session, unlinked } from '../../test/explorerSession'
import { captionOf, dueWords, edgeWords, riderWords, untrackedWords, yearTitle } from './bookWords'
import { PAYLOAD } from './testPayload'
import { storeSessionNames } from '../../test/sessionNames'

storeSessionNames()

const SEASONS = PAYLOAD.seasons

describe('edgeWords', () => {
  it('says which season is at the end, and which side it stays on', () => {
    expect(edgeWords(SEASONS, 'right')).toBe('2027 is the newest season: it stays on the right.')
    expect(edgeWords(SEASONS, 'left')).toBe('2022 is the first season shown: it stays on the left.')
  })
})

describe('yearTitle', () => {
  it.each([
    [2025, 2025, '2025 is the left page. Click to move it to the right page (2024 | 2025).'],
    [2025, 2026, '2026 is the right page. Click to move it to the left page (2026 | 2027).'],
    [2025, 2023, 'Show 2023 | 2024: 2023 on the left page.'],
    [2022, 2025, 'Show 2024 | 2025: 2025 on the right page.'],
    [2026, 2027, '2027 is the newest season: it stays on the right.'],
    [2022, 2022, '2022 is the first season shown: it stays on the left.'],
  ])('with %i on the left page, %i', (left, year, words) => {
    expect(yearTitle(SEASONS, left, year, '')).toBe(words)
  })

  it('adds what the season still needs', () => {
    expect(yearTitle(SEASONS, 2022, 2025, '2 to link')).toBe(
      'Show 2024 | 2025: 2025 on the right page. 2 to link in 2025.'
    )
  })
})

describe('dueWords', () => {
  it('names to link and to check apart, by season and by tab, and is empty with neither', () => {
    const all = [
      unlinked(2027, 9100001),
      unlinked(2027, 9100002),
      unlinked(2027, 9100003, { tab: 'quest' }),
      session(2027, 9100004, { check: 'renamed' }),
    ]
    expect(dueWords(all, 2027)).toBe('3 to link, 1 to check')
    expect(dueWords(all, 2027, 'summer')).toBe('2 to link, 1 to check')
    expect(dueWords(all, 2027, 'quest')).toBe('1 to link')
    expect(dueWords(all, 2026)).toBe('')
  })
})

describe('captionOf', () => {
  it('names the right page by whether it is the newest season, and the left page always the same', () => {
    expect(captionOf('newer', 2027, 2027)).toBe('This season')
    expect(captionOf('newer', 2026, 2027)).toBe('Viewing')
    expect(captionOf('older', 2026, 2027)).toBe('Season before')
  })
})

describe('riderWords', () => {
  it('names an AG cabin by the short name the app uses, and an adult registration in words', () => {
    expect(
      riderWords(
        [
          { name: 'All-Gender Cabin-Session 2 (7th & 8th grades)', session_type: 'ag' },
          { name: 'Adult Reg: Weekend 1', session_type: 'family_adult' },
        ],
        2027
      )
    ).toBe('with AG 2 (7-8), adult registration')
  })
})

describe('untrackedWords', () => {
  it('counts the types with no history in words staff use, then what rides with a parent', () => {
    expect(untrackedWords(PAYLOAD, 2027)).toBe(
      'Not tracked here in 2027: 1 other, 4 Hebrew, 2 Family School, 2 AG cabins with no parent session, 1 adult registration with no parent session. 2 AG cabins and adult registrations ride with their parent session, not as lineages.'
    )
  })

  it('says nothing is left out, and says one rider in the singular', () => {
    expect(untrackedWords(PAYLOAD, 2026)).toBe('Not tracked here in 2026: nothing.')
    const one = {
      ...PAYLOAD,
      sessions: [session(2026, 9100001, { riders: [{ name: 'AG', session_type: 'ag' }] })],
    }
    expect(untrackedWords(one, 2026)).toBe(
      'Not tracked here in 2026: nothing. 1 AG cabin rides with its parent session, not as a lineage.'
    )
  })

  it('spells out a type it has no word for, and one with no type at all', () => {
    const odd = { ...PAYLOAD, untracked: { '2026': { '': 1, day_camp: 2 } } }
    expect(untrackedWords(odd, 2026)).toBe('Not tracked here in 2026: 2 day camp, 1 with no type.')
  })
})
