import { describe, expect, it } from 'vitest'

import { buildAgSessionCmIdMap, getDebugDropdownSessions } from './debugParserUtils'

// PERSON-RETIRE (OD-08 "the mix"): the parse-analysis session dropdown offers sessions to pick, so one CampMinder no
// longer returns is not offered. The AG map is a lookup and keeps it.
describe('getDebugDropdownSessions retired sessions', () => {
  const sessions = [
    { id: 'a', cm_id: 1, name: 'Session 2', session_type: 'main', retired_at: '' },
    {
      id: 'b',
      cm_id: 2,
      name: 'Session 3b',
      session_type: 'embedded',
      retired_at: '2026-09-14 10:00:00.000Z',
    },
    {
      id: 'c',
      cm_id: 3,
      name: 'AG Session 2',
      session_type: 'ag',
      parent_id: 1,
      retired_at: '2026-09-14 10:00:00.000Z',
    },
  ]

  it('drops a retired session from the dropdown', () => {
    expect(getDebugDropdownSessions(sessions).map((s) => s.cm_id)).toEqual([1])
  })

  it('keeps a retired AG child in the lookup map', () => {
    expect(buildAgSessionCmIdMap(sessions).get(1)).toEqual([3])
  })
})
