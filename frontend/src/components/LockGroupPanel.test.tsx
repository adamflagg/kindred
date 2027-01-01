/**
 * LockGroupPanel layout + interaction tests.
 *
 * The panel must reserve bottom space (pb-20) when the action bar is visible,
 * so the fixed-bottom bar isn't covered by the panel.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AskedWindow } from '../test/AskedWindow'

// Controls what each useQuery returns — swap per test. Splitting by queryKey
// prevents the false-positive where groups and members queries share a fixture.
//
// `mockQueryData` is kept as a back-compat alias: tests that set it populate
// BOTH groups and members (matches the legacy single-fixture behavior so old
// tests keep working). New tests should prefer mockGroups / mockMembers
// directly, plus mockGroupsState / mockMembersState for loading/error coverage.
let mockGroups: unknown[] = []
let mockMembers: unknown[] = []
let mockQueryData: unknown[] = []
let mockGroupsState: { isLoading?: boolean; isError?: boolean; isStale?: boolean } = {}
const mockRefetchGroups = vi.fn()
let mockMembersState: { isLoading?: boolean; isError?: boolean } = {}

// Mock the lazy-loaded panel's React Query consumer.
vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return {
    ...actual,
    useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
      const key = String(queryKey[0] ?? '')
      if (key === 'locked-groups-panel') {
        return {
          data: mockGroups.length > 0 ? mockGroups : mockQueryData,
          isLoading: mockGroupsState.isLoading ?? false,
          isError: Boolean(mockGroupsState.isError) || Boolean(mockGroupsState.isStale),
          isLoadingError: mockGroupsState.isError ?? false,
          isRefetchError: mockGroupsState.isStale ?? false,
          refetch: mockRefetchGroups,
          error: mockGroupsState.isError ? new Error('groups query failed') : null,
        }
      }
      if (key === 'locked-group-members-panel') {
        return {
          data: mockMembers.length > 0 ? mockMembers : mockQueryData,
          isLoading: mockMembersState.isLoading ?? false,
          isError: mockMembersState.isError ?? false,
          isLoadingError: mockMembersState.isError ?? false,
          error: mockMembersState.isError ? new Error('members query failed') : null,
        }
      }
      return { data: [], isLoading: false, isError: false, error: null }
    },
    useMutation: (options: { onSuccess?: (data: unknown, variables: unknown) => void }) => ({
      mutate: (variables: unknown) => {
        options?.onSuccess?.(undefined, variables)
      },
      mutateAsync: () => Promise.resolve(),
      isPending: false,
    }),
    useQueryClient: () => ({ invalidateQueries: () => {} }),
  }
})
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getList: () => Promise.resolve({ items: [] }) }) },
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

const mockContext: {
  isActionBarVisible: boolean
  isLockPanelOpen: boolean
  groups: unknown[]
  membersByGroup: Record<string, unknown[]>
  selectedGroupId: string | null
  setSelectedGroupId: ReturnType<typeof vi.fn>
  setIsLockPanelOpen: ReturnType<typeof vi.fn>
  scenarioId: string
  sessionPbId: string
  isDraftMode: boolean
  getCamperLockGroup: (cmId: number) => unknown
  addCamperToGroup: ReturnType<typeof vi.fn>
} = {
  isActionBarVisible: false,
  isLockPanelOpen: true,
  groups: [],
  membersByGroup: {},
  selectedGroupId: null,
  setSelectedGroupId: vi.fn(),
  setIsLockPanelOpen: vi.fn(),
  scenarioId: 'scn-1',
  sessionPbId: 'sess-1',
  isDraftMode: true,
  getCamperLockGroup: () => null,
  addCamperToGroup: vi.fn(),
}
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => mockContext,
}))

import LockGroupPanel from './LockGroupPanel'
import { acquireOverlayToken, hasOpenModal, releaseOverlayToken } from '../kit/modalStack'

beforeEach(() => {
  mockQueryData = []
  mockGroups = []
  mockMembers = []
  mockGroupsState = {}
  mockMembersState = {}
  mockContext.isActionBarVisible = false
  mockContext.isLockPanelOpen = true
  mockContext.groups = []
  mockContext.membersByGroup = {}
  mockContext.selectedGroupId = null
  mockContext.getCamperLockGroup = () => null
  mockContext.addCamperToGroup = vi.fn()
})

describe('LockGroupPanel layout', () => {
  it('has top-0 and bottom-0 classes when action bar is hidden', () => {
    mockContext.isActionBarVisible = false
    const { container } = render(
      <LockGroupPanel isOpen={true} onClose={() => {}} sessionPbId="sess-1" scenarioId="scn-1" />
    )
    const root = container.querySelector('[data-panel="lock-group"]')
    expect(root?.className).toContain('top-0')
    expect(root?.className).toContain('bottom-0')
    expect(root?.className).not.toContain('pb-20')
    expect(root?.className).not.toContain('bottom-20')
  })

  it('adds bottom-20 (shrinks panel) when action bar is visible instead of padding', () => {
    mockContext.isActionBarVisible = true
    const { container } = render(
      <LockGroupPanel isOpen={true} onClose={() => {}} sessionPbId="sess-1" scenarioId="scn-1" />
    )
    const root = container.querySelector('[data-panel="lock-group"]')
    expect(root?.className).toContain('top-0')
    expect(root?.className).toContain('bottom-20')
    expect(root?.className).not.toContain('pb-20')
    expect(root?.className).not.toContain('bottom-0')
  })
})

describe('LockGroupPanel — α visual treatment on selected group', () => {
  const testGroup = { id: 'group-abc', name: 'The Lovins', color: '#ec4899' }

  it('applies the group color as a tinted background on the selected group header', () => {
    mockQueryData = [testGroup]
    const { container } = render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
      />
    )
    const header = container.querySelector<HTMLElement>('[data-group-id="group-abc"]')
    expect(header).not.toBeNull()
    // Stripe is always present (group identity); selection adds the tint
    expect(header?.className).toContain('border-l-4')
    expect(header?.style.borderLeftColor).toBeTruthy()
    expect(header?.style.backgroundColor).toBeTruthy()
  })

  it('keeps the stripe but omits the tint when the group is not selected', () => {
    mockQueryData = [testGroup]
    const { container } = render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId={null}
      />
    )
    const header = container.querySelector<HTMLElement>('[data-group-id="group-abc"]')
    expect(header).not.toBeNull()
    // Stripe still present, but no tint
    expect(header?.className).toContain('border-l-4')
    expect(header?.style.borderLeftColor).toBeTruthy()
    expect(header?.style.backgroundColor).toBeFalsy()
  })
})

describe('LockGroupPanel — ＋ Add member picker', () => {
  const testGroup = { id: 'group-abc', name: 'The Lovins', color: '#ec4899' }

  it('renders the Add Member button inside the expanded group body', () => {
    mockQueryData = [testGroup]
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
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
    expect(screen.getByRole('button', { name: /add member/i })).toBeInTheDocument()
  })

  it('filters out campers already in any group from the picker results', () => {
    mockQueryData = [testGroup]
    mockContext.getCamperLockGroup = (cmId: number) =>
      cmId === 1000001 ? { id: 'group-abc' } : null
    render(
      <LockGroupPanel
        isOpen={true}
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
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    // Liam should be selectable; Emma should not appear in the dropdown
    expect(screen.queryByRole('option', { name: /emma johnson/i })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /liam garcia/i })).toBeInTheDocument()
  })

  it.each(['teddy winterbourne', 'Theodore "Teddy" Winterbourne', 'dore Winter', 'winterbourne'])(
    'finds a camper by nickname and last name, and by all it found before: %s',
    (typed) => {
      mockQueryData = [testGroup]
      mockContext.getCamperLockGroup = () => null
      const theodore = {
        id: 'pb-1',
        person_cm_id: 1000001,
        name: 'Theodore Winterbourne',
        first_name: 'Theodore',
        last_name: 'Winterbourne',
        preferred_name: 'Teddy',
      }
      render(
        <LockGroupPanel
          isOpen={true}
          onClose={() => {}}
          sessionPbId="sess-1"
          scenarioId="scn-1"
          selectedGroupId="group-abc"
          sessionCampers={[
            theodore as never,
            { id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never,
          ]}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: /add member/i }))
      fireEvent.change(screen.getByPlaceholderText(/filter campers/i), { target: { value: typed } })
      expect(screen.getByRole('option')).toHaveTextContent('Theodore Winterbourne')
    }
  )

  it('invokes addCamperToGroup with the selected camper + group id', async () => {
    const addCamperToGroup = vi.fn().mockResolvedValue(undefined)
    mockQueryData = [testGroup]
    mockContext.getCamperLockGroup = () => null
    mockContext.addCamperToGroup = addCamperToGroup
    const liam = { id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[liam]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    fireEvent.click(screen.getByRole('option', { name: /liam garcia/i }))
    await Promise.resolve()
    expect(addCamperToGroup).toHaveBeenCalledWith(liam, 'group-abc')
  })

  it('offers nobody for a group of twelve, and says it is full', () => {
    mockGroups = [testGroup]
    mockMembers = Array.from({ length: 12 }, (_, i) => ({
      id: `mem-${i}`,
      group: 'group-abc',
      attendee: `att-${i}`,
    }))
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.getByText('This group is full (max 12).')).toBeInTheDocument()
  })

  it('offers campers again when one of the twelve has cancelled', () => {
    mockGroups = [testGroup]
    mockMembers = Array.from({ length: 12 }, (_, i) => ({
      id: `mem-${i}`,
      group: 'group-abc',
      attendee: `att-${i}`,
      expand: { attendee: { status_id: i === 0 ? 32 : 2 } },
    }))
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByRole('option')).toBeInTheDocument()
  })

  it('closes the picker when clicking outside', () => {
    mockQueryData = [testGroup]
    mockContext.groups = [testGroup] as never
    mockContext.membersByGroup = { 'group-abc': [] }
    mockContext.selectedGroupId = 'group-abc'
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByPlaceholderText(/filter campers/i)).toBeInTheDocument()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByPlaceholderText(/filter campers/i)).not.toBeInTheDocument()
  })

  it('portaled dropdown uses fixed width w-[260px] to prevent full-viewport stretch', () => {
    mockQueryData = [testGroup]
    mockContext.groups = [testGroup] as never
    mockContext.membersByGroup = { 'group-abc': [] }
    mockContext.selectedGroupId = 'group-abc'
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    const dropdown = screen.getByPlaceholderText(/filter campers/i).closest('div[class]')
    expect(dropdown?.className).toContain('w-[260px]')
  })
})

describe('LockGroupPanel — gender-scoped AddMemberPicker', () => {
  // Gender is on the person: attendees has no gender column.
  const ALL_GENDER = { id: 's9', cm_id: 1009, name: 'All-Gender Cabin', session_type: 'ag' }
  const maleOnlyMembers = [
    {
      id: 'mem-1',
      group: 'group-abc',
      attendee: 'att-1',
      expand: {
        attendee: { expand: { person: { id: 'p1', cm_id: 9001, gender: 'M' } } },
      },
    },
    {
      id: 'mem-2',
      group: 'group-abc',
      attendee: 'att-2',
      expand: {
        attendee: { expand: { person: { id: 'p2', cm_id: 9002, gender: 'M' } } },
      },
    },
  ]
  const mixedMembers = [
    {
      id: 'mem-3',
      group: 'group-abc',
      attendee: 'att-3',
      expand: {
        attendee: {
          expand: { person: { id: 'p3', cm_id: 9003, gender: 'M' }, session: ALL_GENDER },
        },
      },
    },
    {
      id: 'mem-4',
      group: 'group-abc',
      attendee: 'att-4',
      expand: {
        attendee: {
          expand: { person: { id: 'p4', cm_id: 9004, gender: 'F' }, session: ALL_GENDER },
        },
      },
    },
  ]
  const testGroup = { id: 'group-abc', name: 'The Lovins', color: '#ec4899' }

  it('locks picker to "M" when all current members are male', () => {
    mockGroups = [testGroup]
    mockMembers = maleOnlyMembers
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[
          { id: 'pb-1', person_cm_id: 1000001, name: 'Riley Sam', gender: 'M' } as never,
          { id: 'pb-2', person_cm_id: 1000002, name: 'Sophia Lee', gender: 'F' } as never,
        ]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByRole('option', { name: /riley sam/i })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /sophia lee/i })).not.toBeInTheDocument()
  })

  it('does NOT lock picker gender when group has mixed-gender members (AG cabin)', () => {
    mockGroups = [testGroup]
    mockMembers = mixedMembers
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[
          {
            id: 'pb-1',
            person_cm_id: 1000001,
            name: 'Riley Sam',
            gender: 'M',
            expand: { session: ALL_GENDER },
          } as never,
          {
            id: 'pb-2',
            person_cm_id: 1000002,
            name: 'Sophia Lee',
            gender: 'F',
            expand: { session: ALL_GENDER },
          } as never,
        ]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByRole('option', { name: /riley sam/i })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /sophia lee/i })).toBeInTheDocument()
  })

  it('does NOT lock picker gender when group is empty', () => {
    mockGroups = [testGroup]
    mockMembers = [] // membersByGroup['group-abc'] = []
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[
          { id: 'pb-1', person_cm_id: 1000001, name: 'Riley Sam', gender: 'M' } as never,
          { id: 'pb-2', person_cm_id: 1000002, name: 'Sophia Lee', gender: 'F' } as never,
        ]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByRole('option', { name: /riley sam/i })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /sophia lee/i })).toBeInTheDocument()
  })
})

describe('LockGroupPanel — who can be in a group', () => {
  const testGroup = { id: 'group-abc', name: 'The Lovins', color: '#ec4899' }
  const SESSION = { id: 's2', cm_id: 1002, name: 'Session 2', session_type: 'main' }
  const ALL_GENDER = { id: 's9', cm_id: 1009, name: 'All-Gender Cabin', session_type: 'ag' }

  const member = (cmId: number, gender: string, session = SESSION) => ({
    id: `mem-${cmId}`,
    group: 'group-abc',
    attendee: `att-${cmId}`,
    expand: {
      attendee: { expand: { person: { id: `p${cmId}`, cm_id: cmId, gender }, session } },
    },
  })
  const camper = (cmId: number, name: string, gender: string, session = SESSION) =>
    ({ id: `c${cmId}`, person_cm_id: cmId, name, gender, expand: { session } }) as never

  const show = (members: unknown[], sessionCampers: never[] = []) => {
    mockGroups = [testGroup]
    mockMembers = members
    render(
      <LockGroupPanel
        isOpen
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={sessionCampers}
      />
    )
  }
  const offered = () => {
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    return screen.queryAllByRole('option').map((option) => option.textContent)
  }
  const EVERYONE = [
    camper(1, 'Tariq Castellanos', 'M'),
    camper(2, 'Greta Nakagawa', 'F'),
    camper(3, 'Shiloh Achterberg', 'NB'),
    camper(4, 'Fiona Lindqvist', 'F', ALL_GENDER),
  ]

  it.each([
    ['girls', [member(9001, 'F')], ['Greta Nakagawa', 'Shiloh Achterberg']],
    ['boys', [member(9001, 'M')], ['Tariq Castellanos', 'Shiloh Achterberg']],
    // CampMinder's "Other" is NB on the board. The group is neither boys nor girls yet.
    [
      'non-binary campers',
      [member(9001, 'Other')],
      ['Tariq Castellanos', 'Greta Nakagawa', 'Shiloh Achterberg'],
    ],
  ])('a group of %s is offered only campers who fit it', (_who, members, names) => {
    show(members, EVERYONE)
    expect(offered()).toEqual(names)
  })

  it('an all-gender group whose members so far are girls is still offered boys', () => {
    show([member(9001, 'F', ALL_GENDER)], [camper(1, 'Tariq Castellanos', 'M', ALL_GENDER)])
    expect(offered()).toEqual(['Tariq Castellanos'])
  })

  it('says why when a camper it was asked for does not fit', () => {
    show([member(9001, 'F')], EVERYONE)
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    fireEvent.change(screen.getByPlaceholderText(/filter campers/i), {
      target: { value: 'tariq' },
    })
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.getByText("Nobody else fits this group's gender and session.")).toBeVisible()
  })

  it('names a camper with no preferred name on file in full', () => {
    const tamsin = member(9001, 'F')
    Object.assign(tamsin.expand.attendee.expand.person, {
      first_name: 'Tamsin',
      last_name: 'Kobayashi',
      preferred_name: '',
    })
    show([tamsin])
    expect(screen.getByText('Tamsin Kobayashi')).toBeVisible()
  })

  it.each([
    ['a boy and a girl', [member(9001, 'M'), member(9002, 'F')]],
    [
      'a boy, a girl and a non-binary camper',
      [member(9001, 'M'), member(9002, 'F'), member(9003, 'Other')],
    ],
  ])('warns about %s in one group', (_who, members) => {
    show(members)
    expect(screen.getByText(/^Cross-gender/)).toBeVisible()
  })

  it.each([
    ['two girls', [member(9001, 'F'), member(9002, 'F')]],
    ['a girl and a non-binary camper', [member(9001, 'F'), member(9002, 'Other')]],
    [
      'a boy and a girl in an all-gender session',
      [member(9001, 'M', ALL_GENDER), member(9002, 'F', ALL_GENDER)],
    ],
  ])('does not warn about %s', (_who, members) => {
    show(members)
    expect(screen.queryByText('Validation Issues')).not.toBeInTheDocument()
  })
})

describe('LockGroupPanel — a camper who is not enrolled', () => {
  const testGroup = { id: 'group-abc', name: 'Pond pals', color: '#ec4899' }
  const SESSION = { id: 's2', cm_id: 1002, name: 'Session 2', session_type: 'main' }
  const saved = (
    cmId: number,
    last: string,
    gender: string,
    enrolment: object = {},
    preferred_name = ''
  ) => ({
    id: `mem-${cmId}`,
    group: 'group-abc',
    attendee: `att-${cmId}`,
    expand: {
      attendee: {
        person_id: cmId,
        status_id: 2,
        retired_at: '',
        ...enrolment,
        expand: {
          person: {
            id: `p${cmId}`,
            cm_id: cmId,
            first_name: 'Pilar',
            last_name: last,
            preferred_name,
            gender,
          },
          session: SESSION,
        },
      },
    },
  })
  const CANCELLED = { status_id: 32 }
  const show = (members: unknown[], more: object = {}) => {
    mockGroups = [testGroup]
    mockMembers = members
    render(
      <LockGroupPanel
        isOpen
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        {...more}
      />
    )
  }

  it.each([
    ['has cancelled', CANCELLED],
    ['is gone from CampMinder', { retired_at: '2027-04-01 12:00:00.000Z' }],
  ])('is not listed or counted: %s', (_why, enrolment) => {
    show([saved(1, 'Birdsong', 'F'), saved(2, 'Voss', 'F'), saved(3, 'Nakagawa', 'F', enrolment)])
    expect(screen.getByText('Pilar Birdsong')).toBeVisible()
    expect(screen.queryByText('Pilar Nakagawa')).not.toBeInTheDocument()
    expect(screen.getByText('• 2 campers')).toBeVisible()
    expect(screen.getByText('1 group • 2 campers locked')).toBeVisible()
  })

  it('does not call a group empty that keeps the row of a camper who cancelled', () => {
    show([saved(1, 'Nakagawa', 'F', CANCELLED)])
    render(<AskedWindow />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('No enrolled camper is in it.')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  })

  it.each([
    ['Pip Birdsong', 'Pip Birdsong'],
    ['pilar', 'Pilar Birdsong'],
    ['Birdsong', 'Birdsong Birdsong'],
  ])('names a member whose nickname is "%s" %s', (preferred, shown) => {
    show([saved(1, 'Birdsong', 'F', {}, preferred)])
    expect(screen.getByText(shown)).toBeVisible()
  })

  it('does not set off a warning, nor narrow who can be added', () => {
    show([saved(1, 'Birdsong', 'F'), saved(2, 'Castellanos', 'M', CANCELLED)], {
      sessionCampers: [
        {
          id: 'c9',
          person_cm_id: 9,
          name: 'Greta Voss',
          gender: 'F',
          expand: { session: SESSION },
        },
      ],
    })
    expect(screen.queryByText('Validation Issues')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByRole('option')).toHaveTextContent('Greta Voss')
  })

  it("does not keep the group out of its own area's list", () => {
    show([saved(1, 'Birdsong', 'F'), saved(2, 'Voss', 'F', CANCELLED)], {
      selectedArea: 'girls',
      campers: [{ id: 'c1', person_cm_id: 1, gender: 'F', expand: { session: SESSION } }],
    })
    expect(screen.getByText('Pond pals')).toBeVisible()
  })

  it('leaves a group of only cancelled campers there, empty', () => {
    show([saved(1, 'Birdsong', 'F', CANCELLED), saved(2, 'Voss', 'F', CANCELLED)])
    expect(screen.getByText('Pond pals')).toBeVisible()
    expect(screen.getByText('• 0 campers')).toBeVisible()
    expect(screen.getByText('No members yet. Add campers using Ctrl+Click.')).toBeVisible()
  })

  const twelve = Array.from({ length: 12 }, (_, i) => saved(i + 1, `Birdsong ${i + 1}`, 'F'))

  it('does not make a group of twelve too large', () => {
    show([...twelve, saved(13, 'Voss', 'F', CANCELLED)])
    expect(screen.getByText('• 12 campers')).toBeVisible()
    expect(screen.queryByText('Validation Issues')).not.toBeInTheDocument()
  })

  it('is back by themselves once enrolled again, and a group that is then too large says so', () => {
    show([...twelve, saved(13, 'Voss', 'F')])
    expect(screen.getByText('Pilar Voss')).toBeVisible()
    expect(screen.getByText('• 13 campers')).toBeVisible()
    expect(screen.getByText('Too many campers: 13 (max 12)')).toBeVisible()
  })
})

describe('LockGroupPanel — query error states (#1499 issue #3)', () => {
  it('shows an error branch when the groups query fails', () => {
    mockGroupsState = { isError: true }
    render(
      <LockGroupPanel isOpen={true} onClose={() => {}} sessionPbId="sess-1" scenarioId="scn-1" />
    )
    const errorPanel = document.querySelector('[data-panel-error]')
    expect(errorPanel).not.toBeNull()
    expect(errorPanel?.textContent).toMatch(/failed to load friend groups/i)
  })

  it('keeps the groups under one line when a later refresh fails', () => {
    mockGroupsState = { isStale: true }
    render(
      <LockGroupPanel isOpen={true} onClose={() => {}} sessionPbId="sess-1" scenarioId="scn-1" />
    )
    expect(document.querySelector('[data-panel-error]')).toBeNull()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(mockRefetchGroups).toHaveBeenCalledTimes(1)
  })

  it('shows an error branch when the members query fails', () => {
    mockMembersState = { isError: true }
    render(
      <LockGroupPanel isOpen={true} onClose={() => {}} sessionPbId="sess-1" scenarioId="scn-1" />
    )
    const errorPanel = document.querySelector('[data-panel-error]')
    expect(errorPanel).not.toBeNull()
    expect(errorPanel?.textContent).toMatch(/failed to load friend groups/i)
  })

  it('does NOT show empty-state when error is set', () => {
    mockGroupsState = { isError: true }
    // groups stays empty — would have rendered "No friend groups yet"
    render(
      <LockGroupPanel isOpen={true} onClose={() => {}} sessionPbId="sess-1" scenarioId="scn-1" />
    )
    expect(screen.queryByText(/no friend groups yet/i)).not.toBeInTheDocument()
  })
})

describe('LockGroupPanel — AddMemberPicker a11y + portal tagging (#1499 issues #6, #8)', () => {
  const testGroup = { id: 'group-abc', name: 'The Lovins', color: '#ec4899' }

  it('trigger button exposes aria-haspopup="listbox" and aria-expanded toggles with open state', () => {
    mockGroups = [testGroup]
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
      />
    )
    const trigger = screen.getByRole('button', { name: /add member/i })
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })

  it('Escape key closes the open picker', () => {
    mockGroups = [testGroup]
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByPlaceholderText(/filter campers/i)).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByPlaceholderText(/filter campers/i)).not.toBeInTheDocument()
  })

  it('kindred#2237: does NOT close on Escape once a further overlay has opened on top of it', () => {
    // AddMemberPicker used a capture-phase `document` listener with
    // `stopPropagation` "to stop it before an outer modal listener reacts"
    // (its own comment) — precisely the shape kindred#2237 flags: it wins
    // against the ONE outer listener it names, but a genuine second overlay
    // (registered in the same kindred#2205 token stack) opened on top of
    // THIS picker still needs the key, not the picker underneath it.
    mockGroups = [testGroup]
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByPlaceholderText(/filter campers/i)).toBeInTheDocument()

    const topToken = acquireOverlayToken()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByPlaceholderText(/filter campers/i)).toBeInTheDocument()

    releaseOverlayToken(topToken)
  })

  it('kindred#2237: releases its overlay token on unmount, so the stack does not leak', () => {
    mockGroups = [testGroup]
    mockContext.getCamperLockGroup = () => null
    const { unmount } = render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    expect(screen.getByPlaceholderText(/filter campers/i)).toBeInTheDocument()

    unmount()

    expect(hasOpenModal()).toBe(false)
  })

  it('portaled dropdown carries data-panel="lock-group-picker" so the board click-outside whitelists it', () => {
    mockGroups = [testGroup]
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /add member/i }))
    const dropdown = document.querySelector('[data-panel="lock-group-picker"]')
    expect(dropdown).not.toBeNull()
  })
})

describe('LockGroupPanel — AddMemberPicker reposition on scroll (#1499 issue #5)', () => {
  const testGroup = { id: 'group-abc', name: 'The Lovins', color: '#ec4899' }

  it('recomputes dropdown position when window scrolls', () => {
    mockGroups = [testGroup]
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
      />
    )
    const trigger = screen.getByRole('button', { name: /add member/i })
    // Force a non-zero rect from getBoundingClientRect so we can observe a change.
    const originalGetRect = trigger.getBoundingClientRect.bind(trigger)
    trigger.getBoundingClientRect = () => ({
      top: 100,
      bottom: 120,
      left: 200,
      right: 260,
      width: 60,
      height: 20,
      x: 200,
      y: 100,
      toJSON: () => ({}),
    })
    fireEvent.click(trigger)
    const dropdownBefore = document.querySelector('[data-panel="lock-group-picker"]') as HTMLElement
    expect(dropdownBefore).not.toBeNull()
    const topBefore = dropdownBefore.style.top
    expect(topBefore).toBe('124px') // bottom (120) + 4

    // Simulate scroll: trigger has moved up to y=50
    trigger.getBoundingClientRect = () => ({
      top: 50,
      bottom: 70,
      left: 200,
      right: 260,
      width: 60,
      height: 20,
      x: 200,
      y: 50,
      toJSON: () => ({}),
    })
    fireEvent.scroll(window)
    const dropdownAfter = document.querySelector('[data-panel="lock-group-picker"]') as HTMLElement
    expect(dropdownAfter.style.top).toBe('74px') // bottom (70) + 4

    trigger.getBoundingClientRect = originalGetRect
  })
})

describe('LockGroupPanel — AddMemberPicker near the foot of the window', () => {
  it('opens its list over the button, not off the window', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(231)
    mockGroups = [{ id: 'group-abc', name: 'The Lovins', color: '#ec4899' }]
    mockContext.getCamperLockGroup = () => null
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[{ id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never]}
      />
    )
    const trigger = screen.getByRole('button', { name: /add member/i })
    trigger.getBoundingClientRect = () => new DOMRect(40, 700, 80, 20)
    fireEvent.click(trigger)
    const list = document.querySelector<HTMLElement>('[data-panel="lock-group-picker"]')
    expect(list?.style.bottom).toBe('72px')
    height.mockRestore()
  })
})

describe('LockGroupPanel — deleting the selected group clears selectedGroupId', () => {
  const testGroup = {
    id: 'group-abc',
    name: 'Emma Squad',
    color: '#ff0000',
    scenario_id: 'scn-1',
    session_pb_id: 'sess-1',
    year: 2026,
    collectionId: 'col1',
    collectionName: 'locked_groups',
    created: '',
    updated: '',
  }

  it('asks first, then calls onGroupSelect(null) when the selected group is deleted', async () => {
    const onGroupSelect = vi.fn()
    mockQueryData = [testGroup]
    mockContext.membersByGroup = { 'group-abc': [] }

    render(
      <>
        <LockGroupPanel
          isOpen={true}
          onClose={() => {}}
          sessionPbId="sess-1"
          scenarioId="scn-1"
          selectedGroupId="group-abc"
          onGroupSelect={onGroupSelect}
        />
        <AskedWindow />
      </>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }))

    expect(screen.getByRole('dialog', { name: 'Delete "Emma Squad"?' })).toBeInTheDocument()
    expect(onGroupSelect).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Group' }))
    await waitFor(() => expect(onGroupSelect).toHaveBeenCalledWith(null))
  })

  it.each([
    [0, 'No enrolled camper is in it.'],
    [1, 'This will remove its 1 camper from the group.'],
    [2, 'This will remove all 2 campers from the group.'],
  ])('says what goes with a group of %i, and Cancel deletes nothing', (count, words) => {
    const onGroupSelect = vi.fn()
    mockGroups = [testGroup]
    mockMembers = Array.from({ length: count }, (_, i) => ({
      id: `m${String(i)}`,
      group: 'group-abc',
      attendee: `att-${String(i)}`,
    }))
    render(
      <>
        <LockGroupPanel
          isOpen={true}
          onClose={() => {}}
          sessionPbId="sess-1"
          scenarioId="scn-1"
          selectedGroupId="group-abc"
          onGroupSelect={onGroupSelect}
        />
        <AskedWindow />
      </>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }))
    expect(screen.getByRole('dialog', { name: 'Delete "Emma Squad"?' })).toHaveTextContent(words)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: /^Delete/ })).toBeNull()
    expect(onGroupSelect).not.toHaveBeenCalled()
  })
})

// jsx-a11y sweep (board-graph-users chunk): the group header's expand/collapse
// toggle was a `<div onClick>` with no keyboard listener. It can't become the
// whole header <button> (the header also contains a nested "Delete group"
// button, and buttons cannot nest), so only the toggle portion — chevron,
// name, member count — moves into a real <button>, sibling to Delete.
describe('LockGroupPanel — group header toggle is keyboard reachable', () => {
  const testGroup = {
    id: 'group-abc',
    name: 'The Lovins',
    color: '#ec4899',
    scenario_id: 'scn-1',
    session_pb_id: 'sess-1',
    year: 2026,
    collectionId: 'col1',
    collectionName: 'locked_groups',
    created: '',
    updated: '',
  }

  it('expands the group body with Enter on the header toggle', async () => {
    mockQueryData = [testGroup]
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId={null}
      />
    )

    expect(screen.queryByText('Group Name')).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: /The Lovins/ })
    toggle.focus()
    await userEvent.keyboard('{Enter}')

    expect(screen.getByText('Group Name')).toBeInTheDocument()
  })

  it('keeps the Delete button independently clickable, not nested in the toggle', () => {
    mockQueryData = [testGroup]
    mockContext.membersByGroup = { 'group-abc': [] }
    render(
      <LockGroupPanel
        isOpen={true}
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
      />
    )

    const deleteButton = screen.getByRole('button', { name: 'Delete group' })
    const toggle = screen.getByRole('button', { name: /The Lovins/ })
    expect(toggle).not.toContainElement(deleteButton)
  })
})
