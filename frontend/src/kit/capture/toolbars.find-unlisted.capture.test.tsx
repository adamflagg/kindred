// Commit A for plan 06 (toolbars): Find a Camper Not Listed's search box, pinned on the unmigrated code. The one
// hook it reads is stubbed (the component has no test file of its own); names are fictional.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

vi.mock('../../hooks/camperships/useAidIntake', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/camperships/useAidIntake')>()),
  useAidIntakeUnlisted: () => ({ data: undefined, isLoading: false, error: null }),
}))

const { FindUnlistedPanel } = await import('../../components/camperships/intake/FindUnlistedPanel')

describe('plan 06 capture: find-unlisted search', () => {
  it('find-unlisted-search', () => {
    render(<FindUnlistedPanel year={2027} onAdded={vi.fn()} onClose={vi.fn()} />)
    const box = screen.getByRole('searchbox', { name: "A camper's name" })
    expectFixture(
      'toolbar',
      'find-unlisted-search',
      outer(need(box.parentElement, 'find-unlisted search'))
    )
  })
})
