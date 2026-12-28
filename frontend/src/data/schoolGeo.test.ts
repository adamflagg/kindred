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

  // One dot per name, and the state has several schools of each of these.
  it.each<[string, string, [number, number]]>([
    ['Green Valley Elementary', 'Danville', [37.8334, -121.9794]],
    ['Happy Valley Elementary', 'Lafayette', [37.9045, -122.1419]],
    ['Mckinley Elementary', 'San Francisco', [37.767, -122.4364]],
    ['Ohlone Elementary', 'Palo Alto', [37.439, -122.1235]],
    ['Redwood High', 'Larkspur', [37.938, -122.5242]],
  ])('places %s in %s, near the families who join it', (school, _town, place) => {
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

  it("keeps the s after an apostrophe small, as the server's list does", () => {
    expect(Object.keys(SCHOOL_COORDS).filter((name) => /[a-z]['’]S\b/.test(name))).toEqual([])
  })
})
