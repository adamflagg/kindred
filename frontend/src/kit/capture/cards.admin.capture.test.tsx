// Kit capture 02b (cards): admin card surfaces: the Users page tables, the config fold section and the
// geo alert folds. Mocks follow admin/users/RolesMatrix.test.tsx, PermissionsTab.test.tsx,
// other.admin.capture.test.tsx and SectionCard.test.tsx; data is fictional.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { AddCoordsPanel } from '../../components/admin/geo/AddCoordsPanel'
import { NonCanonicalsPanel } from '../../components/admin/geo/NonCanonicalsPanel'
import { SectionCard } from '../../components/admin/SectionCard'
import { makeProps } from '../../components/admin/users/testFixtures'
import type { ConfigSection, ConfigWithMetadata } from '../../hooks/useSolverConfig'
import type { IsoAutoDateString } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => false,
    hasAnyPermission: () => false,
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: [], isError: false }),
  useSaveDescription: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-admin' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../lib/pocketbase', () => ({ pb: { files: { getURL: vi.fn() } } }))
vi.mock('../../components/admin/users/RoleDrawer', () => ({ RoleDrawer: () => <div /> }))
vi.mock('../../components/admin/users/UserDrawer', () => ({ UserDrawer: () => <div /> }))

const { RolesMatrix } = await import('../../components/admin/users/RolesMatrix')
const { PermissionsTab } = await import('../../components/admin/users/PermissionsTab')
const { UsersTable } = await import('../../components/admin/users/UsersTable')

const noop = () => {}

const item: ConfigWithMetadata = {
  id: 'rec123',
  category: 'budget',
  subcategory: '2026',
  config_key: 'session_9344559',
  value: 42,
  description: 'A test config',
  created: '2026-01-01T00:00:00Z' as unknown as IsoAutoDateString,
  updated: '2026-01-01T00:00:00Z' as unknown as IsoAutoDateString,
  metadata: { section: 'session-budget', friendly_name: 'Session Budget' },
}
const section: ConfigSection = {
  id: 'sec1',
  section_key: 'session-budget',
  title: 'Session Budget',
  description: 'What each session may spend',
  display_order: 1,
  expanded_by_default: true,
  configs: [item],
}

const gap = (name: string) => ({
  name,
  count: 3,
  percentage: 5,
  source_count: 1,
  state_distribution: { CA: 2 },
})

describe('card surfaces: admin', () => {
  it('card-roles-matrix', () => {
    const { container } = render(
      <MemoryRouter>
        <RolesMatrix {...makeProps()} />
      </MemoryRouter>
    )
    const card = container.querySelector('div.overflow-hidden.rounded-xl.border.bg-card')
    if (!card) throw new Error('roles matrix card not found')
    expectFixture('card', 'roles-matrix-89', normalisedOuterHtml(card))
  })

  it('card-permissions-tab', () => {
    const { container } = render(
      <MemoryRouter>
        <PermissionsTab {...makeProps()} />
      </MemoryRouter>
    )
    const card = container.querySelector('div.divide-y.rounded-xl.border.bg-card')
    if (!card) throw new Error('permissions card not found')
    expectFixture('card', 'permissions-tab-173', normalisedOuterHtml(card))
  })

  it('card-users-table', () => {
    const { container } = render(
      <MemoryRouter>
        <UsersTable {...makeProps()} />
      </MemoryRouter>
    )
    const card = container.querySelector('div.overflow-hidden.rounded-xl.border.bg-card')
    if (!card) throw new Error('users table card not found')
    expectFixture('card', 'users-table-191', normalisedOuterHtml(card))
  })

  it('card-section-card', () => {
    const open = render(
      <SectionCard section={section} editedValues={{}} onValueChange={noop} defaultExpanded />
    )
    expectFixture(
      'card',
      'section-card-144-open',
      normalisedOuterHtml(open.container.firstElementChild as Element)
    )
    open.unmount()
    const closed = render(
      <SectionCard
        section={section}
        editedValues={{}}
        onValueChange={noop}
        defaultExpanded={false}
      />
    )
    expectFixture(
      'card',
      'section-card-144-closed',
      normalisedOuterHtml(closed.container.firstElementChild as Element)
    )
  })

  it('card-non-canonicals-panel', () => {
    const states = [
      ['closed', false],
      ['open', true],
    ] as const
    for (const [name, isOpen] of states) {
      const view = render(
        <NonCanonicalsPanel
          grouped={[gap('Rivertwon')]}
          ungrouped={[gap('Lakesid')]}
          onResolve={noop}
          isOpen={isOpen}
          onToggle={noop}
        />
      )
      expectFixture(
        'card',
        `non-canonicals-panel-50-${name}`,
        normalisedOuterHtml(view.container.firstElementChild as Element)
      )
      view.unmount()
    }
    const done = render(
      <NonCanonicalsPanel
        grouped={[]}
        ungrouped={[]}
        onResolve={noop}
        isOpen={false}
        onToggle={noop}
      />
    )
    expectFixture(
      'card',
      'non-canonicals-panel-50-done',
      normalisedOuterHtml(done.container.firstElementChild as Element)
    )
  })

  it('card-add-coords-panel', () => {
    const states = [
      ['closed', false],
      ['open', true],
    ] as const
    for (const [name, isOpen] of states) {
      const view = render(
        <AddCoordsPanel
          gaps={[gap('Nowhere City')]}
          onAdd={noop}
          onBatchResolve={noop}
          isBatchResolving={false}
          isOpen={isOpen}
          onToggle={noop}
        />
      )
      expectFixture(
        'card',
        `add-coords-panel-35-${name}`,
        normalisedOuterHtml(view.container.firstElementChild as Element)
      )
      view.unmount()
    }
    const done = render(
      <AddCoordsPanel
        gaps={[]}
        onAdd={noop}
        onBatchResolve={noop}
        isBatchResolving={false}
        isOpen={false}
        onToggle={noop}
      />
    )
    expectFixture(
      'card',
      'add-coords-panel-35-done',
      normalisedOuterHtml(done.container.firstElementChild as Element)
    )
  })
})
