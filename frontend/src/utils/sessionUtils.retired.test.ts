import { describe, expect, it } from 'vitest'

import { filterSelectableSessions } from './sessionUtils'

// PERSON-RETIRE (OD-08 "the mix"): the bunking board's session switcher offers sessions to choose, so a session
// CampMinder no longer returns is not offered. URL resolution reads the unfiltered list, so a link still opens it.
describe('filterSelectableSessions retired sessions', () => {
  it('drops a retired session and keeps live main and embedded sessions', () => {
    const sessions = [
      { cm_id: 1, session_type: 'main', retired_at: '' },
      { cm_id: 2, session_type: 'embedded', retired_at: '2026-09-14 10:00:00.000Z' },
      { cm_id: 3, session_type: 'embedded' },
      { cm_id: 4, session_type: 'ag', retired_at: '' },
    ]
    expect(filterSelectableSessions(sessions).map((s) => s.cm_id)).toEqual([1, 3])
  })
})
