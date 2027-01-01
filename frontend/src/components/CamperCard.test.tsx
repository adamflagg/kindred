/**
 * kindred#2237 — CamperCard's right-click context menu and the kindred#2205
 * overlay token stack.
 *
 * The menu is rendered by cards INSIDE the expanded `ui/FloatingQueueBadge`
 * queue (see `FloatingUnassignedBadge`, which renders CamperCard rows straight
 * into the badge's popover). Both surfaces listened on `document` in the
 * bubble phase and neither stopped propagation, so a single Escape closed the
 * context menu AND collapsed the queue it was opened from — the kindred#2205
 * double-close, still live on the board.
 *
 * The menu is the overlay that sits ON TOP, so it is the one that needs the
 * token: once it swallows the key while topmost, the badge beneath it never
 * sees the press and needs no token of its own.
 *
 * Fictional data throughout.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'

import CamperCard from './CamperCard'
import { acquireOverlayToken, hasOpenModal, releaseOverlayToken } from '../kit/modalStack'
import { mockCamper } from '../test/mockData'
import { emptyCamperSatisfaction } from '../types/satisfaction'
import type { CampSessionsResponse } from '../types/pocketbase-types'

vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}))

vi.mock('../hooks', () => ({
  useBunkRequestContext: () => ({
    getSatisfiedRequestInfo: (cmId: number) => emptyCamperSatisfaction(cmId),
  }),
  useCamperHistoryContext: () => ({ getLastYearHistory: () => null }),
}))

const lockGroups = vi.hoisted((): { list: Array<{ id: string; name: string; color: string }> } => ({
  list: [],
}))

vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    addPendingCamper: vi.fn(),
    removePendingCamper: vi.fn(),
    getPendingAnimationDelay: () => 0,
    groups: lockGroups.list,
    addCamperToGroup: vi.fn(),
    getCamperLockGroup: () => null,
    getGroupMembers: () => [],
    setSelectedGroupId: vi.fn(),
    setIsLockPanelOpen: vi.fn(),
  }),
}))

describe('CamperCard — context-menu overlay token (kindred#2237)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  /**
   * `handleContextMenu` defers the open by one `requestAnimationFrame` (it
   * broadcasts `closeAllContextMenus` first and lets that settle), so every
   * test has to wait for the menu rather than assert synchronously.
   */
  async function openMenu() {
    const view = render(<CamperCard camper={mockCamper({ person_cm_id: 9001 })} isDraftMode />)
    const card = document.querySelector('[data-camper-card], button') as HTMLElement
    fireEvent.contextMenu(card)
    await waitFor(() => {
      expect(screen.getByText('View Details')).toBeInTheDocument()
    })
    return view
  }

  it('closes the menu on Escape when it is the only open overlay', async () => {
    await openMenu()

    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => {
      expect(screen.queryByText('View Details')).not.toBeInTheDocument()
    })
  })

  it('does NOT close once an overlay has opened on top of it', async () => {
    await openMenu()

    const topToken = acquireOverlayToken()
    try {
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.getByText('View Details')).toBeInTheDocument()
    } finally {
      releaseOverlayToken(topToken)
    }
  })

  // The defect this issue is actually about: the expanded FloatingQueueBadge
  // beneath the menu listens on `document` too. While the menu is topmost it
  // must swallow the key so the queue does not collapse alongside it.
  it('swallows the key while topmost, so the queue beneath does not also close', async () => {
    const beneath = vi.fn()
    document.addEventListener('keydown', beneath)
    try {
      await openMenu()

      fireEvent.keyDown(document, { key: 'Escape' })

      const escapes = beneath.mock.calls.filter(([e]) => (e as KeyboardEvent).key === 'Escape')
      expect(escapes).toHaveLength(0)
    } finally {
      document.removeEventListener('keydown', beneath)
    }
  })

  // A leaked token is invisible to a "does it still close?" test — a newly
  // acquired token is always last in the stack, so the freshly-opened menu is
  // topmost either way. Only the emptiness of the stack catches it.
  it('releases its overlay token on unmount, so the stack does not leak', async () => {
    const { unmount } = await openMenu()
    expect(hasOpenModal()).toBe(true)

    unmount()

    expect(hasOpenModal()).toBe(false)
  })

  it('opens clear of the strip the page keeps for its scrollbar', async () => {
    const page = vi
      .spyOn(document.documentElement, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 790, 3000))
    const menuWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    render(<CamperCard camper={mockCamper({ person_cm_id: 9003 })} isDraftMode />)
    fireEvent.contextMenu(document.querySelector('[data-camper-card]') as HTMLElement, {
      clientX: 780,
      clientY: 100,
    })
    const item = await screen.findByText('View Details')
    // 790 - 200 - 8
    expect(item.closest<HTMLElement>('[data-context-menu]')?.style.left).toBe('582px')
    menuWidth.mockRestore()
    page.mockRestore()
  })

  it('registers no token while the context menu is closed', () => {
    render(<CamperCard camper={mockCamper({ person_cm_id: 9002 })} isDraftMode />)
    expect(hasOpenModal()).toBe(false)
  })
})

describe('CamperCard: the right-click menu stays on the page', () => {
  /** As a browser lays them out: a page of 990 by 500, the menu 180 by 210, its "Add to Group" row the last one. */
  const MENU = { width: 180, height: 210 }
  const ROW = { width: 170, height: 36, above: 169 }
  let list = { width: 288, height: 120 }

  const isMenu = (el: Element) => el.matches('[data-context-menu]')
  const isList = (el: Element) => el.matches('[data-context-menu] .absolute:not([data-row-gap])')
  const px = (value: string) => Number.parseFloat(value)

  beforeEach(() => {
    list = { width: 288, height: 120 }
    MENU.width = 180
    lockGroups.list = [{ id: 'g1', name: 'Emma and Liam', color: '#22c55e' }]
    vi.stubGlobal('innerHeight', 500)
    const size = (side: 'width' | 'height') =>
      function (this: HTMLElement) {
        if (isList(this)) return list[side]
        if (!isMenu(this)) return 0
        // Near the right edge its words wrap into what is left there.
        if (side === 'width') return Math.min(MENU.width, 990 - (px(this.style.left) || 0))
        return side === 'height' && !this.querySelector('div.relative')
          ? MENU.height - ROW.height
          : MENU[side]
      }
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(size('width'))
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(size('height'))
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      if (this === document.documentElement) return new DOMRect(0, 0, 990, 3000)
      const menu = this.closest<HTMLElement>('[data-context-menu]')
      if (!menu || !this.matches('div.relative')) return new DOMRect(0, 0, 0, 0)
      return new DOMRect(
        px(menu.style.left) + 5,
        px(menu.style.top) + ROW.above,
        ROW.width,
        ROW.height
      )
    })
  })

  afterEach(() => {
    lockGroups.list = []
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function menuAt(clientX: number, clientY: number): Promise<HTMLElement> {
    render(<CamperCard camper={mockCamper({ person_cm_id: 9004 })} isDraftMode />)
    fireEvent.contextMenu(document.querySelector('[data-camper-card]') as HTMLElement, {
      clientX,
      clientY,
    })
    const item = await screen.findByText('View Details')
    return item.closest('[data-context-menu]') as HTMLElement
  }

  async function listAt(clientX: number, clientY: number) {
    const menu = await menuAt(clientX, clientY)
    const row = screen.getByText('Add to Group').closest('div.relative') as HTMLElement
    fireEvent.mouseEnter(row)
    const box = screen.getByText('Emma and Liam').closest('.absolute') as HTMLElement
    const rowTop = px(menu.style.top) + ROW.above
    return { box, top: rowTop + px(box.style.top) }
  }

  it('opens at the pointer where it fits', async () => {
    const menu = await menuAt(300, 100)
    expect([menu.style.left, menu.style.top]).toEqual(['300px', '100px'])
  })

  it('low in the window it moves up by its own height, so its last item shows', async () => {
    // 500 - 210 - 8
    expect((await menuAt(300, 460)).style.top).toBe('282px')
  })

  it('near the right edge it moves left by its own width, however wide its words make it', async () => {
    // 990 - 180 - 8
    expect((await menuAt(980, 100)).style.left).toBe('802px')
    cleanup()
    MENU.width = 230
    expect((await menuAt(980, 100)).style.left).toBe('752px')
  })

  it('moves left again when a longer row arrives while it is open', async () => {
    const card = () => <CamperCard camper={mockCamper({ person_cm_id: 9004 })} isDraftMode />
    const { rerender } = render(card())
    fireEvent.contextMenu(document.querySelector('[data-camper-card]') as HTMLElement, {
      clientX: 980,
      clientY: 100,
    })
    const menu = (await screen.findByText('View Details')).closest<HTMLElement>(
      '[data-context-menu]'
    )
    expect(menu?.style.left).toBe('802px')
    MENU.width = 230
    rerender(card())
    expect(menu?.style.left).toBe('752px')
  })

  it('moves up again when the groups arrive while it is open and add their row', async () => {
    const groups = lockGroups.list
    lockGroups.list = []
    const card = () => <CamperCard camper={mockCamper({ person_cm_id: 9004 })} isDraftMode />
    const { rerender } = render(card())
    fireEvent.contextMenu(document.querySelector('[data-camper-card]') as HTMLElement, {
      clientX: 300,
      clientY: 460,
    })
    const item = await screen.findByText('View Details')
    const menu = item.closest('[data-context-menu]') as HTMLElement
    expect(menu.style.top).toBe('318px')
    lockGroups.list = groups
    rerender(card())
    expect(screen.getByText('Add to Group')).toBeInTheDocument()
    expect(menu.style.top).toBe('282px')
  })

  it('in a window lower than the menu its first items show', async () => {
    vi.stubGlobal('innerHeight', 150)
    expect((await menuAt(300, 100)).style.top).toBe('8px')
  })

  it('opens the groups to the right of the row where they fit, tops in line', async () => {
    const { box, top } = await listAt(300, 50)
    expect(box).toHaveClass('left-full', 'ml-1')
    expect(top).toBe(219)
  })

  it('opens the groups to the left when the page ends before they do', async () => {
    const { box } = await listAt(700, 50)
    expect(box).toHaveClass('right-full', 'mr-1')
    expect(box).not.toHaveClass('left-full')
  })

  it('keeps them on the right when the left has no room either', async () => {
    list = { width: 700, height: 120 }
    expect((await listAt(400, 50)).box).toHaveClass('left-full')
  })

  it.each([
    ['right', 300, 'left-full'],
    ['left', 700, 'right-full'],
  ])(
    'the gap to a list on the %s is still the row, so crossing it keeps the list',
    async (_side, x, edge) => {
      const { box } = await listAt(x, 50)
      const gap = box.parentElement?.querySelector('[data-row-gap]')
      expect(gap).toHaveClass('absolute', 'w-1', edge)
    }
  )

  it('opens again without the list that stood open when Escape closed it', async () => {
    await listAt(300, 100)
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText('View Details')).toBeNull()
    })
    fireEvent.contextMenu(document.querySelector('[data-camper-card]') as HTMLElement, {
      clientX: 300,
      clientY: 50,
    })
    await screen.findByText('View Details')
    expect(screen.queryByText('Emma and Liam')).toBeNull()
  })

  it('low in the window the groups end where the row ends', async () => {
    // The row ends at 282 + 169 + 36.
    const { top } = await listAt(300, 460)
    expect(top + list.height).toBe(487)
  })

  it('a long list starts at the top of the window, not above it', async () => {
    list = { width: 288, height: 444 }
    const { top } = await listAt(300, 100)
    expect(top).toBe(8)
  })

  it('a list taller than the window scrolls in it', async () => {
    const { box } = await listAt(300, 100)
    // jsdom writes calc(100vh - 16px) its own way.
    expect(box.style.maxHeight).toBe('calc(-16px + 100vh)')
    expect(box.style.overflowY).toBe('auto')
  })
})

// The 21+ age rule is global (owner ruling 2026-09-22: cutoff raised from 18
// to 21 -- teens 18-20 are still campers in summer and teen programs): at 21
// and over the display drops the yy.mm months ("21.02" reads "21");
// under 21 the full yy.mm stays.
describe('CamperCard — age line', () => {
  beforeEach(() => {
    // Pin the calendar to the mocked viewing year (2025), so the card reads
    // the CURRENT-year rule: the age as of today, from birthdate (owner
    // ruling 2026-09-24). Each birthdate below gives the age in the test name.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2025-07-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('drops the months at 21 and over', () => {
    // Ruled change: was age 18.02 / "Age 18" under the old 18 cutoff.
    render(
      <CamperCard
        camper={mockCamper({ person_cm_id: 9003, age: 21.02, birthdate: '2004-05-01', grade: 12 })}
      />
    )
    expect(screen.getByText(/^Age 21 •/)).toBeInTheDocument()
    expect(screen.queryByText(/21\.02/)).toBeNull()
  })

  it('keeps yy.mm under 21', () => {
    render(
      <CamperCard
        camper={mockCamper({ person_cm_id: 9004, age: 11.06, birthdate: '2014-01-01', grade: 6 })}
      />
    )
    expect(screen.getByText(/^Age 11\.06 •/)).toBeInTheDocument()
  })

  it('says No birthdate, never age 0, when CampMinder has none', () => {
    render(
      <CamperCard camper={mockCamper({ person_cm_id: 9006, age: 0, birthdate: '', grade: 6 })} />
    )
    expect(screen.getByText('No birthdate • 6th')).toBeInTheDocument()
  })
})

// Owner ruling 2026-09-24: on a board for a PRIOR year the card shows the age
// at the board's session start, computed from birthdate — not the stored
// snapshot minus the year gap, which drifts by whenever that row last synced.
describe('CamperCard — age on a prior-year board', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Today is 2026; the mocked board year is 2025.
    vi.setSystemTime(new Date(2026, 8, 24, 12, 0, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("reads the age at the camper's session start", () => {
    // Olivia Chen, born 2013-03-15; her 2025 row's snapshot (12.11) was taken
    // early in 2026. Session started 2025-07-06 -> 12 years 3 months.
    // The old rule showed 12.11 - 1 = 11.11.
    const camper = mockCamper({
      person_cm_id: 9005,
      first_name: 'Olivia',
      last_name: 'Chen',
      name: 'Olivia Chen',
      age: 12.11,
      birthdate: '2013-03-15',
      grade: 7,
      expand: {
        session: { start_date: '2025-07-06 07:00:00.000Z' } as CampSessionsResponse,
      },
    })
    render(<CamperCard camper={camper} />)
    expect(screen.getByText(/^Age 12\.03 •/)).toBeInTheDocument()
    expect(screen.queryByText(/11\.11/)).toBeNull()
  })
})
