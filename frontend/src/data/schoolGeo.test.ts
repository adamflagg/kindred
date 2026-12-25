/**
 * Tests for school coordinate lookup.
 *
 * Validates that SCHOOL_COORDS provides lat/lng pairs
 * and getSchoolCoords handles case-insensitive matching.
 */

import { describe, it, expect } from 'vitest'
import { SCHOOL_COORDS, getSchoolCoords } from './schoolGeo'

describe('getSchoolCoords', () => {
  it('returns coordinates for a known school', () => {
    const knownSchool = Object.keys(SCHOOL_COORDS)[0]!
    const coords = getSchoolCoords(knownSchool)
    expect(coords).toBeDefined()
    expect(coords).toHaveLength(2)
  })

  it('returns undefined for an unknown school', () => {
    expect(getSchoolCoords('Xyzzy Academy of Nonsense')).toBeUndefined()
  })

  it('finds a school stored under the name families use, not the state list’s', () => {
    expect(getSchoolCoords('Claire Lilienthal')).toEqual(
      getSchoolCoords('Lilienthal (Claire) Elementary')
    )
  })

  it.each<[string, [number, number]]>([
    ['San Francisco Friends School', [37.769, -122.4229]],
    ['San Francisco Day School', [37.778, -122.4463]],
    ['Stanbridge Academy', [37.5753, -122.3303]],
    ['Ronald C. Wornick Jewish Day School', [37.5579, -122.2667]],
  ])('places %s, whose spellings known_schools.py joins, at its own address', (school, place) => {
    expect(getSchoolCoords(school)).toEqual(place)
  })

  it('is case-insensitive', () => {
    const knownSchool = Object.keys(SCHOOL_COORDS)[0]!
    const upper = getSchoolCoords(knownSchool.toUpperCase())
    const lower = getSchoolCoords(knownSchool.toLowerCase())
    const direct = getSchoolCoords(knownSchool)

    expect(upper).toEqual(direct)
    expect(lower).toEqual(direct)
  })
})
