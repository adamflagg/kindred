// Commit A for plan 06 (toolbars): the lock-group bulk bar in create and add mode, pinned on the unmigrated
// code. Mocks follow components/LockGroupActionBar.test.tsx.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import type { Camper } from '../../types/app-types'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

let mockSelectedGroupId: string | null = null
const groupList = [{ id: 'group-abc', name: 'The Lovins', color: '#ec4899' }]
const pendingList = [
  { id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson', attendee_id: 'att-1' },
  { id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia', attendee_id: 'att-2' },
]

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return {
    ...actual,
    useMutation: (opts: { mutationFn: () => Promise<unknown> }) => ({
      mutate: () => void opts.mutationFn(),
      mutateAsync: opts.mutationFn,
      isPending: false,
    }),
    useQueryClient: () => ({ invalidateQueries: () => {} }),
  }
})
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ create: vi.fn().mockResolvedValue({ id: 'new-group' }) }),
    authStore: { record: { email: 'test@example.com' } },
  },
  getCurrentUserEmail: () => 'test@example.com',
}))
vi.mock('../../hooks/useGroupConflictConfirm', () => ({
  useGroupConflictConfirm: () => ({
    dialogState: { isOpen: false },
    checkConflict: () => Promise.resolve('confirmed'),
  }),
}))
vi.mock('react-hot-toast', () => ({
  toast: { success: () => {}, error: () => {} },
  default: { success: () => {}, error: () => {} },
}))
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    groups: groupList,
    selectedGroupId: mockSelectedGroupId,
    membersByGroup: {},
    addCamperToGroup: vi.fn().mockResolvedValue(true),
  }),
}))

const { default: LockGroupActionBar } = await import('../../components/LockGroupActionBar')

function renderBar(campers: unknown[] = pendingList): HTMLElement {
  return render(
    <LockGroupActionBar
      pendingCampers={campers as Camper[]}
      sessionPbId="sess-1"
      scenarioId="scn-1"
      year={2026}
      onClearPending={vi.fn()}
      onGroupCreated={vi.fn()}
    />
  ).container
}

describe('plan 06 capture: lock-group action bar', () => {
  it('lock-action-bar (create mode)', () => {
    mockSelectedGroupId = null
    const c = renderBar()
    expectFixture(
      'toolbar',
      'lock-action-bar',
      outer(need(c.querySelector('[data-panel="lock-action-bar"]'), 'lock bar'))
    )
  })

  it('lock-action-bar-add (add mode)', () => {
    mockSelectedGroupId = 'group-abc'
    const c = renderBar()
    expectFixture(
      'toolbar',
      'lock-action-bar-add',
      outer(need(c.querySelector('[data-panel="lock-action-bar"]'), 'lock bar'))
    )
  })

  it('lock-action-bar-one-camper (select-at-least-2 hint)', () => {
    mockSelectedGroupId = null
    const c = renderBar([pendingList[0]])
    expectFixture(
      'toolbar',
      'lock-action-bar-one-camper',
      outer(need(c.querySelector('[data-panel="lock-action-bar"]'), 'lock bar'))
    )
  })

  it('lock-action-bar-over-limit (max 12 hint)', () => {
    mockSelectedGroupId = null
    const many = Array.from({ length: 13 }, (_, i) => ({
      id: `pb-${i}`,
      person_cm_id: 1000100 + i,
      name: `Camper ${i}`,
      attendee_id: `att-${i}`,
      session_cm_id: 1000,
      gender: 'F',
    }))
    const c = renderBar(many)
    expectFixture(
      'toolbar',
      'lock-action-bar-over-limit',
      outer(need(c.querySelector('[data-panel="lock-action-bar"]'), 'lock bar'))
    )
  })

  it('lock-action-bar-validation-error (error line)', () => {
    mockSelectedGroupId = null
    const mixed = [
      { ...pendingList[0], session_cm_id: 1000, gender: 'F' },
      { ...pendingList[1], session_cm_id: 1000, gender: 'M' },
    ]
    const c = renderBar(mixed)
    expectFixture(
      'toolbar',
      'lock-action-bar-validation-error',
      outer(need(c.querySelector('[data-panel="lock-action-bar"]'), 'lock bar'))
    )
  })
})
