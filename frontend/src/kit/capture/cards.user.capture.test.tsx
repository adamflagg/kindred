// Kit capture 02b (cards): the My Account page's four card surfaces. Mocks follow components/User.test.tsx;
// data is fictional.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: { files: { getURL: vi.fn().mockReturnValue('') } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      name: 'Emma Johnson',
      email: 'emma@example.com',
      avatar: '',
      last_login: '2026-03-17 10:30:00.000Z',
    },
    isLoading: false,
    isAuthenticated: true,
    isBypassMode: false,
    logout: vi.fn(),
    error: null,
  }),
}))

const User = (await import('../../components/User')).default

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-03-18T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('card surfaces: my account', () => {
  it('card-user-page', () => {
    const { container } = render(
      <MemoryRouter>
        <User />
      </MemoryRouter>
    )
    const cards = Array.from(container.querySelectorAll('div.card-lodge'))
    if (cards.length !== 4) throw new Error(`expected 4 cards, found ${String(cards.length)}`)
    const [head, profile, account, session] = cards as [Element, Element, Element, Element]
    expectFixture('card', 'user-68', normalisedOuterHtml(head))
    expectFixture('card', 'user-80', normalisedOuterHtml(profile))
    expectFixture('card', 'user-107', normalisedOuterHtml(account))
    expectFixture('card', 'user-159', normalisedOuterHtml(session))
  })
})
