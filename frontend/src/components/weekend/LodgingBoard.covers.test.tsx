/**
 * The weekend board asks what is drawn at the pointer before it takes a drop (`boardCovers`), as the summer board does.
 * jsdom can't drag, so `DndContext` is a pass-through that hands over the board's own collision detection.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LodgingUnitRow } from '../../types/lodging'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('../../hooks/useLodgingPlacement', () => ({
  useLodgingPlacement: () => ({ move: vi.fn(), isMoving: false }),
}))
vi.mock('../../hooks/useUnitAvailability', () => ({
  useUnitAvailability: () => ({ setAvailability: vi.fn(), pendingUnitId: '' }),
}))
vi.mock('../../hooks/useUnitMerge', () => ({
  useUnitMerge: () => ({ setCombined: vi.fn(), pendingUnitId: null }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

let detect: (args: unknown) => Array<{ id: string }>
let picture: string | undefined
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: (props: { children: ReactNode; collisionDetection: typeof detect }) => {
      detect = props.collisionDetection
      return <>{props.children}</>
    },
    DragOverlay: ({ className }: { className?: string }) => {
      picture = className
      return null
    },
  }
})

import { DRAG_PICTURE } from '../boardCovers'
import { UNPLACED_DROPPABLE_ID, unitDroppableId } from './dragPlacement'
import { LodgingBoard } from './LodgingBoard'

const CEDAR = unitDroppableId('cedar-1')
const RECT = { left: 0, top: 0, width: 300, height: 400, right: 300, bottom: 400 }

const cedar: LodgingUnitRow = {
  unit_id: 'u1',
  code: 'cedar-1',
  name: 'Cedar 1',
  area_code: 'CG',
  area_name: 'Cedar Grove',
  sleeps: 5,
  bathroom: 'shared',
  bathroom_group: '',
  near_bathhouse: false,
  has_power: false,
  has_ac: false,
  has_fridge: false,
  is_accessible: false,
  is_confirmed: false,
  is_active: true,
  is_container: false,
  inventory_class: 'family_pool',
  family_available_override: null,
  reason: '',
  is_family_available: true,
  map_x: 0.5,
  map_y: 0.5,
}

/** The ids a drop at the pointer reaches, with `top` drawn there over Cedar 1 and the list behind it. */
function dropOn(top: string) {
  const nodes = {
    [CEDAR]: '[data-unit-code="cedar-1"]',
    [UNPLACED_DROPPABLE_ID]: '[data-floating-badge]',
  }
  document.elementsFromPoint = () => [document.querySelector(top) as Element]
  return detect({
    pointerCoordinates: { x: 100, y: 90 },
    collisionRect: RECT,
    droppableContainers: Object.entries(nodes).map(([id, at]) => ({
      id,
      node: { current: document.querySelector(at) },
    })),
    droppableRects: new Map(Object.keys(nodes).map((id) => [id, RECT])),
  }).map((c) => c.id)
}

afterEach(() => {
  Reflect.deleteProperty(document, 'elementsFromPoint')
})

describe('LodgingBoard: a drop on what covers a cabin', () => {
  it('reaches nothing through the tab row, the cabin where it is in view, and the list where it is on top', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/weekend/fc1/housing']}>
          <nav>14 of 17 placed</nav>
          <LodgingBoard
            parties={[]}
            units={[cedar]}
            year={2026}
            sessionCmId={1000001}
            scenario="scn7x2k9qw3mnbv"
            canManage={true}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expect(dropOn('nav')).toEqual([])
    expect(dropOn('[data-unit-code="cedar-1"]')).toEqual([CEDAR])
    expect(dropOn('[data-floating-badge]')).toEqual([UNPLACED_DROPPABLE_ID])
    expect(picture).toBe(DRAG_PICTURE)
  })
})
