// Check Bunking in dark mode, in its own window and over the board (release check, 2026-12-26): its cards kept their light
// colours, so the words and the labels on them could not be read.
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { unpairedLight } from '../test/unpairedLight'
import { weakInk } from '../test/weakInk'
import { PostCheckContents } from './PostValidationResultsModal'

/** Its own window by default; the board's address puts the window over the board. */
const at = vi.hoisted(() => ({ pathname: '/session/2/post-check' }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test User' } }),
}))
vi.mock('react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => at,
}))
vi.mock('../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

const stats = {
  total_campers: 50,
  assigned_campers: 48,
  unassigned_campers: 2,
  total_requests: 20,
  satisfied_requests: 18,
  request_satisfaction_rate: 0.9,
  bunks_at_capacity: 4,
  bunks_under_capacity: 0,
  bunks_over_capacity: 1,
  material_parent_requests: 12,
  satisfied_material_parent_requests: 10,
  material_parent_request_satisfaction_rate: 0.83,
  campers_with_unsatisfied_material_parent_requests: 2,
  best_effort_parent_requests: 8,
  satisfied_best_effort_parent_requests: 5,
  best_effort_parent_request_satisfaction_rate: 0.625,
  mp_campers_total: 10,
  mp_campers_with_all_satisfied: 6,
  field_stats: {
    share_bunk_with: { total: 10, satisfied: 9, satisfaction_rate: 0.9 },
    do_not_share_with: { total: 4, satisfied: 2, satisfaction_rate: 0.6 },
    bunking_notes: { total: 6, satisfied: 2, satisfaction_rate: 0.3 },
  },
  placed_by_area: {
    girls: { placed: 40, enrolled: 65 },
    boys: { placed: 85, enrolled: 85 },
    all_gender: { placed: 9, enrolled: 10 },
  },
  mp_campers_entirely_impossible: [
    {
      cm_id: 500,
      name: 'Bianca Quesada',
      grade: 6,
      gender: 'F',
      reason_codes: ['cross_session'],
      session_cm_id: 1000001,
      honored_in_plan: false,
      fully_honored: false,
    },
    {
      cm_id: 501,
      name: 'Quiana Voss',
      grade: 5,
      gender: 'F',
      reason_codes: ['cross_session'],
      session_cm_id: 1000001,
      honored_in_plan: true,
      fully_honored: false,
      bunk_name: 'G-2',
    },
  ],
  negative_request_violations_detail: [
    {
      requester_cm_id: '502',
      requester_name: 'Cedric Lomax',
      requester_grade: 7,
      session_cm_id: '1000001',
      target_name: 'Vikram Igwe',
      bunk_name: 'B-1',
    },
  ],
  priority_unsuccessfuls: [
    {
      requester_cm_id: '503',
      requester_name: 'Tariq Castellanos',
      requester_grade: 8,
      session_cm_id: '1000001',
      target_name: 'Katya Popescu',
      raw_text: 'bunk with Katya',
    },
  ],
  unsatisfied_material_parent_detail: [
    {
      requester_cm_id: '504',
      requester_name: 'Thandiwe Dziedzic',
      request_type: 'bunk_with',
      target_name: 'Bianca Quesada',
      requester_bunk_name: 'G-3',
    },
  ],
}

const issue = (
  type: string,
  severity: string,
  message: string,
  details?: Record<string, unknown>
) => ({ type, severity, message, ...(details ? { details } : {}) })

const issues = [
  issue('capacity_violation', 'error', 'Bunk B-1 is over capacity (14/12)', { bunk_name: 'B-1' }),
  issue('age_spread_warning', 'warning', 'Bunk G-2 has a wide age spread', { bunk_name: 'G-2' }),
  issue(
    'grade_spread_warning',
    'warning',
    'Bunk B-1 has too many different grades (4 grades, max allowed: 3)',
    {
      bunk_name: 'B-1',
    }
  ),
  issue('unassigned_camper', 'error', 'Katya Popescu (100) is not assigned to any bunk'),
  issue('unassigned_camper', 'error', 'Tariq Castellanos (101) is not assigned to any bunk'),
  issue(
    'level_regression',
    'warning',
    'Vikram Igwe was in Level 3 last year but is now in Level 2 (regression of 1 level)'
  ),
  issue('campers_note', 'info', '3 campers have bunking requests but none were satisfied'),
  issue('no_requests_satisfied', 'info', '2 campers have bunking requests but none were satisfied'),
]

const impossible = {
  total_impossible: 1,
  affected_campers: 1,
  by_reason: {
    cross_session: [{ request_id: 'r9' }],
    malformed: [],
    pair_no_shared_bunk: [{ request_id: 'r7' }, { request_id: 'r8' }],
  },
  flat: [],
}

function show(rate: number, report: unknown = impossible, scenarioId?: string) {
  const { container } = render(
    <PostCheckContents
      sessionCmId={1000001}
      sessionName="Session 2"
      year={2026}
      results={
        {
          statistics: { ...stats, material_parent_request_satisfaction_rate: rate },
          validated_at: '2025-06-01T12:00:00Z',
          issues,
        } as never
      }
      {...(report !== null && { impossibilityReport: report as never })}
      preCheckError={report === null}
      hideCloseButton
      {...(scenarioId !== undefined && { scenarioId })}
    />
  )
  fireEvent.click(screen.getByText('Details by request source'))
  return container
}

describe('Check Bunking in dark mode', () => {
  it.each([0.9, 0.7, 0.3])('gives every card, word and label a dark colour (rate %s)', (rate) => {
    const container = show(rate)
    for (const heading of [
      'Families to contact',
      'Impossible by reason',
      'Placed by gender',
      'Cabins to review',
      'Other issues',
    ])
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument()
    expect(unpairedLight(container)).toEqual([])
  })

  it('gives the line about a missing Pre-Check a dark colour', () => {
    const container = show(0.9, null)
    expect(screen.getByText(/Pre-check unavailable/)).toBeInTheDocument()
    expect(unpairedLight(container)).toEqual([])
  })
})

// The owner looked at it (Dec 27): "impossible by reason, in light mode text count is also hard to read".
describe('Check Bunking, its words and counts in light mode', () => {
  it.each([0.9, 0.7, 0.3])('sets no word too weak, too faded or too small (rate %s)', (rate) => {
    expect(weakInk(show(rate, impossible, 'plan-a'))).toEqual([])
  })

  it('sets the line about a missing Pre-Check in strong ink', () => {
    expect(weakInk(show(0.9, null))).toEqual([])
  })

  it('lists the impossible requests by reason, most first, each count beside its reason in full ink', () => {
    show(0.9)
    const list = screen.getByRole('list', { name: 'Impossible by reason' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(["Can't share a cabin2", 'Different sessions1'])
    const count = within(list).getByText('2')
    expect(count).toHaveClass('font-semibold')
    expect(count.className).not.toMatch(/muted/)
  })

  it('sets a count bolder than the words round it', () => {
    show(0.9)
    for (const figure of ['40 of 65', '9 of 10', '9/10', '2/4'])
      expect(screen.getByText(figure).tagName).toBe('B')
  })

  it('keeps a name that opens the camper looking like one: the hand over it, a line under it', () => {
    show(0.9)
    expect(screen.getByRole('button', { name: 'Cedric Lomax' })).toHaveClass(
      'cursor-pointer',
      'hover:underline'
    )
  })

  it('stands the names on the white card, under a tinted strip that carries the count', () => {
    show(0.9)
    const strip = screen.getByRole('heading', { name: 'Cabins to review' }).closest('[data-strip]')!
    expect(strip).toHaveTextContent('2 cabins with warnings2')
    for (const row of screen.getAllByTestId('cabin-review-row'))
      expect(strip).not.toContainElement(row)
  })
})

// The owner, Dec 27: "why did we make the headers less cool or w/e with the serif font and color bg?"
describe('Check Bunking, the top of the window', () => {
  const quiet = {
    ...stats,
    assigned_campers: 50,
    unassigned_campers: 0,
    mp_campers_entirely_impossible: [],
    negative_request_violations_detail: [],
    priority_unsuccessfuls: [],
    unsatisfied_material_parent_detail: [],
  }
  const head = (
    rate: number,
    found: unknown[],
    statistics: object = quiet,
    isRefreshing = false
  ) => {
    render(
      <PostCheckContents
        sessionCmId={1000001}
        sessionName="Session 2"
        year={2026}
        scenarioId="plan-a"
        isRefreshing={isRefreshing}
        results={
          {
            statistics: { ...statistics, material_parent_request_satisfaction_rate: rate },
            validated_at: '2025-06-01T12:00:00Z',
            issues: found,
          } as never
        }
        impossibilityReport={{ ...impossible, total_impossible: 0, by_reason: {} }}
        onClose={() => {}}
      />
    )
    return screen.getByTestId('dialog-head')
  }
  const amber = [issues[1]]
  const elsewhere = [issues[3]]

  it.each([
    ['Needs attention', 'red', 0.9, issues, stats],
    ['Looks good', 'forest', 0.9, amber, quiet],
    ['Excellent!', 'forest', 1, [], quiet],
    ['Looking Good', 'forest', 0.75, [], quiet],
    ['Needs Attention', 'amber', 0.6, elsewhere, quiet],
    ['Needs Work', 'red', 0.3, elsewhere, quiet],
  ])('"%s" is a serif title on %s', (title, colour, rate, found, statistics) => {
    const top = head(rate, found, statistics)
    expect(within(top).getByRole('heading', { name: title })).toHaveClass('font-display')
    expect(top.className).toMatch(new RegExp(`(^|\\s)from-${colour}-`))
    expect(within(top).getByTestId('dialog-head-icon')).toHaveClass(`bg-${colour}-500`)
  })

  // The owner, Dec 27: "make looks good green".
  it('gives "Looks good" the check mark of "Looking Good", and still says what there is to review', () => {
    const top = head(0.9, amber)
    expect(top).toHaveTextContent('1 cabin to review')
    expect(within(top).getByTestId('dialog-head-icon').querySelector('svg')).toHaveClass(
      'lucide-circle-check'
    )
  })

  // The owner, Dec 27: "green only when every camper has a cabin and at least 70% of requests are met."
  const without = (campers: number) => ({
    ...quiet,
    assigned_campers: 50 - campers,
    unassigned_campers: campers,
  })
  it.each([
    ['everyone placed, 70% met', 'Looks good', 'forest', 'circle-check', 0, 0.7],
    ['everyone placed, 69% met', 'Needs Attention', 'amber', 'circle-alert', 0, 0.69],
    ['everyone placed, 50% met', 'Needs Attention', 'amber', 'circle-alert', 0, 0.5],
    ['everyone placed, 49% met', 'Needs Work', 'red', 'triangle-alert', 0, 0.49],
    ['one without a cabin, 90% met', 'Needs Attention', 'amber', 'circle-alert', 1, 0.9],
    ['one without a cabin, 75% met', 'Needs Attention', 'amber', 'circle-alert', 1, 0.75],
    ['9 without a cabin, 30% met', 'Needs Work', 'red', 'triangle-alert', 9, 0.3],
  ])(
    'with one cabin to review, %s: "%s" on %s, and still the count',
    (_, title, colour, icon, campers, rate) => {
      const top = head(rate, amber, without(campers))
      expect(within(top).getByRole('heading', { name: title })).toBeInTheDocument()
      expect(top.className).toMatch(new RegExp(`(^|\\s)from-${colour}-`))
      expect(within(top).getByTestId('dialog-head-icon').querySelector('svg')).toHaveClass(
        `lucide-${icon}`
      )
      expect(top).toHaveTextContent('1 cabin to review')
    }
  )

  const nothingCounts = (requestScore: string, campers: number) => ({
    ...without(campers),
    request_score: requestScore,
    total_requests: 0,
    satisfied_requests: 0,
    request_satisfaction_rate: 0,
    material_parent_requests: 0,
    satisfied_material_parent_requests: 0,
  })
  const asked = 'No requests in this session yet. Was the request file uploaded?'
  const ring = () => screen.getByText('satisfied').closest<HTMLElement>('.relative')!

  // The owner, Dec 27 (question 264): requests that wait for review, or only say who to be social with, don't count.
  // Such a plan goes only by whether everyone has a cabin.
  it.each([
    ['everyone has a cabin', 'Excellent!', 'Bunking looks great', 'forest', 0, []],
    ['a cabin is left to review', 'Looks good', '1 cabin to review', 'forest', 0, amber],
    ['one has no cabin', 'Needs Attention', '1 camper without a cabin', 'amber', 1, []],
    ['nobody has a cabin', 'Needs Attention', '50 campers without a cabin', 'amber', 50, []],
  ])(
    'of a plan whose requests do not count, %s: "%s"',
    (_, title, line, colour, campers, found) => {
      const top = head(0, found, nothingCounts('none_count', campers))
      expect(within(top).getByRole('heading', { name: title })).toBeInTheDocument()
      expect(top).toHaveTextContent(line)
      expect(top).not.toHaveTextContent(asked)
      expect(top.className).toMatch(new RegExp(`(^|\\s)from-${colour}-`))
    }
  )

  // Declined requests, or those of campers who left, can outlast a session's last camper.
  it('is not green for a session with no campers whose requests do not count', () => {
    const empty = { total_campers: 0, assigned_campers: 0 }
    const top = head(0, [], { ...nothingCounts('none_count', 0), ...empty })
    expect(within(top).getByRole('heading', { name: 'Needs Work' })).toBeInTheDocument()
    expect(top.className).toMatch(/(^|\s)from-red-/)
  })

  // The owner, Dec 27 (question 274): this happens only when the request file was not uploaded.
  describe('of a session with no requests at all', () => {
    it.each([
      ['everyone has a cabin', `${asked}(Draft)`, 0, []],
      ['a cabin is left to review', `${asked}1 cabin to review`, 0, amber],
      ['nobody has a cabin', `${asked}50 campers without a cabin`, 50, []],
    ])('is amber and asks about the upload: %s', (_, words, campers, found) => {
      const top = head(0, found, nothingCounts('no_requests', campers))
      expect(within(top).getByRole('heading', { name: 'Needs Attention' })).toBeInTheDocument()
      expect(top.className).toMatch(/(^|\s)from-amber-/)
      expect(top.textContent).toContain(words)
      expect(top).not.toHaveTextContent('Nothing to review')
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
    })

    it('is red when a cabin is, and still asks', () => {
      const top = head(0, issues, nothingCounts('no_requests', 0))
      expect(top.className).toMatch(/(^|\s)from-red-/)
      expect(top).toHaveTextContent(asked)
    })

    it('asks in a session with no campers too', () => {
      const empty = { total_campers: 0, assigned_campers: 0 }
      const top = head(0, [], { ...nothingCounts('no_requests', 0), ...empty })
      expect(top.className).toMatch(/(^|\s)from-amber-/)
      expect(top).toHaveTextContent(asked)
    })

    it('is not a non-issue in the line at the bottom', () => {
      head(0, [], { ...nothingCounts('no_requests', 0), campers_with_no_requests: 50 })
      expect(screen.queryByText(/hidden as non-issues/i)).toBeNull()
    })
  })

  it.each(['none_count', 'no_requests'])(
    'has a grey dash in the ring and no percentage (%s)',
    (score) => {
      head(0, [], nothingCounts(score, 0))
      expect(ring()).toHaveTextContent('—')
      expect(ring()).not.toHaveTextContent('%')
      expect(within(ring()).getByText('—')).toHaveClass('text-muted-foreground')
      expect(ring().querySelectorAll('circle')).toHaveLength(1)
    }
  )

  // The owner, Dec 28 (question 282): "100%" ran into the ring. One size for every number, so 100% is not the smallest.
  it.each([
    [0, '0%'],
    [0.48, '48%'],
    [0.99, '99%'],
    [1, '100%'],
  ])(
    'writes a rate of %s in the ring at the one smaller size, up into the middle',
    (rate, words) => {
      head(rate, [], without(0))
      const number = within(ring()).getByText(words)
      expect(number).toHaveClass('text-2xl')
      expect(number.parentElement).toHaveClass('-translate-y-px')
    }
  )

  it('writes the dash at that size too, further up: it has no ink above its line', () => {
    head(0, [], nothingCounts('none_count', 0))
    const dash = within(ring()).getByText('—')
    expect(dash).toHaveClass('text-2xl')
    expect(dash.parentElement).toHaveClass('-translate-y-1.5')
  })

  // The server leaves a request out of the totals while its camper has no cabin.
  it('keeps the true 0% of an empty plan whose campers have requests that count', () => {
    const top = head(0, [], nothingCounts('scored', 50))
    expect(within(top).getByRole('heading', { name: 'Needs Work' })).toBeInTheDocument()
    expect(ring()).toHaveTextContent('0%')
    expect(within(ring()).getByText('0%')).toHaveClass('text-red-800')
  })

  // Question 251: the line says how many have no cabin.
  it.each([
    [0.9, 1, amber, '1 camper without a cabin · 1 cabin to review'],
    [0.9, 3, [], '3 campers without a cabin'],
    [0.3, 9, [], '9 campers without a cabin'],
  ])('says how many campers have no cabin (%s met, %s without)', (rate, campers, found, line) => {
    const top = head(rate, found, without(campers))
    expect(top).toHaveTextContent(line)
    expect(top).not.toHaveTextContent('Nothing to review')
  })

  it('says so on a red top too, before the families and the cabins', () => {
    expect(head(0.9, issues, stats)).toHaveTextContent(
      /2 campers without a cabin · \d+ families to contact · 2 cabins to review/
    )
  })

  // Question 251: never "Looks Great!" under a red top.
  const redOnlyByFamily = {
    ...quiet,
    negative_request_violations_detail: stats.negative_request_violations_detail,
  }
  it.each([
    ['red by a family to contact', 0.9, [], redOnlyByFamily, 'Close'],
    ['red by few requests met', 0.3, [], quiet, 'Close'],
    ['amber by one without a cabin', 0.9, [], without(1), 'Close'],
    ['green', 0.9, amber, quiet, 'Looks Great!'],
    ['green at 70%', 0.7, [], quiet, 'Looks Great!'],
  ])('is followed by the button at the bottom: %s', (_, rate, found, statistics, words) => {
    head(rate, found, statistics)
    const other = words === 'Close' ? 'Looks Great!' : 'Close'
    expect(screen.getByRole('button', { name: words })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: other })).toBeNull()
  })

  it('keeps every word in it, and the button that opens its own window', () => {
    at.pathname = '/summer/session/2/bunks'
    const top = head(0.9, issues, stats, true)
    at.pathname = '/session/2/post-check'
    expect(top).toHaveTextContent('(Draft)')
    expect(top).toHaveTextContent('Updating…')
    expect(within(top).getByRole('button', { name: 'Open in popout' })).toBeInTheDocument()
    expect(top.querySelector('.text-muted-foreground:not(button)')).toBeNull()
  })
})
