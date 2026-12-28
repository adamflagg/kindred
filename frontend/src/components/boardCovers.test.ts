/**
 * A drop saves only into what staff can see at the pointer. jsdom lays nothing out, so the boxes are given here and
 * `elementsFromPoint` answers from the same boxes, topmost first, as the browser does. Fictional data throughout.
 */
import type { pointerWithin } from '@dnd-kit/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DRAG_PICTURE, pointerWithinVisible, rectIntersectionVisible } from './boardCovers'
import { createBoardCollisionDetection } from './weekend/boardCollision'

type Args = Parameters<typeof pointerWithin>[0]

interface Box {
  left: number
  top: number
  width: number
  height: number
}
interface Drawn {
  el: HTMLElement
  box: Box
}

/** What is drawn, topmost first. */
let drawn: Drawn[] = []
let droppables: Array<{ id: string; node: { current: HTMLElement }; box: Box }> = []

const within = (b: Box, x: number, y: number) =>
  x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height

function box(left: number, top: number, width: number, height: number): Box {
  return { left, top, width, height }
}

function draw(html: string, parent: Element, at: Box): HTMLElement {
  parent.insertAdjacentHTML('beforeend', html)
  const el = parent.lastElementChild as HTMLElement
  drawn.unshift({ el, box: at })
  return el
}

function droppable(id: string, el: HTMLElement, at: Box) {
  droppables.push({ id, node: { current: el }, box: at })
}

const rect = (b: Box) => ({ ...b, right: b.left + b.width, bottom: b.top + b.height })

/** The arguments dnd-kit hands over with the pointer at (x, y) and a dragged card of 200 by 60 hanging from it. */
function at(x: number, y: number, card = box(x - 20, y - 30, 200, 60)): Args {
  return {
    pointerCoordinates: { x, y },
    collisionRect: rect(card),
    droppableContainers: droppables,
    droppableRects: new Map(droppables.map((d) => [d.id, rect(d.box)])),
  } as unknown as Args
}

const ids = (found: ReturnType<typeof pointerWithin>) => found.map((c) => String(c.id))

let page: HTMLElement
let board: HTMLElement

beforeEach(() => {
  drawn = []
  droppables = []
  document.elementsFromPoint = (x, y) => drawn.filter((d) => within(d.box, x, y)).map((d) => d.el)
  // A page scrolled down: CEDAR runs up behind the tab row (65 to 122), WILLOW is under it after a 12px gap.
  page = draw('<main></main>', document.body, box(0, 0, 1280, 900))
  board = draw('<div data-board-wrapper></div>', page, box(30, -200, 1200, 1000))
  const cedar = box(30, -200, 280, 350)
  droppable('cedar', draw('<div></div>', board, cedar), cedar)
  const willow = box(30, 162, 280, 300)
  droppable('willow', draw('<div></div>', board, willow), willow)
  draw('<div>108 of 116 placed</div>', page, box(30, 65, 1200, 57))
})

afterEach(() => {
  document.body.replaceChildren()
  Reflect.deleteProperty(document, 'elementsFromPoint')
})

describe('a drop on something drawn over the board', () => {
  it('reaches no cabin behind the tab row', () => {
    expect(ids(pointerWithinVisible(at(100, 90)))).toEqual([])
    expect(ids(rectIntersectionVisible(at(100, 90)))).toEqual([])
  })

  it('reaches a cabin beside the row by neither way when only the dragged card overlaps it', () => {
    // The pointer is on the row, right of the last cabin, and the card hangs over CEDAR.
    expect(ids(rectIntersectionVisible(at(330, 110, box(200, 80, 200, 60))))).toEqual([])
  })

  it('reaches the same cabin in the part that is in view', () => {
    expect(ids(pointerWithinVisible(at(100, 140)))).toEqual(['cedar'])
  })

  it('looks past the picture under the pointer and past a message', () => {
    draw(`<div class="${DRAG_PICTURE}"><p>Emma Johnson</p></div>`, page, box(80, 110, 200, 60))
    draw('<div data-rht-toaster><p>Moved</p></div>', document.body, box(0, 0, 1280, 200))
    expect(ids(pointerWithinVisible(at(100, 140)))).toEqual(['cedar'])
    expect(ids(pointerWithinVisible(at(100, 90)))).toEqual([])
  })

  it('goes to the list of people to place, not to the cabin behind the list', () => {
    const list = box(200, 170, 320, 600)
    const badge = draw('<div data-floating-badge></div>', board, list)
    droppable('unassigned', badge, list)
    const row = box(210, 300, 300, 60)
    droppable('emma', draw('<div></div>', badge, row), row)
    // `pointerWithin` ranks by distance to the corners, so the smaller cabin comes before the tall list.
    expect(ids(pointerWithinVisible(at(250, 200)))).toEqual(['unassigned'])
    expect(ids(pointerWithinVisible(at(250, 320)))).toEqual(['emma', 'unassigned'])
    // Beside the list the cabin is in view.
    expect(ids(pointerWithinVisible(at(100, 200)))).toEqual(['willow'])
  })
})

describe('a drop in the gap between cabins', () => {
  it('still reaches the cabin that the dragged card is over', () => {
    expect(ids(rectIntersectionVisible(at(100, 156)))).toEqual(['willow', 'cedar'])
    // Beside the board, on the page itself.
    expect(ids(rectIntersectionVisible(at(20, 200, box(0, 180, 200, 60))))).toEqual(['willow'])
  })

  it('does not reach a cabin whose part under the card is behind the row', () => {
    // CEDAR now ends behind the row, and the gap under it is in view.
    const cedar = droppables[0]
    if (cedar) cedar.box = box(30, -240, 280, 355)
    expect(ids(rectIntersectionVisible(at(100, 124)))).toEqual([])
    const willow = droppables[1]
    if (willow) willow.box = box(30, 127, 280, 300)
    expect(ids(rectIntersectionVisible(at(100, 124)))).toEqual(['willow'])
  })

  it('stays with the weekend cabin the pointer just left, though the list covers most of that cabin', () => {
    // ASPEN is right of WILLOW after a 12px gap, and only its first 60px are left of the open list.
    const aspen = box(322, 162, 280, 300)
    droppable('aspen', draw('<div></div>', board, aspen), aspen)
    const list = box(382, 170, 320, 600)
    droppable('unassigned', draw('<div data-floating-badge></div>', board, list), list)
    const detect = createBoardCollisionDetection()
    expect(ids(detect(at(330, 250)))).toEqual(['aspen'])
    // In the gap, the middle of what the card covers of ASPEN is under the list.
    expect(ids(detect(at(316, 250)))).toEqual(['aspen'])
    // On the tab row it still saves nothing.
    expect(ids(detect(at(330, 110, box(310, 100, 200, 90))))).toEqual([])
  })
})

it('answers as before where nothing is drawn at the pointer, outside the window', () => {
  drawn = []
  expect(ids(pointerWithinVisible(at(100, 90)))).toEqual(['cedar'])
  expect(ids(rectIntersectionVisible(at(100, 90)))).toEqual(['cedar'])
})
