import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { useUsersPageUrl } from './useUsersPageUrl'

function setup(initial = '/users') {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[initial]}>{children}</MemoryRouter>
  )
  return renderHook(() => ({ url: useUsersPageUrl(), loc: useLocation() }), { wrapper })
}

describe('useUsersPageUrl', () => {
  it('defaults to the users tab, page 1, no filters', () => {
    const { result } = setup()
    expect(result.current.url).toMatchObject({
      tab: 'users',
      bucket: null,
      roleId: null,
      page: 1,
      focus: null,
    })
  })
  it('reads and writes the tab, omitting the default', () => {
    const { result } = setup('/users?tab=roles')
    expect(result.current.url.tab).toBe('roles')
    act(() => result.current.url.setTab('users'))
    expect(result.current.loc.search).toBe('')
  })
  it('ignores an unknown tab or bucket', () => {
    const { result } = setup('/users?tab=bogus&bucket=bogus&page=-3')
    expect(result.current.url).toMatchObject({ tab: 'users', bucket: null, page: 1 })
  })
  it('setRole lands on users, clearing bucket and page', () => {
    const { result } = setup('/users?tab=roles&bucket=exec&page=2')
    act(() => result.current.url.setRole('r-fin'))
    expect(result.current.url).toMatchObject({
      tab: 'users',
      roleId: 'r-fin',
      bucket: null,
      page: 1,
    })
  })
  it('setBucket lands on users, so it works from the Roles tab', () => {
    const { result } = setup('/users?tab=roles&focus=r-fin')
    act(() => result.current.url.setBucket('admin'))
    expect(result.current.url).toMatchObject({ tab: 'users', bucket: 'admin', focus: null })
  })
  it('setTab with focus carries a permission to highlight', () => {
    const { result } = setup()
    act(() => result.current.url.setTab('permissions', 'metrics.geo'))
    expect(result.current.url).toMatchObject({ tab: 'permissions', focus: 'metrics.geo' })
  })
  it("keeps the Permissions tab's filter in the address until you leave the tab", () => {
    const { result } = setup('/users?tab=permissions&show=bogus')
    expect(result.current.url.show).toBeNull()
    act(() => result.current.url.setShow('admins'))
    expect(result.current.url.show).toBe('admins')
    expect(result.current.loc.search).toBe('?tab=permissions&show=admins')
    act(() => result.current.url.setTab('permissions', 'metrics.geo'))
    expect(result.current.url).toMatchObject({ show: null, focus: 'metrics.geo' })
    act(() => result.current.url.setShow('permission'))
    act(() => result.current.url.setShow(null))
    expect(result.current.loc.search).not.toContain('show')
    act(() => result.current.url.setShow('everybody'))
    act(() => result.current.url.setRole('r-fin'))
    expect(result.current.url.show).toBeNull()
  })
  it('opens sorted by person, A to Z', () => {
    const { result } = setup()
    expect(result.current.url.sort).toEqual({ key: 'person', dir: 'asc' })
  })
  it('sorts by a new column ascending, then flips it, going back to page 1 and keeping the filter', () => {
    const { result } = setup('/users?bucket=none&page=2')
    act(() => result.current.url.toggleSort('joined'))
    expect(result.current.url).toMatchObject({
      sort: { key: 'joined', dir: 'asc' },
      bucket: 'none',
      page: 1,
    })
    act(() => result.current.url.toggleSort('joined'))
    expect(result.current.url.sort).toEqual({ key: 'joined', dir: 'desc' })
  })
  it('flips the opening sort on the first click of Person', () => {
    const { result } = setup()
    act(() => result.current.url.toggleSort('person'))
    expect(result.current.url.sort).toEqual({ key: 'person', dir: 'desc' })
  })
  it('flips from the order the table says it is showing, when that is not the URL sort', () => {
    const { result } = setup('/users?sort=last_active:desc')
    act(() => result.current.url.toggleSort('person', { key: 'person', dir: 'asc' }))
    expect(result.current.url.sort).toEqual({ key: 'person', dir: 'desc' })
  })
  it('ignores an unknown sort column', () => {
    const { result } = setup('/users?sort=bogus:desc')
    expect(result.current.url.sort).toEqual({ key: 'person', dir: 'asc' })
  })
  it('keeps the sort when a filter changes, and drops it on leaving the tab', () => {
    const { result } = setup('/users?sort=email:desc')
    act(() => result.current.url.setBucket('exec'))
    expect(result.current.url.sort).toEqual({ key: 'email', dir: 'desc' })
    act(() => result.current.url.setRole('r-fin'))
    expect(result.current.url.sort).toEqual({ key: 'email', dir: 'desc' })
    act(() => result.current.url.setTab('roles'))
    expect(result.current.loc.search).toBe('?tab=roles')
  })
})
