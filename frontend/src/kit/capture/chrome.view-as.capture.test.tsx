// Commit A for plan 10 (page chrome): the preview strip, the view-as menu and the pop-out note,
// pinned on the unmigrated ViewAsSwitcher and ViewAsPreviewNote. Mocks follow
// components/ViewAsSwitcher.test.tsx and components/ViewAsPreviewNote.test.tsx.
import { render } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, it, vi } from 'vitest'

import { writeViewAs } from '../../auth/viewAs'
import { AuthContext } from '../../contexts/AuthContext'
import { createMockAuthContext, createMockUser } from '../../test/test-helpers'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/usePermissionNames', () => ({
  usePermissionNames: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useRoles', () => ({
  useRoles: () => ({
    data: [
      { id: 'r1', name: 'Bunking Staff', slug: 'bunking-staff', permissions: ['bunking.manage'] },
      {
        id: 'r2',
        name: 'Registrar',
        slug: 'registrar',
        permissions: ['registration.manage', 'metrics.geo'],
      },
    ],
    isLoading: false,
    error: null,
  }),
}))

const { ViewAsSwitcher } = await import('../../components/ViewAsSwitcher')
const { ViewAsPreviewNote } = await import('../../components/ViewAsPreviewNote')

function renderAdmin(ui: React.ReactElement) {
  const ctx = createMockAuthContext({
    user: createMockUser({ is_admin: true }),
    isBypassMode: false,
  })
  return render(createElement(AuthContext.Provider, { value: ctx }, ui))
}

function first(view: { container: HTMLElement }): string {
  const el = view.container.firstElementChild
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

beforeEach(() => {
  window.sessionStorage.clear()
})

describe('plan 10 capture: view-as chrome', () => {
  it('view-as-strip', () => {
    writeViewAs({ label: 'Registrar', source: 'role', roleId: 'r2', permissions: ['metrics.geo'] })
    expectFixture(
      'nav',
      'view-as-strip',
      first(renderAdmin(<ViewAsSwitcher open={false} onOpenChange={() => {}} />))
    )
  })

  it('view-as-menu-previewing', () => {
    writeViewAs({ label: 'Registrar', source: 'role', roleId: 'r2', permissions: ['metrics.geo'] })
    expectFixture(
      'nav',
      'view-as-menu-previewing',
      first(renderAdmin(<ViewAsSwitcher open onOpenChange={() => {}} />))
    )
  })

  it('view-as-menu-idle', () => {
    expectFixture(
      'nav',
      'view-as-menu-idle',
      first(renderAdmin(<ViewAsSwitcher open onOpenChange={() => {}} />))
    )
  })

  it('preview-note', () => {
    writeViewAs({ label: 'Registrar', source: 'role', roleId: 'r2', permissions: ['metrics.geo'] })
    expectFixture('nav', 'preview-note', first(renderAdmin(<ViewAsPreviewNote />)))
  })
})
