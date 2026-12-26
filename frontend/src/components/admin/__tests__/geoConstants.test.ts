import { describe, it, expect } from 'vitest'
import { CHIP_TONES } from '../../../kit/chipLooks'
import { geoSourceTone, formatLocation, sourceLabel } from '../geoConstants'

describe('formatLocation', () => {
  it('returns "City, ST" for US entries', () => {
    expect(formatLocation('Oakland', 'CA', 'US')).toBe('Oakland, CA')
  })

  it('returns "City, ST" when country is USA', () => {
    expect(formatLocation('Oakland', 'CA', 'USA')).toBe('Oakland, CA')
  })

  it('returns "City, ST" when country is empty string', () => {
    expect(formatLocation('Oakland', 'CA', '')).toBe('Oakland, CA')
  })

  it('returns "City, ST" when country is undefined', () => {
    expect(formatLocation('Oakland', 'CA', undefined)).toBe('Oakland, CA')
  })

  it('returns "City, Country" for non-US entries', () => {
    expect(formatLocation('London', '', 'GB')).toBe('London, GB')
  })

  it('returns "City, Country" for non-US with state', () => {
    expect(formatLocation('Toronto', 'ON', 'CA')).toBe('Toronto, CA')
  })

  it('uses fallbackName when city is missing for non-US', () => {
    expect(formatLocation('', '', 'GB', 'Westminster Academy')).toBe('Westminster Academy, GB')
  })

  it('returns just country when city and fallback are both empty for non-US', () => {
    expect(formatLocation('', '', 'GB')).toBe('GB')
  })

  it('returns city alone when only city provided', () => {
    expect(formatLocation('Oakland', '', '')).toBe('Oakland')
  })

  it('returns state alone when only state provided', () => {
    expect(formatLocation('', 'CA', '')).toBe('CA')
  })

  it('returns empty string when nothing provided', () => {
    expect(formatLocation('', '', '')).toBe('')
  })
})

describe('geoSourceTone', () => {
  it('keeps every source on its colour; a source from a school list and a verified one are both the one green', () => {
    const expected: Record<string, string> = {
      nces: 'ok',
      pss: 'ok',
      simplemaps: 'sky',
      suggested: 'amber',
      curated: 'purple',
      manual: 'stone',
      verified: 'ok',
      other: 'stone',
    }
    for (const [source, tone] of Object.entries(expected)) {
      expect(geoSourceTone(source), source).toBe(tone)
      expect(tone in CHIP_TONES, tone).toBe(true)
    }
  })

  it('draws curated purple and manual stone', () => {
    expect(CHIP_TONES[geoSourceTone('curated')]).toBe(
      'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300'
    )
    expect(CHIP_TONES[geoSourceTone('manual')]).toBe(
      'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
    )
  })

  it('curated, manual and verified are all different', () => {
    const tones = new Set(['curated', 'manual', 'verified'].map(geoSourceTone))
    expect(tones.size).toBe(3)
  })
})

describe('sourceLabel', () => {
  it('returns "Verified" for verified source', () => {
    expect(sourceLabel('verified')).toBe('Verified')
  })

  it('returns "Manual" for manual source', () => {
    expect(sourceLabel('manual')).toBe('Manual')
  })

  it('returns raw string for unknown source', () => {
    expect(sourceLabel('unknown')).toBe('unknown')
  })
})
