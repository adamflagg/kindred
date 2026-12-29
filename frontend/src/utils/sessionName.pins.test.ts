/**
 * EVERY FORM'S OUTPUT, PINNED as literals over one corpus: one or more names per program.
 *
 * kindred#2763 moved fifteen shorteners behind `sessionName` without changing a rendered character, and this file
 * was the proof. The owner has changed the words twice since, on purpose:
 *
 * - 2026-10-09 (#2790): the tiny and short vocabularies (S2, AG 2, WW, NW Canada, "Hebrew 1 · Wed 4pm").
 * - 2026-12-23 (#2790): only full, short and tiny remain. `identity`, `title`, `matrix` and `chart` are gone, and what
 *   their pages print now is the short form. Every call gives the session's type, so no pin here is untyped.
 *   The water Quest keeps CampMinder's zero: "Quest H20", tiny "H20".
 *
 * The expected strings are LITERALS on purpose: a rule that moves wrong cannot move the expectation with it.
 * `was` says which pages read each form, and what the form they used before did differently.
 */
import { describe, expect, it } from 'vitest'

import {
  getFormattedSessionName,
  getSessionDisplayName,
  getSessionShortName,
} from './sessionDisplay'
import { weekendLabel, weekendSlug } from '../components/weekend/weekendNames'
import { sessionName } from './sessionName'
import type { SessionNameForm } from './sessionName'
import type { Session } from '../types/app-types'

type Pin = readonly [name: string, sessionType: string, expected: string]

interface FormPins {
  form: SessionNameForm
  was: string[]
  pins: Pin[]
}

const PINS: FormPins[] = [
  {
    form: 'short',
    was: [
      "short: the camper header, Analytics' lists and Forecast, most of Camperships",
      'identity: the weekend list, board and switcher, Manage > Registration (kept "(3 nights)" and "JFAM Winter")',
      'title: past sessions and siblings (an AG cabin as its parent session: the record decides that now)',
      'matrix: the all-gender rows on Availability and Manage > Registration ("AG Session 2 (7th & 8th)")',
      'chart: Registration > Overview and the session charts (cut at 25 characters)',
    ],
    pins: [
      ['Session 2', 'main', 'Session 2'],
      ['Session 3', 'main', 'Session 3'],
      ['Session 2 (Grades 4-6)', 'main', 'Session 2 (Grades 4-6)'],
      ['Taste of Camp 1', 'main', 'Taste of Camp 1'],
      ['Session 2a', 'embedded', 'Session 2a'],
      ['Session 3b', 'embedded', 'Session 3b'],
      ['Taste of Camp 2', 'embedded', 'Taste of Camp 2'],
      ['All-Gender Cabin-Session 2 (7th & 8th grades)', 'ag', 'AG 2 (7-8)'],
      ['All-Gender Cabin-Session 4 (4th - 6th grades)', 'ag', 'AG 4 (4-6)'],
      ['Session 4 (All-Gender Cabin)-6th & 7th grades', 'ag', 'AG 4 (6-7)'],
      ['Session B (All-Gender Cabins)', 'ag', 'AG B'],
      ['All-Gender Cabin-Session 3 (Grades 6-8)', 'ag', 'AG 3'],
      ['AG Session 4', 'ag', 'AG 4'],
      ['Teen Adventure Quests', 'quest', 'Teen Adventure Quests'],
      ['Quest H20', 'quest', 'Quest H20'],
      ['Surf `n` Turf Quest', 'quest', 'Surf n Turf Quest'],
      [
        'Quest Session 2: Backpacking the High Sierra',
        'quest',
        'Quest Session 2: Backpacking the High Sierra',
      ],
      ['SCIT: Rising 12th', 'scit', 'SCIT: Rising 12th'],
      ['TLI: Fall Interns', 'tli', 'TLI: Fall Interns'],
      ['Family Camp 1: Memorial Day Weekend', 'family', 'Family Camp 1'],
      ['Family Camp 5: JFAM Weekend (w/ kids 10 and under)', 'family', 'Family Camp 5'],
      ['Family Camp 8: JFAM Weekend w/ SFJCC (w/ kids 10 and under)', 'family', 'Family Camp 8'],
      ['Family Camp 10: Labor Day Weekend', 'family', 'Family Camp 10'],
      ['Spring Family Camp', 'family', 'Family Camp 1'],
      ['Fall Family Camp II', 'family', 'Family Camp 5'],
      ['JFAM Winter Family Camp', 'family', 'Winter Family Camp'],
      ['Ready, Set, Camp', 'family', 'Ready, Set, Camp'],
      ['Spring Family Retreat', 'family', 'Spring Family Retreat'],
      ["Women's Weekend (3 nights)", 'adult', "Women's Weekend"],
      ["Men's Weekend", 'adult', "Men's Weekend"],
      [
        'Divorce & Discovery: A Jewish Healing Retreat (full price)',
        'adult',
        'Divorce & Discovery',
      ],
      ['Spring Service Weekend ($54 fee)', 'adult', 'Spring Service Weekend'],
      ['', '', ''],
    ],
  },
  {
    form: 'tiny',
    was: ["tiny: last year's cabin, the household's history, Requests, Family Camp in Camperships"],
    pins: [
      ['Session 2', 'main', 'S2'],
      ['Session 3', 'main', 'S3'],
      ['Session 2 (Grades 4-6)', 'main', 'S2'],
      ['Taste of Camp 1', 'main', 'Taste 1'],
      ['Session 2a', 'embedded', 'S2a'],
      ['Session 3b', 'embedded', 'S3b'],
      ['Taste of Camp 2', 'embedded', 'Taste 2'],
      ['All-Gender Cabin-Session 2 (7th & 8th grades)', 'ag', 'AG 2'],
      ['All-Gender Cabin-Session 4 (4th - 6th grades)', 'ag', 'AG 4'],
      ['Session 4 (All-Gender Cabin)-6th & 7th grades', 'ag', 'AG 4'],
      ['Session B (All-Gender Cabins)', 'ag', 'AG B'],
      ['All-Gender Cabin-Session 3 (Grades 6-8)', 'ag', 'AG 3'],
      ['AG Session 4', 'ag', 'AG 4'],
      ['Teen Adventure Quests', 'quest', 'Teen Adventure Quests'],
      ['Quest H20', 'quest', 'H20'],
      ['Surf `n` Turf Quest', 'quest', 'Surf n Turf'],
      ['Quest Session 2: Backpacking the High Sierra', 'quest', 'Quest Session 2'],
      ['SCIT: Rising 12th', 'scit', 'SCIT: Rising 12th'],
      ['TLI: Fall Interns', 'tli', 'TLI: Fall Interns'],
      ['Family Camp 1: Memorial Day Weekend', 'family', 'FC1'],
      ['Family Camp 5: JFAM Weekend (w/ kids 10 and under)', 'family', 'FC5'],
      ['Family Camp 8: JFAM Weekend w/ SFJCC (w/ kids 10 and under)', 'family', 'FC8'],
      ['Family Camp 10: Labor Day Weekend', 'family', 'FC10'],
      ['Spring Family Camp', 'family', 'FC1'],
      ['Fall Family Camp II', 'family', 'FC5'],
      ['JFAM Winter Family Camp', 'family', 'WFC'],
      ['Ready, Set, Camp', 'family', 'RSC'],
      ['Spring Family Retreat', 'family', 'Spring FR'],
      ["Women's Weekend (3 nights)", 'adult', 'WW'],
      ["Men's Weekend", 'adult', 'MW'],
      [
        'Divorce & Discovery: A Jewish Healing Retreat (full price)',
        'adult',
        'Divorce & Discovery',
      ],
      ['Spring Service Weekend ($54 fee)', 'adult', 'Spring Service Weekend ($54 fee)'],
      ['', '', ''],
    ],
  },
]

describe('pins: one output per form', () => {
  for (const { form, pins } of PINS) {
    it.each(pins)(`${form}: %s (%s) → %s`, (name, sessionType, expected) => {
      expect(sessionName(name, sessionType, form, 2027)).toBe(expected)
    })
  }
})

/**
 * The record adapters. These take a session RECORD, not a name, because what
 * they add is record-level: a missing name's fallback ('AG', 'Quest', null)
 * and, for the 'full' pair, the AG -> parent-session lookup. They stay as
 * adapters after the move; these pins are what proves their name half moved
 * intact.
 */
describe('#2763 record-adapter pins', () => {
  const s = (partial: Record<string, unknown>) => partial as Session

  describe('getSessionShortName — CamperDetail.tsx (x2), CamperDetailsPanel.tsx (header chip, enrollment chips)', () => {
    const pins: Array<readonly [name: string, sessionType: string, expected: string]> = [
      ['Session 2', 'main', 'Session 2'],
      ['Session 3', 'main', 'Session 3'],
      ['Session 2 (Grades 4-6)', 'main', 'Session 2 (Grades 4-6)'],
      ['Taste of Camp 1', 'main', 'Taste of Camp 1'],
      ['Session 2a', 'embedded', 'Session 2a'],
      ['Session 3b', 'embedded', 'Session 3b'],
      ['Taste of Camp 2', 'embedded', 'Taste of Camp 2'],
      ['All-Gender Cabin-Session 2 (7th & 8th grades)', 'ag', 'AG 2 (7-8)'],
      ['All-Gender Cabin-Session 4 (4th - 6th grades)', 'ag', 'AG 4 (4-6)'],
      ['Session 4 (All-Gender Cabin)-6th & 7th grades', 'ag', 'AG 4 (6-7)'],
      ['Session B (All-Gender Cabins)', 'ag', 'AG B'],
      ['All-Gender Cabin-Session 3 (Grades 6-8)', 'ag', 'AG 3'],
      ['AG Session 4', 'ag', 'AG 4'],
      ['Teen Adventure Quests', 'quest', 'Teen Adventure Quests'],
      [
        'Quest Session 2: Backpacking the High Sierra',
        'quest',
        'Quest Session 2: Backpacking the High Sierra',
      ],
      ['SCIT: Rising 12th', 'scit', 'SCIT: Rising 12th'],
      ['TLI: Fall Interns', 'tli', 'TLI: Fall Interns'],
      // #2790 owner ruling 2026-10-09: Family Camp short carries NO subtitle.
      ['Family Camp 1: Memorial Day Weekend', 'family', 'Family Camp 1'],
      ['Family Camp 5: JFAM Weekend (w/ kids 10 and under)', 'family', 'Family Camp 5'],
      ['Family Camp 8: JFAM Weekend w/ SFJCC (w/ kids 10 and under)', 'family', 'Family Camp 8'],
      ['Family Camp 10: Labor Day Weekend', 'family', 'Family Camp 10'],
      ['Spring Family Camp', 'family', 'Family Camp 1'],
      ['Fall Family Camp II', 'family', 'Family Camp 5'],
      ['JFAM Winter Family Camp', 'family', 'Winter Family Camp'],
      ['Ready, Set, Camp', 'family', 'Ready, Set, Camp'],
      ['Spring Family Retreat', 'family', 'Spring Family Retreat'],
      ["Women's Weekend (3 nights)", 'adult', "Women's Weekend"],
      ["Men's Weekend", 'adult', "Men's Weekend"],
      [
        'Divorce & Discovery: A Jewish Healing Retreat (full price)',
        'adult',
        'Divorce & Discovery',
      ],
      ['Spring Service Weekend ($54 fee)', 'adult', 'Spring Service Weekend'],
      ['', '', ''],
    ]
    it.each(pins)('%s (%s) → %s', (name, sessionType, expected) => {
      expect(getSessionShortName({ year: 2027, session_type: sessionType, name })).toBe(expected)
    })

    it('keeps each missing-name fallback', () => {
      expect(getSessionShortName(undefined)).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'ag' })).toBe('AG')
      expect(getSessionShortName({ year: 2027, session_type: 'ag', name: '' })).toBe('AG')
      expect(getSessionShortName({ year: 2027, session_type: 'quest' })).toBe('Quest')
      expect(getSessionShortName({ year: 2027, session_type: 'quest', name: '' })).toBe('')
      expect(getSessionShortName({ year: 2027, session_type: 'adult' })).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'adult', name: '' })).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'main' })).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'main', name: '' })).toBe('')
    })

    it('does NOT infer AG from the name of an untyped record', () => {
      // A record reaching the chip without a session_type gets its raw name.
      expect(
        getSessionShortName({ year: 2027, name: 'All-Gender Cabin-Session 2 (7th & 8th grades)' })
      ).toBe('All-Gender Cabin-Session 2 (7th & 8th grades)')
    })
  })

  const all: Session[] = [
    s({ name: 'Session 2', session_type: 'main', cm_id: 200 }),
    s({ name: 'Teen Adventure Quests', session_type: 'quest', cm_id: 500 }),
    s({ name: 'Family Camp 1: Memorial Day Weekend', session_type: 'family', cm_id: 900 }),
    s({
      name: 'All-Gender Cabin-Session 2 (7th & 8th grades)',
      session_type: 'ag',
      parent_id: 200,
      cm_id: 201,
    }),
    s({
      name: 'All-Gender Cabin-Session 9 (7th & 8th grades)',
      session_type: 'ag',
      parent_id: 999,
      cm_id: 901,
    }),
    s({ name: '', session_type: 'main', cm_id: 300 }),
    s({ name: 'All-Gender Cabin-Session 3', session_type: 'ag', parent_id: 300, cm_id: 301 }),
    s({ name: '', session_type: 'quest', cm_id: 501 }),
  ]
  const byId = (cmId: number) => all.find((x) => x.cm_id === cmId)

  it('getFormattedSessionName — SessionList.tsx, SessionHeader.tsx (x2)', () => {
    expect(getFormattedSessionName(byId(200), all)).toBe('Session 2')
    expect(getFormattedSessionName(byId(500), all)).toBe('Teen Adventure Quests')
    expect(getFormattedSessionName(byId(900), all)).toBe('Family Camp 1: Memorial Day Weekend')
    expect(getFormattedSessionName(byId(201), all)).toBe('Session 2')
    expect(getFormattedSessionName(byId(201))).toBe('All-Gender Cabin-Session 2 (7th & 8th grades)')
    expect(getFormattedSessionName(byId(901), all)).toBe(
      'All-Gender Cabin-Session 9 (7th & 8th grades)'
    )
    expect(getFormattedSessionName(byId(301), all)).toBe('All-Gender Cabin-Session 3')
    expect(getFormattedSessionName(byId(501), all)).toBe('Unknown Session')
    expect(getFormattedSessionName(undefined, all)).toBe('Unknown Session')
  })

  it('getSessionDisplayName — AllCampersView.tsx (x5)', () => {
    expect(getSessionDisplayName(byId(200), all)).toBe('Session 2')
    expect(getSessionDisplayName(byId(500), all)).toBe('Teen Adventure Quests')
    expect(getSessionDisplayName(byId(900), all)).toBe('Family Camp 1: Memorial Day Weekend')
    expect(getSessionDisplayName(byId(201), all)).toBe('Session 2')
    expect(getSessionDisplayName(byId(201))).toBe('All-Gender Cabin-Session 2 (7th & 8th grades)')
    expect(getSessionDisplayName(byId(901), all)).toBe(
      'All-Gender Cabin-Session 9 (7th & 8th grades)'
    )
    expect(getSessionDisplayName(byId(301), all)).toBe('Unknown Session')
    expect(getSessionDisplayName(byId(501), all)).toBe('Quest')
    expect(getSessionDisplayName(undefined, all)).toBe('Unknown Session')
  })
})

/**
 * The slug -> label coupling (#2763 cluster note). A numbered weekend's tiny
 * label IS its URL slug uppercased, so a change to the slug rule moves a
 * rendered label. These pin both halves as literals, so such a change fails
 * here rather than silently renaming "FC1" on the household journey card.
 */
describe('#2763 slug -> label coupling', () => {
  it.each([
    ['Family Camp 1: Memorial Day Weekend', 'fc1', 'FC1'],
    ['Family Camp 5: JFAM Weekend (w/ kids 10 and under)', 'fc5', 'FC5'],
    ['Family Camp 10: Labor Day Weekend', 'fc10', 'FC10'],
    ['JFAM 10', 'j10', 'J10'],
  ])('%s: slug %s, label %s', (name, slug, label) => {
    expect(weekendSlug(name)).toBe(slug)
    expect(weekendLabel(name)).toBe(label)
    expect(weekendLabel(name)).toBe(weekendSlug(name).toUpperCase())
  })
})
