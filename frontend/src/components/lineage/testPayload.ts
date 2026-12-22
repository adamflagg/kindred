/** One fictional explorer payload, 2022 to 2027, for the page's tests: every kind of card and line the book draws. */
import type { ExplorerTab, SessionLineageExplorerResponse } from '../../types/api-generated'
import { first, session, TABS, unlinked } from '../../test/explorerSession'

const tabs: ExplorerTab[] = TABS

const SESSIONS = [
  first(2022, 9100001, { name: 'Session A' }),
  session(2023, 9100001, { name: 'Session A' }),
  session(2024, 9100001, { name: 'Session A' }),
  session(2025, 9100001, { name: 'Session A' }),
  session(2026, 9100001, { name: 'Session A' }),
  session(2027, 9100001, {
    name: 'Session A',
    riders: [
      { name: 'All-Gender Cabin-Session 2 (7th & 8th grades)', session_type: 'ag' },
      { name: 'Adult Reg: Weekend 1', session_type: 'family_adult' },
    ],
  }),
  // Session B: linked by hand in 2027, under a new id.
  session(2025, 9100002, { name: 'Session B', order: 1, prev: [], state: 'new', link: 'none' }),
  session(2026, 9100002, { name: 'Session B', order: 1 }),
  session(2027, 9100012, {
    name: 'Session B',
    order: 1,
    prev: ['2026:9100002'],
    link: 'hand',
    via: null,
  }),
  // Session C: renamed in 2027, and the link is saved.
  session(2026, 9100003, { name: 'Session C', order: 2, prev: [], state: 'new', link: 'none' }),
  session(2027, 9100003, { name: 'Session C Plus', order: 2, link: 'hand', kept: true }),
  // Session D: one session in 2026, two parts in 2027, not next to each other in order.
  session(2026, 9100004, { name: 'Session D', order: 3, prev: [], state: 'new', link: 'none' }),
  session(2027, 9100014, {
    name: 'Session D, first half',
    order: 3,
    group: 'Session D',
    prev: ['2026:9100004'],
    link: 'hand',
    via: null,
  }),
  session(2027, 9100024, {
    name: 'Session D, second half',
    order: 6,
    group: 'Session D',
    prev: ['2026:9100004'],
    link: 'hand',
    via: null,
  }),
  // Session E: ran in 2025, skipped 2026.
  session(2025, 9100005, { name: 'Session E', order: 2, prev: [], state: 'new', link: 'none' }),
  session(2027, 9100005, {
    name: 'Session E',
    order: 4,
    prev: ['2025:9100005'],
    gap: true,
    link: 'hand',
    via: null,
  }),
  // Session F: not linked in 2027; 2026's is its likely match.
  session(2026, 9100006, { name: 'Session F', order: 5, prev: [], state: 'new', link: 'none' }),
  unlinked(2027, 9100016, { name: 'Session F', order: 5 }),
  // Session G: renamed by CampMinder under the same id, and nobody has looked.
  session(2026, 9100007, { name: 'Session G', order: 7, prev: [], state: 'new', link: 'none' }),
  session(2027, 9100007, { name: 'Session G Too', order: 7, check: 'renamed' }),
  // An empty shell.
  session(2027, 9100008, {
    name: 'Session H',
    order: 8,
    prev: [],
    link: 'none',
    via: null,
    state: 'marker',
    marker: 'placeholder',
  }),
  // Quest North: 2026 and 2027 only. Its 2027 lead-in came from Teen Programs.
  session(2026, 9100031, {
    name: 'Trip South',
    tab: 'teen',
    session_type: 'tli',
    prev: [],
    state: 'new',
    link: 'none',
  }),
  session(2027, 9100032, {
    name: 'Quest North',
    tab: 'quest',
    session_type: 'quest',
    prev: ['2026:9100031'],
    link: 'hand',
    via: null,
  }),
]

export const PAYLOAD: SessionLineageExplorerResponse = {
  seasons: [2022, 2023, 2024, 2025, 2026, 2027],
  first_season: 2022,
  newest_season: 2027,
  tabs,
  sessions: SESSIONS,
  untracked: {
    '2022': {},
    '2023': {},
    '2024': {},
    '2025': {},
    '2026': {},
    '2027': { ag: 2, family_adult: 1, hebrew: 4, other: 1, school: 2 },
  },
}
