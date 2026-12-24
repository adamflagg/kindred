import { describe, expect, it } from 'vitest'

import { getProgramFromPath, getProgramHomeUrl, keepSeason } from './programUrls'

describe('programUrls', () => {
  describe('getAnalyticsUrl is removed', () => {
    it('should not export getAnalyticsUrl', async () => {
      const mod = await import('./programUrls')
      expect('getAnalyticsUrl' in mod).toBe(false)
    })
  })

  describe('getProgramFromPath', () => {
    it('extracts summer from /summer/ paths', () => {
      expect(getProgramFromPath('/summer/')).toBe('summer')
      expect(getProgramFromPath('/summer/sessions')).toBe('summer')
    })

    it('extracts summer from /summer without trailing slash', () => {
      expect(getProgramFromPath('/summer')).toBe('summer')
    })

    it('extracts weekend from /weekend/ paths', () => {
      expect(getProgramFromPath('/weekend/')).toBe('weekend')
      expect(getProgramFromPath('/weekend/housing')).toBe('weekend')
    })

    it('extracts weekend from /weekend without trailing slash', () => {
      expect(getProgramFromPath('/weekend')).toBe('weekend')
    })

    it('extracts analytics from /analytics paths', () => {
      expect(getProgramFromPath('/analytics')).toBe('analytics')
      expect(getProgramFromPath('/analytics/dashboard')).toBe('analytics')
    })

    it('returns null for non-program paths', () => {
      expect(getProgramFromPath('/admin')).toBeNull()
      expect(getProgramFromPath('/campers')).toBeNull()
      expect(getProgramFromPath('/')).toBeNull()
    })
  })

  describe('getProgramHomeUrl', () => {
    it('returns correct home URL for each program', () => {
      expect(getProgramHomeUrl('summer')).toBe('/summer/sessions')
      // Weekend now has a sessions lander of its own, so its home is the same
      // shape as summer's rather than a bare program root.
      expect(getProgramHomeUrl('weekend')).toBe('/weekend/sessions')
      expect(getProgramHomeUrl('analytics')).toBe('/analytics')
    })
  })

  describe('Camperships URLs (/aid, D5)', () => {
    it('reads the program from an /aid path, and only a real /aid segment', () => {
      expect(getProgramFromPath('/aid')).toBe('aid')
      expect(getProgramFromPath('/aid/requests')).toBe('aid')
      expect(getProgramFromPath('/aide')).toBeNull()
    })

    it('homes at /aid', () => {
      expect(getProgramHomeUrl('aid')).toBe('/aid')
    })
  })
})

describe('keepSeason', () => {
  it('carries the viewed season and nothing else from the page', () => {
    expect(keepSeason('/summer/session/2/campers', '?units=ridge&year=2026')).toBe(
      '/summer/session/2/campers?year=2026'
    )
  })

  it('leaves the path alone when the URL names no season', () => {
    expect(keepSeason('/summer/session/2/campers', '?units=ridge')).toBe(
      '/summer/session/2/campers'
    )
    expect(keepSeason('/summer/session/2/campers', '')).toBe('/summer/session/2/campers')
  })

  it('joins a path that already has a query', () => {
    expect(keepSeason('/session/2/post-check?scenario=abc', '?year=2026')).toBe(
      '/session/2/post-check?scenario=abc&year=2026'
    )
  })
})
