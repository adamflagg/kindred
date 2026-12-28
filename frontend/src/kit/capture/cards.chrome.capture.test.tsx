// Kit capture 02b (cards): shared chrome and landing surfaces: the sign-in card and
// the program cards. Mocks follow ProgramLandingPage.test.tsx
// and states.chrome.capture.test.tsx; data is fictional.
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { ProgramProvider } from '../../contexts/ProgramContext'
import LoginPage from '../../pages/LoginPage'
import ProgramLandingPage from '../../pages/ProgramLandingPage'
import { renderCapture } from '../../test/captureStateHarness'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ getFullList: () => new Promise(() => {}) }),
    authStore: { isValid: true, model: { id: 'user-1' }, onChange: vi.fn() },
  },
  getAuthMethods: () => new Promise(() => {}),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => false }),
}))
describe('card surfaces: shared chrome', () => {
  it('card-login-page', () => {
    const { container } = renderCapture(<LoginPage />)
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('sign-in card not found')
    expectFixture('card', 'login-page-135', normalisedOuterHtml(card))
  })

  it('card-program-landing-page', () => {
    render(
      <ProgramProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<ProgramLandingPage />} />
          </Routes>
        </MemoryRouter>
      </ProgramProvider>
    )
    const cards = ['Summer Bunking', 'Weekend Housing', 'Camp Analytics'].map((name) => {
      const card = screen
        .getByRole('button', { name: new RegExp(name) })
        .querySelector('[data-glow-card]')
      if (!card) throw new Error(`${name} card not found`)
      return normalisedOuterHtml(card)
    })
    expectFixture('card', 'program-landing-page-120', cards.join('\n'))
  })
})
