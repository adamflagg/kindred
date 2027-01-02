/**
 * Where the page opens: on Pending from the Sessions page's number, else where staff last were in that session and
 * season. CampMinder uses a session's number again every season.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import { chooseAid } from '../test/aidPicker'
import { camper, request, SESSION_ID, tables, YEAR } from '../test/requestsBench'
import { resetDb } from '../test/requestsDb'
import { click, list, openPage, row } from '../test/requestsPage'

vi.mock('../lib/pocketbase', () => import('../test/requestsDb'))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))

const KEY = `kindred-requests-${String(SESSION_ID)}-${String(YEAR)}`
const pressed = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-pressed')
const search = () => screen.getByPlaceholderText('Camper, friend or both')
const APPROVED = { status: 'resolved' as never }

let stored: Map<string, string>
beforeEach(() => {
  resetDb(
    tables(
      [camper(1, 'Pilar Birdsong'), camper(2, 'Quiana Voss')],
      [
        request(1, { id: 'waits', requestee_id: 2 }),
        request(2, { id: 'yes', requestee_id: 1, ...APPROVED }),
        request(2, { id: 'next-season', requestee_id: 1, year: YEAR + 1 }),
        request(2, { id: 'other', requestee_id: 1, session_id: SESSION_ID + 1 }),
      ]
    )
  )
  // The suite's localStorage is a stub that keeps nothing.
  stored = new Map([
    [
      KEY,
      JSON.stringify({
        list: 'all',
        filters: { kind: '', statuses: ['resolved'], types: [], sources: [] },
      }),
    ],
  ])
  vi.mocked(localStorage.getItem).mockImplementation((key) => stored.get(key) ?? null)
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value))
  return () => {
    vi.mocked(localStorage.getItem).mockReset()
    vi.mocked(localStorage.setItem).mockReset()
  }
})

it('opens on Pending from the Sessions page, with no filter, and keeps that for next time', async () => {
  openPage({ at: '/?status=pending&year=2027' })
  await waitFor(() => expect(row('waits')).toBeDefined())
  expect(pressed(/^Pending/)).toBe('true')
  expect(JSON.parse(stored.get(KEY) ?? '')).toEqual({
    list: 'pending',
    filters: { kind: '', statuses: [], types: [], sources: [] },
  })
  // Gone from the address, so a reload keeps what was picked since; the season stays.
  await waitFor(() =>
    expect(screen.getByTestId('address')).toHaveTextContent(/^\?year=2027&open=waits$/)
  )
})

it('opens where staff last were when it is reached any other way', async () => {
  openPage({ at: '/?year=2027' })
  await waitFor(() => expect(row('yes')).toBeDefined())
  expect(row('waits')).toBeUndefined()
})

it('keeps what was picked, for the next time', async () => {
  openPage()
  await waitFor(() => expect(row('yes')).toBeDefined())
  await chooseAid('Type', /^Together/)
  await waitFor(() =>
    expect(JSON.parse(stored.get(KEY) ?? '')).toMatchObject({
      list: 'all',
      filters: { statuses: ['resolved'], types: ['bunk_with'] },
    })
  )
})

it.each([
  ['season', SESSION_ID, YEAR + 1, 'next-season'],
  ['session', SESSION_ID + 1, YEAR, 'other'],
])('keeps the filters and the search with their %s', async (_what, sessionId, year, there) => {
  const { goTo } = openPage()
  await waitFor(() => expect(row('yes')).toBeDefined())
  fireEvent.change(search(), { target: { value: 'quiana' } })
  await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('find=quiana'))

  goTo(sessionId, year)
  await waitFor(() => expect(row(there)).toBeDefined())
  expect(search()).toHaveValue('')
  expect(pressed(/^Pending/)).toBe('true')
  click(/^All/)

  goTo(SESSION_ID, YEAR)
  await waitFor(() => expect(row('yes')).toBeDefined())
  expect(list()).not.toBeNull()
  expect(row('waits')).toBeUndefined()
})

it('follows a link to one request, whatever was picked before', async () => {
  openPage({ at: '/?list=pending&open=waits' })
  await waitFor(() => expect(row('waits')).toHaveAttribute('data-open'))
})
