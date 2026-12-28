/**
 * The board asks what is drawn at the pointer before it takes a drop (`boardCovers`). jsdom can't drag, so
 * `DndContext` is a pass-through that hands over the board's own collision detection.
 */
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Bunk } from '../types/app-types'

vi.mock('./FloatingUnassignedBadge', () => ({ default: () => <div data-floating-badge /> }))
vi.mock('./LockGroupActionBar', () => ({ default: () => null }))
vi.mock('./LockGroupPanel', () => ({ default: () => null }))
vi.mock('./LockGroupsHub', () => ({ default: () => null }))
vi.mock('./BunkCard', () => ({ default: () => <div data-bunk-card /> }))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    pendingCampers: [],
    groups: [],
    membersByGroup: new Map(),
    isDraftMode: true,
    isLockPanelOpen: false,
    selectedGroupId: null,
  }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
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

import { DRAG_PICTURE } from './boardCovers'
import BunkingBoardByArea from './BunkingBoardByArea'

const RECT = { left: 0, top: 0, width: 300, height: 400, right: 300, bottom: 400 }

/** The ids a drop at the pointer reaches, with `top` drawn there over cabin G-9 and the list behind it. */
function dropOn(top: string) {
  const nodes = { 'bunk-g9': '[data-bunk-card]', unassigned: '[data-floating-badge]' }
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

describe('BunkingBoardByArea: a drop on what covers a cabin', () => {
  it('reaches nothing through the tab row, the cabin where it is in view, and the list where it is on top', () => {
    const bunks = [{ id: 'g9', cm_id: 9, name: 'G-9', gender: 'F' }] as unknown as Bunk[]
    render(
      <>
        <nav>108 of 116 placed</nav>
        <BunkingBoardByArea
          sessionId="s1"
          sessionCmId={1000001}
          bunks={bunks}
          campers={[]}
          selectedArea="all"
          onAreaChange={() => {}}
          onCamperMove={vi.fn()}
          onCampersMove={vi.fn()}
        />
      </>
    )
    expect(dropOn('nav')).toEqual([])
    expect(dropOn('[data-bunk-card]')).toEqual(['bunk-g9'])
    expect(dropOn('[data-floating-badge]')).toEqual(['unassigned'])
    expect(picture).toBe(DRAG_PICTURE)
  })
})
