/** Where /manage and the old /manage/lodging and /manage/config addresses go (#3511: settings live in the module that uses them). */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '../constants/permissions'

let held: string[] = []
let isAdmin = false
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => isAdmin || held.includes(p), isAdmin }),
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))

import { ConfigMovedRedirect, LodgingMovedRedirect, ManageRedirect } from './ManageRedirects'

function Where() {
  const { pathname, search, hash } = useLocation()
  return <p data-testid="where">{pathname + search + hash}</p>
}

function landsOn(url: string): string | null {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/manage" element={<ManageRedirect />} />
        <Route path="/manage/lodging/:section?" element={<LodgingMovedRedirect />} />
        <Route path="/manage/config/:category?" element={<ConfigMovedRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )
  return screen.getByTestId('where').textContent
}

beforeEach(() => {
  held = []
  isAdmin = false
})

describe('/manage', () => {
  it('opens the first Manage tab the person can use', () => {
    isAdmin = true
    expect(landsOn('/manage')).toBe('/manage/geo')
  })

  it('opens Weekend › Setup for Bunking Staff, who have no Manage tab left', () => {
    held = [Permission.BUNKING_MANAGE]
    expect(landsOn('/manage')).toBe('/weekend/setup')
  })

  it('prefers a Manage tab to Weekend › Setup for someone with both', () => {
    held = [Permission.BUNKING_MANAGE, Permission.SHEETS_EXPORT]
    expect(landsOn('/manage')).toBe('/manage/sheets')
  })

  it('still ends on a refused Manage tab, not on Setup, for someone with neither', () => {
    expect(landsOn('/manage')).toBe('/manage/geo')
  })

  it('keeps the season', () => {
    held = [Permission.BUNKING_MANAGE]
    expect(landsOn('/manage?year=2025')).toBe('/weekend/setup?year=2025')
  })
})

describe('the old /manage/lodging addresses', () => {
  it.each([
    'units',
    'aliases',
    'unresolved',
    'attribution',
    'conflicts',
    'season',
    'status',
    'jotform',
  ])('%s opens the same section', (section) => {
    expect(landsOn(`/manage/lodging/${section}`)).toBe(`/weekend/setup/${section}`)
  })

  it('with no section opens Setup', () => {
    expect(landsOn('/manage/lodging')).toBe('/weekend/setup')
  })

  it('keeps the season and the weekend in the link', () => {
    expect(landsOn('/manage/lodging/jotform?session=1000002&year=2025')).toBe(
      '/weekend/setup/jotform?session=1000002&year=2025'
    )
  })
})

describe('the old /manage/config addresses', () => {
  it.each([
    ['/solver', 'optimizer'],
    ['/processing', 'requests'],
    // Two categories that held no setting. The owner dropped them, and their links open Bunk Optimizer.
    ['/history', 'optimizer'],
    ['/general', 'optimizer'],
    ['', 'optimizer'],
    ['/no-such-category', 'optimizer'],
  ])('/manage/config%s opens the %s tab', (category, tab) => {
    expect(landsOn(`/manage/config${category}`)).toBe(`/summer/setup/${tab}`)
  })

  it('keeps the season in the link', () => {
    expect(landsOn('/manage/config/processing?year=2025')).toBe('/summer/setup/requests?year=2025')
  })
})
