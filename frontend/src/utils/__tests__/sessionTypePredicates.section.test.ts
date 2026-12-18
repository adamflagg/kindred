import { describe, it, expect } from 'vitest'
import {
  SESSION_TYPE_LITERALS,
  registrationSection,
  type RegistrationSection,
} from '../sessionTypePredicates'

const WINDOW: [string, string] = ['2026-06-15', '2026-08-14']
const IN = { start_date: '2026-08-03', end_date: '2026-08-12' }
const OUT = { start_date: '2026-11-03', end_date: '2026-11-05' }

describe('registrationSection (Manage > Registration sections by session type)', () => {
  const expected: Record<string, RegistrationSection> = {
    // Owner, round 5: "AG should go with summer camp", under one Summer heading with main and embedded.
    main: 'summer',
    embedded: 'summer',
    quest: 'quest',
    ag: 'summer',
    teen: 'teen',
    family: 'family',
    adult: 'adult',
    family_adult: 'adult',
    bmitzvah: 'downTheMountain',
    school: 'downTheMountain',
    hebrew: 'downTheMountain',
    other: 'downTheMountain',
  }

  it.each(Object.entries(expected))('%s is in %s', (type, section) => {
    expect(registrationSection({ session_type: type, ...IN }, WINDOW)).toBe(section)
  })

  it('scit and tli inside the summer window are Teen programs', () => {
    expect(registrationSection({ session_type: 'scit', ...IN }, WINDOW)).toBe('teen')
    expect(registrationSection({ session_type: 'tli', ...IN }, WINDOW)).toBe('teen')
  })

  it('scit and tli outside the summer window (or with no window) are Down the Mountain', () => {
    expect(registrationSection({ session_type: 'scit', ...OUT }, WINDOW)).toBe('downTheMountain')
    expect(registrationSection({ session_type: 'tli', ...IN }, null)).toBe('downTheMountain')
  })

  it('an unknown type string goes to Down the Mountain', () => {
    expect(registrationSection({ session_type: 'mystery', ...IN }, WINDOW)).toBe('downTheMountain')
    expect(registrationSection({ session_type: null }, WINDOW)).toBe('downTheMountain')
  })

  it('covers every known session_type literal', () => {
    for (const t of SESSION_TYPE_LITERALS) {
      expect(() => registrationSection({ session_type: t, ...IN }, WINDOW)).not.toThrow()
    }
  })
})
