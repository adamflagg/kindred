// Kit capture 11 (charts, legends): the Users freshness key and its row dots.
// Fixtures generated on the unmigrated code (commit A).
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { makeProps } from '../../components/admin/users/testFixtures'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => true,
    hasAnyPermission: () => true,
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-emma' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../lib/pocketbase', () => ({ pb: { files: { getURL: vi.fn() } } }))
vi.mock('../../components/admin/users/UserDrawer', () => ({
  UserDrawer: () => <div data-testid="user-drawer" />,
}))

const { UsersTable } = await import('../../components/admin/users/UsersTable')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-01T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

function renderTable() {
  return render(
    <MemoryRouter>
      <UsersTable {...makeProps()} />
    </MemoryRouter>
  )
}

describe('legend capture: Users freshness', () => {
  it('users-freshness-key', () => {
    const { container } = renderTable()
    const key = Array.from(container.querySelectorAll('span')).find(
      (s) => s.textContent === ' this week'
    )!.parentElement!
    expectFixture('legend', 'users-freshness-key', normalisedOuterHtml(key))
  })

  it('users-freshness-dot', () => {
    const { container } = renderTable()
    const cells = Array.from(container.querySelectorAll('[data-testid^="last-active-"]'))
    expectFixture('legend', 'users-freshness-dot', cells.map((c) => normalisedHtml(c)).join('\n'))
  })
})
