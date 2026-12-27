/**
 * The summer board's figures and its area filter, at the free end of the tab row (owner, 2026-12-26: "Up beside the
 * tabs"). Cabins say who is placed, never how full the session's plan is (owner, 2026-12-23, #2942).
 */

import { Segmented } from '../../kit/Segmented'
import { TabRowFigure, TabRowFigures, TabRowTodo } from '../../kit/TabRowFigures'
import type { Bunk, Camper } from '../../types/app-types'
import { getEffectivelyUnassignedCampers } from '../bunkingBoardHelpers'

export type BunkArea = 'all' | 'boys' | 'girls' | 'all-gender'

export interface AreaFilterBarProps {
  /** Currently selected area filter */
  selectedArea: BunkArea
  /** Callback when area is changed */
  onAreaChange: (area: BunkArea) => void
  /** Whether to show All-Gender option */
  showAgArea: boolean
  bunks: Bunk[]
  campers: Camper[]
  /** The session's all-gender sub-sessions: their campers count under All-Gender only. */
  agSessionCmIds: number[]
  /** The amber words were pressed: show who still needs a bunk. */
  onShowUnassigned: () => void
}

/**
 * Get available areas based on whether AG is available
 */
// eslint-disable-next-line react-refresh/only-export-components -- Utility function for area options
export function getAvailableAreas(showAgArea: boolean): Record<string, string> {
  const baseAreas: Record<string, string> = {
    all: 'All',
    boys: 'Boys',
    girls: 'Girls',
  }

  return showAgArea ? { ...baseAreas, 'all-gender': 'All-Gender' } : baseAreas
}

const BUNK_GENDERS: Readonly<Record<Exclude<BunkArea, 'all'>, readonly string[]>> = {
  boys: ['m', 'boys'],
  girls: ['f', 'girls'],
  'all-gender': ['ag', 'all-gender', 'nb', 'mixed'],
}

/** A cabin's area is its own gender. */
const bunkIn = (bunk: Bunk, area: BunkArea) =>
  area === 'all' || BUNK_GENDERS[area].includes(bunk.gender.toLowerCase())

/** A camper's area is their session and gender, not their cabin, so someone with no cabin still counts in one. */
function camperIn(camper: Camper, area: BunkArea, agSessions: ReadonlySet<number>): boolean {
  if (area === 'all') return true
  if (agSessions.has(camper.session_cm_id)) return area === 'all-gender'
  return area !== 'all-gender' && camper.gender === (area === 'boys' ? 'M' : 'F')
}

const plural = (n: number, one: string) => `${String(n)} ${n === 1 ? one : `${one}s`}`

/** "50 boys, 66 girls", for a choice that mixes them. */
function boysAndGirls(campers: readonly Camper[]): string {
  const of = (gender: string) => campers.filter((camper) => camper.gender === gender).length
  return `${plural(of('M'), 'boy')}, ${plural(of('F'), 'girl')}`
}

export default function AreaFilterBar({
  selectedArea,
  onAreaChange,
  showAgArea,
  bunks,
  campers,
  agSessionCmIds,
  onShowUnassigned,
}: AreaFilterBarProps) {
  const agSessions = new Set(agSessionCmIds)
  const cabins = bunks.filter((bunk) => bunkIn(bunk, selectedArea))
  const cabinIds = new Set(cabins.map((bunk) => bunk.id))
  const people = campers.filter((camper) => camperIn(camper, selectedArea, agSessions))
  const placed = people.filter((c) => c.assigned_bunk && cabinIds.has(c.assigned_bunk)).length
  // Every bunk, not the area's: the same rule as the list it opens, so a bunk outside this session counts as none.
  const left = getEffectivelyUnassignedCampers(people, bunks).length

  return (
    <>
      <TabRowFigures>
        <TabRowFigure>
          <b>{placed}</b> of <b>{people.length}</b> placed, <b>{cabins.length}</b>{' '}
          {cabins.length === 1 ? 'bunk' : 'bunks'}
        </TabRowFigure>
        <TabRowTodo count={left} one="needs a bunk" many="need a bunk" onClick={onShowUnassigned} />
      </TabRowFigures>
      <Segmented
        label="Area"
        className="ml-2 flex-none"
        value={selectedArea}
        options={Object.entries(getAvailableAreas(showAgArea)).map(([key, label]) => {
          const area = key as BunkArea
          const inArea = campers.filter((camper) => camperIn(camper, area, agSessions))
          return {
            value: area,
            label,
            count: inArea.length,
            ...(area === 'all' || area === 'all-gender' ? { title: boysAndGirls(inArea) } : {}),
          }
        })}
        onChange={onAreaChange}
      />
    </>
  )
}
