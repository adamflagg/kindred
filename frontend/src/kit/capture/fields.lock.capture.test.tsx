// Kit capture 09b (field): the lock-group fields. Mocks follow toolbars.lock.capture.test.tsx
// (the action bar) and pickers.summer.capture.test.tsx (the panel).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import type { Camper } from '../../types/app-types'
import { fieldSites } from './fieldSites'
import { expectFixture } from './fixture'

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
    useQuery: (opts: { queryKey: unknown[] }) => {
      const key = String(opts.queryKey[0] ?? '')
      if (key === 'locked-groups-panel' || key === 'locked-group-members-panel') {
        return { data: groupList, isLoading: false, isError: false, error: null }
      }
      return (actual.useQuery as (o: unknown) => unknown)(opts)
    },
    useMutation: (opts: { mutationFn: () => Promise<unknown> }) => ({
      mutate: () => void opts.mutationFn(),
      mutateAsync: opts.mutationFn,
      isPending: false,
    }),
    useQueryClient: () => ({ invalidateQueries: () => {} }),
  }
})
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))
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
    isActionBarVisible: false,
    isLockPanelOpen: true,
    groups: groupList,
    membersByGroup: {},
    selectedGroupId: null,
    setSelectedGroupId: vi.fn(),
    setIsLockPanelOpen: vi.fn(),
    scenarioId: 'scn-1',
    sessionPbId: 'sess-1',
    isDraftMode: true,
    getCamperLockGroup: () => null,
    addCamperToGroup: vi.fn().mockResolvedValue(true),
  }),
}))

const { default: LockGroupActionBar } = await import('../../components/LockGroupActionBar')
const { default: LockGroupPanel } = await import('../../components/LockGroupPanel')

describe('field capture: lock groups', () => {
  it('LockGroupActionBar.naming', () => {
    const { container } = render(
      <LockGroupActionBar
        pendingCampers={pendingList as unknown as Camper[]}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        year={2026}
        onClearPending={vi.fn()}
        onGroupCreated={vi.fn()}
      />
    )
    expectFixture('field', 'lock-group-action-bar-naming', fieldSites(container))
  })

  it('LockGroupPanel.open', async () => {
    render(
      <LockGroupPanel
        isOpen
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[
          { id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never,
          { id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never,
        ]}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /add member/i }))
    expectFixture('field', 'lock-group-panel-open', fieldSites(document.body))
  })
})
