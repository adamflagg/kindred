/**
 * A board left open after its session was marked cancelled: the server refuses what would be lost and says why
 * (pocketbase/rbac/cancelled_session_guard.go, api/utils/cancelled.py). Staff read that sentence, not "Failed to". Any
 * other failure keeps its words.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ClientResponseError } from 'pocketbase'
import type { ReactElement } from 'react'
import toast, { Toaster } from 'react-hot-toast'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ScenarioContext, type ScenarioContextType } from '../hooks/useScenario'
import { AskedWindow } from '../test/AskedWindow'
import LockGroupPanel from './LockGroupPanel'
import ScenarioManagementModal from './ScenarioManagementModal'

const db = vi.hoisted(() => ({ refusal: new Error() }))
const GROUP = { id: 'group-1', name: 'Pond pals', color: '#ec4899' }
const MEMBER = {
  id: 'member-1',
  group: GROUP.id,
  attendee: 'attendee-1',
  expand: {
    attendee: {
      person_id: 2001,
      status_id: 2,
      retired_at: '',
      expand: {
        person: { id: 'p1', cm_id: 2001, first_name: 'Pilar', last_name: 'Birdsong', gender: 'F' },
        session: { id: 's2', cm_id: 1000002, name: 'Session 2', session_type: 'main' },
      },
    },
  },
}

vi.mock('../lib/pocketbase', () => ({
  pb: {
    filter: (text: string) => text,
    collection: (table: string) => ({
      getList: () => Promise.resolve({ items: table === 'locked_groups' ? [GROUP] : [MEMBER] }),
      getFullList: () => Promise.resolve([]),
      delete: () => Promise.reject(db.refusal),
    }),
  },
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useSyncStatusAPI', () => ({ useSyncStatusAPI: () => ({ data: undefined }) }))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    isActionBarVisible: false,
    membersByGroup: {},
    getCamperLockGroup: () => null,
    addCamperToGroup: vi.fn(),
  }),
}))

const answer = (status: number, message: string) =>
  new ClientResponseError({ status, response: { status, message, data: {} } })

function open(page: ReactElement) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {page}
      <AskedWindow />
      <Toaster />
    </QueryClientProvider>
  )
}

const openGroups = () => {
  open(
    <LockGroupPanel
      isOpen
      onClose={vi.fn()}
      sessionPbId="session-1"
      scenarioId="scenario-1"
      selectedGroupId={GROUP.id}
    />
  )
}

async function inScenarioWindow(title: string, button: string) {
  const scenario = {
    id: 'scenario-1',
    name: 'Plan A',
    session_cm_id: 1000002,
    is_active: true,
    created: '2026-04-01T00:00:00Z',
    updated: '2026-04-01T00:00:00Z',
  }
  const context = {
    currentScenario: null,
    isProductionMode: true,
    scenarios: [scenario],
    isLoading: false,
    isMutating: false,
    error: null,
    deleteScenario: () => Promise.reject(db.refusal),
    clearScenario: () => Promise.reject(db.refusal),
  } as unknown as ScenarioContextType
  open(
    <ScenarioContext value={context}>
      <ScenarioManagementModal isOpen onClose={vi.fn()} sessionId={1000002} />
    </ScenarioContext>
  )
  await userEvent.click(screen.getByTitle(title))
  await userEvent.click(screen.getByRole('button', { name: button }))
}
const deleteScenario = () => inScenarioWindow('Delete scenario', 'Delete')
const clearScenario = () => inScenarioWindow('Clear assignments', 'Clear')

async function deleteGroup() {
  openGroups()
  await userEvent.click(await screen.findByRole('button', { name: 'Delete group' }))
  await userEvent.click(screen.getByRole('button', { name: 'Delete Group' }))
}

async function takeCamperOut() {
  openGroups()
  await userEvent.click(await screen.findByTitle('Remove from group'))
}

describe.each([
  [
    'deleting a scenario',
    deleteScenario,
    "This session was cancelled, so its scenarios can't be changed.",
    'Failed to delete scenario',
  ],
  [
    'clearing a scenario',
    clearScenario,
    "This session was cancelled, so its board can't be changed.",
    'Failed to clear scenario',
  ],
  [
    "clearing a weekend's scenario",
    clearScenario,
    "This weekend was cancelled, so its board can't be changed.",
    'Failed to clear scenario',
  ],
  [
    'deleting a friend group',
    deleteGroup,
    "This session was cancelled, so its friend groups can't be deleted or moved.",
    'Failed to delete friend group',
  ],
  [
    'taking a camper out of one',
    takeCamperOut,
    'This session was cancelled, so nobody can be taken out of its friend groups.',
    'Failed to remove the camper from the friend group',
  ],
])('%s', (_what, act, sentence, words) => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    toast.remove()
    vi.restoreAllMocks()
  })

  it('on a cancelled session says what the server says', async () => {
    db.refusal = answer(400, sentence)
    await act()
    expect(await screen.findByText(sentence)).toBeInTheDocument()
    expect(screen.queryByText(words)).not.toBeInTheDocument()
  })

  it.each([
    ['another refusal', answer(403, 'You are not allowed to perform this request.')],
    ['no connection', new Error('Failed to fetch')],
  ])('keeps its words after %s', async (_why, failure) => {
    db.refusal = failure
    await act()
    expect(await screen.findByText(words)).toBeInTheDocument()
  })
})
