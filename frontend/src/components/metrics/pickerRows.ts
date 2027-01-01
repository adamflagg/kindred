/**
 * The rows of Analytics' two pickers (#3513, owner's look 1), and the pick each set of ticks stands for. Every row
 * ticks: a heading ticks all its rows, and a group ticked row by row is the group, so it compares as the group does.
 */
import type { PickerOption } from '../../kit/pickerWords'
import { DURATION_LABELS, TEEN_TYPE_LABELS, VIEW_MODE_LABELS } from '../../pages/metrics/scopeLine'
import {
  AT_CAMP_PICK,
  PICK_GROUPS,
  sortedPick,
  type AnalyticsPick,
  type PickGroup,
} from '../../utils/analyticsPick'
import { liveOnly } from '../../utils/retired'
import { pickedSessionName } from '../../utils/sessionName'
import { DURATION_CATEGORIES, type DurationCategory } from '../../utils/sessionUtils'

interface PickerSession {
  cm_id: number
  name: string
  session_type: string
  year?: number
  retired_at?: string | null
}

export interface PickerSessions {
  camp: readonly PickerSession[]
  quests: readonly PickerSession[]
  teens: readonly PickerSession[]
}

export interface PickRows {
  options: Array<PickerOption<string>>
  /** The rows ticked, without the headings: those tick by what is under them. */
  values: string[]
  /** What a set of ticks picks. */
  pickOf: (ticked: readonly string[]) => AnalyticsPick
}

const ALL = 'all'
const TEENS: readonly PickGroup[] = ['scit', 'tli']

interface Section {
  value: string
  label: string
  groups: readonly PickGroup[]
  /** Each row under the heading, and what it picks. */
  rows: ReadonlyArray<{ value: string; label: string; group?: PickGroup; session?: number }>
}

/** `stays`: rows that stay listed though nothing offers or picks them any more, so an open list loses none at a read. */
export function whoRows(
  pick: AnalyticsPick,
  sessions: PickerSessions,
  stays: readonly string[] = []
): PickRows {
  // The picker is where staff CHOOSE, so a session CampMinder no longer returns is not offered (PERSON-RETIRE,
  // OD-08 "the mix"). One you are on stays listed, or the picker would hold a value matching no option (the same rule
  // as the board's session switcher).
  const offered = (rows: readonly PickerSession[]) =>
    rows.filter(
      (s) =>
        liveOnly([s]).length > 0 ||
        pick.sessions.includes(s.cm_id) ||
        stays.includes(String(s.cm_id))
    )
  const single = (s: PickerSession) => ({
    value: String(s.cm_id),
    label: pickedSessionName(s),
    session: s.cm_id,
  })
  // A teen program is one row, however many sessions it ran. One picked stays listed in a season that did not run it,
  // to be taken away again, and so does the Teens group while it is the pick
  const allTeens = TEENS.every((g) => pick.groups.includes(g))
  const programs = TEENS.filter(
    (g): g is 'scit' | 'tli' =>
      offered(sessions.teens).some((s) => s.session_type === g) ||
      (pick.groups.includes(g) && !allTeens) ||
      stays.includes(g)
  )
  const teensPicked = pick.groups.length === 2 && allTeens
  const sections: Section[] = [
    {
      value: 'camp',
      label: VIEW_MODE_LABELS.sessions,
      groups: ['camp'],
      rows: offered(sessions.camp).map(single),
    },
    {
      value: 'quests',
      label: VIEW_MODE_LABELS.quests,
      groups: ['quests'],
      rows: offered(sessions.quests).map(single),
    },
    ...(programs.length > 0 || teensPicked
      ? [
          {
            value: 'teens',
            label: VIEW_MODE_LABELS.teens,
            groups: TEENS,
            rows: programs.map((g) => ({ value: g, label: TEEN_TYPE_LABELS[g], group: g })),
          },
        ]
      : []),
  ]
  // A heading with nothing under it yet is a row of its own
  const leavesOf = (s: Section) => (s.rows.length > 0 ? s.rows.map((r) => r.value) : [s.value])
  const leaves = sections.flatMap(leavesOf)

  const options: PickRows['options'] = [
    { value: ALL, label: VIEW_MODE_LABELS.all, covers: leaves },
    ...sections.flatMap((s) => [
      {
        value: s.value,
        label: s.label,
        level: 'heading' as const,
        count: s.rows.length,
        ...(s.rows.length > 0 ? { covers: leavesOf(s) } : {}),
      },
      ...s.rows.map((r) => ({ value: r.value, label: r.label, level: 'indent' as const })),
    ]),
  ]
  const values = sections.flatMap((s) => {
    if (s.groups.every((g) => pick.groups.includes(g))) return leavesOf(s)
    return s.rows
      .filter((r) =>
        r.group ? pick.groups.includes(r.group) : pick.sessions.includes(r.session ?? 0)
      )
      .map((r) => r.value)
  })

  const settled = (groups: readonly PickGroup[], picked: readonly number[]): AnalyticsPick =>
    sortedPick({ groups, sessions: picked, lengths: [] })
  const pickOf = (ticked: readonly string[]) => {
    if (leaves.every((v) => ticked.includes(v))) return settled(PICK_GROUPS, [])
    const parts = sections.map((s) => {
      if (leavesOf(s).every((v) => ticked.includes(v))) return { groups: s.groups, sessions: [] }
      const rows = s.rows.filter((r) => ticked.includes(r.value))
      return {
        groups: rows.flatMap((r) => r.group ?? []),
        sessions: rows.flatMap((r) => r.session ?? []),
      }
    })
    return settled(
      parts.flatMap((p) => p.groups),
      parts.flatMap((p) => p.sessions)
    )
  }
  return { options, values, pickOf }
}

export function lengthRows(
  pick: AnalyticsPick,
  /** The lengths a live camp session runs. */
  offered: readonly DurationCategory[],
  allNote?: string,
  stays: readonly string[] = []
): PickRows {
  // The picked lengths stay listed too, so a saved link to a length no session runs still shows it
  const lengths = DURATION_CATEGORIES.filter(
    (d) => offered.includes(d) || pick.lengths.includes(d) || stays.includes(d)
  )
  const picking = (picked: readonly DurationCategory[]): AnalyticsPick => ({
    ...AT_CAMP_PICK,
    lengths: picked,
  })
  return {
    options: [
      {
        value: ALL,
        label: 'All lengths',
        covers: lengths,
        ...(allNote === undefined ? {} : { note: allNote }),
      },
      ...lengths.map((d) => ({
        value: d,
        label: DURATION_LABELS[d],
        level: 'indent' as const,
      })),
    ],
    values: [...(pick.lengths.length > 0 ? pick.lengths : lengths)],
    pickOf: (ticked) => {
      const picked = lengths.filter((d) => ticked.includes(d))
      return picking(picked.length === lengths.length ? [] : picked)
    },
  }
}
