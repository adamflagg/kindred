/**
 * The camper window has no board, so nothing in it opens a session or a scenario. Its friend groups come from the
 * address, as its marks do.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import CamperPopout from './index'
import { LockGroupProvider, useLockGroupContext } from '../../contexts/LockGroupContext'

const PILAR = 1000001
const asked = vi.hoisted(() => [] as Array<[string, string]>)
const member = vi.hoisted(() => (person_id: number) => ({
  id: `m${person_id}`,
  group: 'g1',
  attendee: `a${person_id}`,
  expand: { attendee: { person_id, status_id: 2 } },
}))
vi.mock('../../lib/pocketbase', () => {
  const rows: Record<string, unknown[]> = {
    camp_sessions: [{ id: 'sess2', cm_id: 1002 }],
    locked_groups: [{ id: 'g1', name: 'Friends', scenario: 'plan1', session: 'sess2' }],
    locked_group_members: [member(1000001), member(1000002), member(1000003)],
  }
  const read = (name: string, filter = '') => {
    asked.push([name, filter])
    return Promise.resolve(rows[name] ?? [])
  }
  return {
    pb: {
      authStore: { record: null },
      filter: (raw: string, params: Record<string, unknown>) =>
        raw.replace(/\{:(\w+)\}/g, (_m, key: string) => String(params[key])),
      collection: (name: string) => ({
        getFullList: ({ filter }: { filter?: string } = {}) => read(name, filter),
        getList: async (_page: number, _size: number, { filter }: { filter?: string } = {}) => ({
          items: await read(name, filter),
        }),
        getFirstListItem: async (filter: string) => (await read(name, filter))[0],
      }),
    },
  }
})
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/useScenario', () => ({
  useScenario: () => ({ currentScenario: null, isProductionMode: true }),
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
// What the real panel writes its "In friend group (3 members)" line from.
vi.mock('../../components/impossibility/LazyCamperDetailsPanel', () => ({
  LazyCamperDetailsPanel: ({ camperId }: { camperId: string }) => {
    const { getCamperLockState, getCamperLockGroup, getGroupMembers } = useLockGroupContext()
    const group = getCamperLockGroup(Number(camperId))
    return (
      <p>
        {getCamperLockState(Number(camperId))} {group ? getGroupMembers(group.id).length : 0}
      </p>
    )
  },
}))

beforeEach(() => void asked.splice(0))

// As App has it: the board's own provider is around every page.
const open = (query: string) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LockGroupProvider>
        <MemoryRouter
          initialEntries={[`/camper/${String(PILAR)}/popout?session=1002&year=2026${query}`]}
        >
          <Routes>
            <Route path="/camper/:camperId/popout" element={<CamperPopout />} />
          </Routes>
        </MemoryRouter>
      </LockGroupProvider>
    </QueryClientProvider>
  )

it("has the camper's friend group in the scenario of its address", async () => {
  open('&scenario=plan1')
  expect(await screen.findByText('locked 3')).toBeInTheDocument()
  expect(asked.filter(([name]) => name === 'locked_groups')).toEqual([
    ['locked_groups', 'scenario = plan1 && session = sess2 && year = 2026'],
  ])
})

it("has none on CampMinder's cabins, where there are no friend groups, and reads none", async () => {
  open('')
  await waitFor(() => expect(screen.getByText('none 0')).toBeInTheDocument())
  expect(asked).toEqual([])
})
