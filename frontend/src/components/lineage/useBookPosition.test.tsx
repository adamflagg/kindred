import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { describe, expect, it } from 'vitest'
import { PAYLOAD } from './testPayload'
import { useBookPosition } from './useBookPosition'

function at(url: string, initialSeason: number, data = PAYLOAD) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={['/somewhere', url]}>{children}</MemoryRouter>
  )
  const hook = renderHook(
    () => ({
      book: useBookPosition(data, initialSeason),
      search: useLocation().search,
      go: useNavigate(),
    }),
    { wrapper }
  )
  const now = () => hook.result.current
  return { now, hook }
}

describe('useBookPosition', () => {
  it("opens with the app's season on the right page", () => {
    expect(at('/x', 2026).now().book.left).toBe(2025)
  })

  it('opens on the newest season with sessions when that season has none', () => {
    const data = { ...PAYLOAD, sessions: PAYLOAD.sessions.filter((s) => s.season !== 2027) }
    expect(at('/x', 2027, data).now().book.left).toBe(2025)
    expect(at('/x', 2019).now().book.left).toBe(2026)
  })

  it('lets ?book= win over both', () => {
    expect(at('/x?book=2024', 2027).now().book.left).toBe(2023)
  })

  it('leaves ?year= to the app: it is the season being viewed on every page', () => {
    expect(at('/x?year=2024&book=2026', 2024).now().book.left).toBe(2025)
  })

  it('puts the first season on the left page, since nothing older can sit beside it', () => {
    expect(at('/x?book=2022', 2027).now().book.left).toBe(2022)
  })

  it.each(['1999', 'abc', '', '2026.5'])('falls back from ?book=%s', (value) => {
    expect(at(`/x?book=${value}`, 2026).now().book.left).toBe(2025)
  })

  it('opens on the tab ?type= names, and on the first tab for one it does not know', () => {
    expect(at('/x?type=quest', 2027).now().book.tab).toBe('quest')
    expect(at('/x?type=nope', 2027).now().book.tab).toBe('summer')
    expect(at('/x', 2027).now().book.tab).toBe('summer')
  })

  it('can go to another tab and season in one step', () => {
    const { now } = at('/x', 2027)
    act(() => {
      now().book.goTo({ tab: 'quest', left: 2023 })
    })
    expect(now().book).toMatchObject({ tab: 'quest', left: 2023 })
    expect(now().search).toBe('?book=2024&type=quest')
  })

  it("writes the page to the URL and keeps every other parameter, the app's season included", () => {
    const { now } = at('/x?year=2026&other=1', 2026)
    act(() => {
      now().book.setLeft(2023)
    })
    expect(now().book.left).toBe(2023)
    const search = new URLSearchParams(now().search)
    expect(Object.fromEntries(search)).toEqual({
      year: '2026',
      other: '1',
      book: '2024',
      type: 'summer',
    })
    act(() => {
      now().book.setTab('quest')
    })
    expect(now().search).toContain('type=quest')
    expect(now().search).toContain('book=2024')
  })

  it('follows a link to another page of the book, and one that names no page', () => {
    const { now } = at('/x?type=quest&book=2025', 2027)
    act(() => void now().go('/x?type=teen&book=2024'))
    expect(now().book).toMatchObject({ tab: 'teen', left: 2023 })
    act(() => void now().go('/x'))
    expect(now().book).toMatchObject({ tab: 'summer', left: 2026 })
  })

  it('stays where it is when only another parameter changes', () => {
    const { now } = at('/x', 2027)
    act(() => {
      now().book.setLeft(2023)
    })
    act(() => void now().go('/x?year=2025&type=summer&book=2024'))
    expect(now().book.left).toBe(2023)
  })

  it('is not pulled back by its own older writes when two turns come at once', () => {
    const { now } = at('/x', 2027)
    act(() => {
      now().book.setLeft(2024)
      now().book.setLeft(2023)
    })
    expect(now().book.left).toBe(2023)
  })
})
