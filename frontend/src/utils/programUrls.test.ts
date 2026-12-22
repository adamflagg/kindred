import { describe, expect, it } from 'vitest'

import {
  isProgramRoute,
  getProgramFromPath,
  getProgramUrl,
  getProgramHomeUrl,
  removeProgramPrefix,
  getSummerUrl,
  getWeekendUrl,
  getSessionUrl,
  getCamperUrl,
  getAllCampersUrl,
  getUsersUrl,
  getUserUrl,
  getSessionsListUrl,
  keepSeason,
} from './programUrls'

describe('programUrls', () => {
  describe('getAnalyticsUrl is removed', () => {
    it('should not export getAnalyticsUrl', async () => {
      const mod = await import('./programUrls')
      expect('getAnalyticsUrl' in mod).toBe(false)
    })
  })

  describe('isProgramRoute', () => {
    it('matches /summer/ with trailing slash', () => {
      expect(isProgramRoute('/summer/')).toBe(true)
      expect(isProgramRoute('/summer/sessions')).toBe(true)
    })

    it('matches /summer without trailing slash', () => {
      expect(isProgramRoute('/summer')).toBe(true)
    })

    it('matches /weekend/ with trailing slash', () => {
      expect(isProgramRoute('/weekend/')).toBe(true)
      expect(isProgramRoute('/weekend/housing')).toBe(true)
    })

    it('matches /weekend without trailing slash', () => {
      expect(isProgramRoute('/weekend')).toBe(true)
    })

    it('matches /analytics paths', () => {
      expect(isProgramRoute('/analytics')).toBe(true)
      expect(isProgramRoute('/analytics/dashboard')).toBe(true)
    })

    it('does not match other paths', () => {
      expect(isProgramRoute('/admin')).toBe(false)
      expect(isProgramRoute('/campers')).toBe(false)
      expect(isProgramRoute('/')).toBe(false)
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

  describe('getProgramUrl', () => {
    it('prepends program prefix for program routes', () => {
      expect(getProgramUrl('sessions', 'summer')).toBe('/summer/sessions')
      expect(getProgramUrl('/sessions', 'summer')).toBe('/summer/sessions')
    })

    it('does not prepend for shared routes', () => {
      expect(getProgramUrl('campers', 'summer')).toBe('/campers')
      expect(getProgramUrl('user', 'summer')).toBe('/user')
      expect(getProgramUrl('users', 'summer')).toBe('/users')
      expect(getProgramUrl('camper/123', 'summer')).toBe('/camper/123')
    })

    // /admin was folded into /manage as one top-level nav tab (nav
    // consolidation, #1895/#450) and then retired outright — so 'manage' takes
    // the shared-route slot 'admin' used to hold, and an admin path now gets
    // the ordinary program prefix like any other unknown route.
    it('does not prepend for the manage route either', () => {
      expect(getProgramUrl('manage', 'summer')).toBe('/manage')
      expect(getProgramUrl('manage/sync', 'weekend')).toBe('/manage/sync')
    })

    it('no longer treats the retired admin path as shared', () => {
      expect(getProgramUrl('admin', 'summer')).toBe('/summer/admin')
    })

    // CodeRabbit catch on the nav-consolidation PR: sharedRoutes.some(route =>
    // cleanPath.startsWith(route)) has no segment boundary, so 'manage' also
    // matches 'management' and 'manage-old', and 'user' matches 'userprofile'.
    // No such route exists today, so this was latent — but widening the list
    // (this PR added 'manage') is exactly the kind of change that turns
    // latent into live, so it's fixed for all six entries at once here.
    it('only matches shared routes at a segment boundary, not as a bare prefix', () => {
      expect(getProgramUrl('management', 'summer')).toBe('/summer/management')
      expect(getProgramUrl('manage-old', 'summer')).toBe('/summer/manage-old')
      expect(getProgramUrl('userprofile', 'summer')).toBe('/summer/userprofile')
      // The real shared routes still match, exactly and as a path prefix.
      expect(getProgramUrl('manage', 'summer')).toBe('/manage')
      expect(getProgramUrl('manage/sync', 'summer')).toBe('/manage/sync')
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

  describe('removeProgramPrefix', () => {
    it('removes summer prefix', () => {
      expect(removeProgramPrefix('/summer/sessions')).toBe('/sessions')
    })

    it('removes weekend prefix', () => {
      expect(removeProgramPrefix('/weekend/housing')).toBe('/housing')
    })

    it('removes analytics prefix', () => {
      expect(removeProgramPrefix('/analytics/')).toBe('/')
    })

    it('handles bare /analytics', () => {
      expect(removeProgramPrefix('/analytics')).toBe('/')
    })

    it('returns path unchanged for non-program routes', () => {
      expect(removeProgramPrefix('/admin')).toBe('/admin')
    })
  })

  describe('helper URL generators', () => {
    it('getSummerUrl', () => {
      expect(getSummerUrl('sessions')).toBe('/summer/sessions')
      expect(getSummerUrl('/sessions')).toBe('/summer/sessions')
    })

    it('getWeekendUrl', () => {
      expect(getWeekendUrl('housing')).toBe('/weekend/housing')
      expect(getWeekendUrl('/housing')).toBe('/weekend/housing')
    })

    it('getSessionUrl', () => {
      expect(getSessionUrl('1000001')).toBe('/summer/session/1000001')
      expect(getSessionUrl('1000001', 'bunks')).toBe('/summer/session/1000001/bunks')
    })

    it('getCamperUrl', () => {
      expect(getCamperUrl('42')).toBe('/camper/42')
      expect(getCamperUrl(42)).toBe('/camper/42')
    })

    it('getAllCampersUrl', () => {
      expect(getAllCampersUrl()).toBe('/campers')
    })

    it('getUsersUrl', () => {
      expect(getUsersUrl()).toBe('/users')
    })

    it('getUserUrl', () => {
      expect(getUserUrl()).toBe('/user')
    })

    it('getSessionsListUrl', () => {
      expect(getSessionsListUrl()).toBe('/summer/sessions')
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

    it('counts /aid paths as program routes', () => {
      expect(isProgramRoute('/aid/money/ledger')).toBe(true)
    })

    it('strips the /aid prefix', () => {
      expect(removeProgramPrefix('/aid/requests')).toBe('/requests')
      expect(removeProgramPrefix('/aid')).toBe('/')
    })

    // Regression guard, not red-first (Ruling 2026-10-01 (plan review)): getProgramUrl already
    // builds these on main; this pins that 'aid' doesn't change it.
    it('keeps shared routes shared', () => {
      expect(getProgramUrl('requests', 'aid')).toBe('/aid/requests')
      expect(getProgramUrl('users', 'aid')).toBe('/users')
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
