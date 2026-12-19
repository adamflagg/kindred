// Kit capture 12d2, commit A (lock groups): the button faces the lock-group side panel draws with raw classes
// today, pinned on the UNMIGRATED code. Mocks follow LockGroupPanel.test.tsx; fictional throughout.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const groupList = [{ id: 'group-abc', name: 'The Lovins', color: '#ec4899' }]
const memberList = [
  {
    id: 'mem-1',
    group: 'group-abc',
    attendee: 'att-1',
    expand: {
      attendee: {
        gender: 'F',
        expand: {
          person: { id: 'p1', cm_id: 1000001, first_name: 'Emma', last_name: 'Johnson' },
          session: { id: 'sess-1', name: 'Session 2', session_type: 'main' },
        },
      },
    },
  },
]

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return {
    ...actual,
    useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
      const key = String(queryKey[0] ?? '')
      if (key === 'locked-groups-panel') {
        return { data: groupList, isLoading: false, isError: false, error: null }
      }
      if (key === 'locked-group-members-panel') {
        return { data: memberList, isLoading: false, isError: false, error: null }
      }
      return { data: [], isLoading: false, isError: false, error: null }
    },
    useMutation: () => ({
      mutate: () => {},
      mutateAsync: () => Promise.resolve(),
      isPending: false,
    }),
    useQueryClient: () => ({ invalidateQueries: () => {} }),
  }
})
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: () => ({ getList: () => Promise.resolve({ items: [] }) }) },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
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
    addCamperToGroup: vi.fn(),
  }),
}))

const { default: LockGroupPanel } = await import('../../components/LockGroupPanel')

function showPanel() {
  render(
    <LockGroupPanel
      isOpen
      onClose={() => {}}
      sessionPbId="sess-1"
      scenarioId="scn-1"
      selectedGroupId="group-abc"
      sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
    />
  )
}

describe('button faces, lock groups (12d2, unmigrated)', () => {
  it('lock-group-panel:675 renders as captured', () => {
    showPanel()
    const fold = screen.getByRole('button', { name: /The Lovins/ })
    expectFixture('button', 'lock-group-panel-675', normalisedOuterHtml(fold))
  })

  it('lock-group-panel:698 renders as captured', () => {
    showPanel()
    expectFixture(
      'button',
      'lock-group-panel-698',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Delete group' }))
    )
  })

  it('lock-group-panel:823 renders as captured', () => {
    showPanel()
    expectFixture(
      'button',
      'lock-group-panel-823',
      normalisedOuterHtml(screen.getByTitle('Remove from group'))
    )
  })
})
