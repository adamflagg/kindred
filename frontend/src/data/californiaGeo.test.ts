/**
 * Tests for californiaGeo data module.
 *
 * Validates region data, polygon boundaries, colors, and
 * existing utility functions (getCityCoords, getCityRegion).
 */

import { describe, it, expect } from 'vitest'
import {
  BAY_AREA_REGIONS,
  BAY_AREA_REGION_POLYGONS,
  getCityCoords,
  getCityRegion,
  type RegionPolygon,
} from './californiaGeo'

// All expected region keys
const REGION_KEYS = ['marin', 'sf', 'peninsula', 'southBay', 'eastBay', 'napaSonoma'] as const

describe('BAY_AREA_REGIONS', () => {
  it('napaSonoma region has expected cities', () => {
    const region = BAY_AREA_REGIONS.napaSonoma
    expect(region.name).toBe('Napa / Sonoma')
    expect(region.cities).toContain('Napa')
    expect(region.cities).toContain('Petaluma')
    expect(region.cities).toContain('Santa Rosa')
    expect(region.cities).toContain('Sonoma')
    expect(region.cities.length).toBeGreaterThanOrEqual(8)
  })
})

describe('BAY_AREA_REGION_POLYGONS', () => {
  it('polygon coordinates are within Bay Area bounds', () => {
    // Bay Area roughly: lat 36.5-39.5, lng -124 to -120.5
    const checkPoint = ([lat, lng]: [number, number]) => {
      expect(lat).toBeGreaterThan(36.5)
      expect(lat).toBeLessThan(39.5)
      expect(lng).toBeGreaterThan(-124)
      expect(lng).toBeLessThan(-120.5)
    }
    for (const key of REGION_KEYS) {
      const poly: RegionPolygon = BAY_AREA_REGION_POLYGONS[key]
      const isMulti = Array.isArray(poly.polygon[0]?.[0])
      if (isMulti) {
        for (const ring of poly.polygon as Array<Array<[number, number]>>) {
          for (const pt of ring) checkPoint(pt)
        }
      } else {
        for (const pt of poly.polygon as Array<[number, number]>) checkPoint(pt)
      }
    }
  })
})

describe('getCityCoords (regression)', () => {
  it('returns coordinates for known CA cities', () => {
    expect(getCityCoords('San Francisco')).toBeDefined()
    expect(getCityCoords('Oakland')).toBeDefined()
    expect(getCityCoords('Palo Alto')).toBeDefined()
  })

  it('handles case-insensitive lookup', () => {
    expect(getCityCoords('san francisco')).toBeDefined()
  })

  it('returns undefined for truly unknown cities', () => {
    expect(getCityCoords('Xyzzyville')).toBeUndefined()
  })

  it('returns coordinates for out-of-state US cities via US_CITY_COORDS', () => {
    // These are NOT in CA_CITY_COORDS but should resolve via US_CITY_COORDS
    expect(getCityCoords('Denver, CO')).toBeDefined()
    expect(getCityCoords('Portland, OR')).toBeDefined()
    expect(getCityCoords('Seattle, WA')).toBeDefined()
    expect(getCityCoords('Chicago, IL')).toBeDefined()
  })

  it('prefers CA_CITY_COORDS over US_CITY_COORDS for Bay Area cities', () => {
    // San Francisco is in both CA_CITY_COORDS and US_CITY_COORDS
    // CA_CITY_COORDS should win (fast path)
    const coords = getCityCoords('San Francisco')
    expect(coords).toBeDefined()
    expect(coords![0]).toBeCloseTo(37.7749, 2) // CA_CITY_COORDS value
  })

  it('handles case-insensitive US city lookup', () => {
    expect(getCityCoords('denver, co')).toEqual(getCityCoords('Denver, CO'))
    expect(getCityCoords('PORTLAND, or')).toEqual(getCityCoords('Portland, OR'))
  })
})

describe('getCityCoords keeps the state in the name', () => {
  it('has Ventura where the city is, under the name families use', () => {
    const [lat, lng] = getCityCoords('Ventura, CA') ?? []
    expect(lat).toBeCloseTo(34.27, 1)
    expect(lng).toBeCloseTo(-119.23, 1)
    expect(getCityCoords('Ventura, IA')).not.toEqual([lat, lng])
  })

  it('has no spot for a town listed only in other states', () => {
    // Woodland Hills is listed in Kentucky, Nebraska and Utah
    expect(getCityCoords('Woodland Hills, CA')).toBeUndefined()
    expect(getCityCoords('Venice, CA')).toBeUndefined()
  })

  it('does not put an out-of-state town on the Bay Area town of the same name', () => {
    expect(getCityCoords('Concord, MA')).toBeUndefined()
    expect(getCityCoords('Belmont, MA')).toBeUndefined()
  })

  it('still finds a California town that only the short California list has', () => {
    expect(getCityCoords('Carmel, CA')).toEqual(getCityCoords('Carmel'))
    expect(getCityCoords('redwood shores, ca')).toEqual(getCityCoords('Redwood Shores'))
  })
})

describe('getCityCoords has no spot for a town abroad', () => {
  // A US town's name ends in its state; a town abroad stands as the family typed it
  it.each([
    'London',
    'Vienna',
    'toronto',
    'Tel Aviv',
    'London, England',
    'Paris, France',
    'Dublin, Ireland',
    'Vancouver, BC',
  ])('%s is not put on an American town of that name', (town) => {
    expect(getCityCoords(town)).toBeUndefined()
  })

  it('leaves the American towns of those names where they are', () => {
    expect(getCityCoords('London, KY')).toEqual([37.1175, -84.0767])
    expect(getCityCoords('Vienna, VA')).toEqual([38.8996, -77.2597])
    expect(getCityCoords('Dublin, CA')).toEqual([37.7161, -121.8963])
  })
})

describe('getCityRegion (regression)', () => {
  it('returns correct regions for known cities', () => {
    expect(getCityRegion('San Rafael')).toBe('marin')
    expect(getCityRegion('San Francisco')).toBe('sf')
    expect(getCityRegion('Palo Alto')).toBe('peninsula')
    expect(getCityRegion('San Jose')).toBe('southBay')
    expect(getCityRegion('Oakland')).toBe('eastBay')
  })

  it('returns napaSonoma for Napa/Sonoma cities', () => {
    expect(getCityRegion('Napa')).toBe('napaSonoma')
    expect(getCityRegion('Petaluma')).toBe('napaSonoma')
    expect(getCityRegion('Santa Rosa')).toBe('napaSonoma')
  })

  it('returns undefined for non-Bay Area cities', () => {
    expect(getCityRegion('Los Angeles')).toBeUndefined()
  })
})
