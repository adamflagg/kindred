// Capture proof for family `button` (12b, commit A): the small filled faces of the Family Camp write-in
// card and the assign-family modal, drawn from the UNMIGRATED code. Harnesses follow
// fields.weekend.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { AssignFamilyModal } from '../../components/weekend/AssignFamilyModal'
import { WriteInCard } from '../../components/weekend/WriteInCard'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { snip } from './snip'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../utils/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn() } }))

const PARTY = {
  grain: 'household',
  household_cm_id: 2000001,
  person_cm_id: 0,
  display_name: 'The Johnson Family',
  sort_name: 'Johnson',
  adults: [],
  children: [{ person_cm_id: 2000002, display_name: 'Emma Johnson' }],
  party_size: 3,
} as unknown as RosterPartyRow

const UNIT = {
  unit_id: 'u1',
  code: 'ridge-1',
  name: 'Ridge 1',
  sleeps: 4,
  bathroom: 'none',
  has_power: false,
  power_coverage: 'none',
  has_ac: false,
  has_fridge: false,
  has_shared_fridge: false,
  fridge_coverage: 'none',
  has_ramp: '',
  ramp_coverage: 'none',
  is_confirmed: true,
  is_active: true,
  is_container: false,
  is_family_available: true,
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('button capture 12b: weekend faces', () => {
  it('WriteInCard.tsx:383 save (solidXxs)', () => {
    render(
      <WriteInCard
        occupant={{ name: 'Liam Garcia', note: 'Kitchen lead, Fri–Sun', partySize: null }}
        onEdit={() => undefined}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit write-in Liam Garcia' }))
    expectFixture(
      'button',
      'write-in-card-383',
      snip([screen.getByRole('button', { name: 'Save' })])
    )
  })

  it('AssignFamilyModal.tsx:1314 write in (solidSmDim40)', () => {
    render(
      <AssignFamilyModal
        isOpen
        onClose={vi.fn()}
        unit={UNIT as never}
        parties={[PARTY]}
        units={[]}
        occupants={2}
        onSelect={vi.fn()}
        onWriteIn={vi.fn()}
        jotformFilings={[]}
      />,
      { wrapper }
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Burst pipe' } })
    expectFixture('button', 'assign-family-modal-1314', snip([screen.getByText('Write in')]))
  })
})
