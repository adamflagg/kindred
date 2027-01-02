// frontend/src/components/PreValidationResultsModal.test.tsx
import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import PreValidationResultsModal from './PreValidationResultsModal'
import { KIT_OK_BG, KIT_OK_INK } from '../kit/tokens'
import { makeImpossibilityReport } from '../test/impossibilityReport'
import { makeNotePair, makePair, makeSide, TOBIAS } from '../test/opposedRequests'
import { unpairedLight } from '../test/unpairedLight'
import { weakInk } from '../test/weakInk'

vi.mock('./CamperDetailsPanel', () => ({
  default: ({ camperId, onClose }: { camperId: string; onClose: () => void }) => (
    <button
      type="button"
      data-testid="camper-details-panel"
      data-camper-id={camperId}
      onClick={onClose}
    />
  ),
}))

// BunkRequestProvider runs useQuery against PocketBase; in tests we don't
// boot the real provider — wrap children in a marker div instead so we can
// also assert the panel mounts inside the provider.
vi.mock('../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({
    sessionCmId,
    children,
  }: {
    sessionCmId: number
    children: React.ReactNode
  }) => (
    <div data-testid="bunk-request-provider" data-session-cm-id={sessionCmId}>
      {children}
    </div>
  ),
}))

const noopSessionLookup = () => undefined

const baseStatistics = {
  total_campers: 30,
  total_bunks: 4,
  total_capacity: 48,
  total_requests: 25,
  campers_with_requests: 18,
  campers_without_requests: 12,
}

const baseResults = {
  valid: true,
  errors: [],
  warnings: [],
  statistics: baseStatistics,
  impossibility_report: makeImpossibilityReport({
    total_impossible: 0,
    affected_campers: 0,
    by_reason: {},
    flat: [],
  }),
}

const oneImpossibleItem = {
  request_id: 'r1',
  reason_code: 'grade_compatibility',
  reason_message: 'Emma and Riley Sam span 2 grade levels',
  request_type: 'bunk_with',
  requester: { cm_id: 1, name: 'Emma', grade: 3, gender: 'F' },
  requestee: { cm_id: 2, name: 'Riley Sam', grade: 5, gender: 'F' },
  detail: { gap: 2, max_gap_allowed: 1 },
  bucket: 'material_parent' as const,
}

const resultsWithImpossibility = {
  valid: true,
  errors: [],
  warnings: [],
  statistics: baseStatistics,
  impossibility_report: makeImpossibilityReport({
    total_impossible: 1,
    affected_campers: 2,
    by_reason: {
      grade_compatibility: [oneImpossibleItem],
    },
    flat: [oneImpossibleItem],
  }),
}

describe('PreValidationResultsModal: the note when no request is impossible', () => {
  it("wears the kit's good colours, which have a dark side", () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={baseResults}
        sessionLookup={noopSessionLookup}
      />
    )
    const note = screen.getByText('No impossible requests found for this scenario.')
    expect(note).toHaveClass(...`${KIT_OK_BG} ${KIT_OK_INK}`.split(' '))
    expect(note.className).not.toMatch(/bg-green-50|text-green-800/)
  })
})

describe('PreValidationResultsModal — staff modal updates (D1-D5)', () => {
  it('wishes that cannot come true do not stop "Ready to Run!"', () => {
    const results = {
      valid: true,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: { grade_compatibility: [oneImpossibleItem] },
        flat: [oneImpossibleItem],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => 'Session'}
      />
    )

    expect(screen.getByText('Ready to Run!')).toBeInTheDocument()
    expect(screen.getByText("Nothing to settle, 1 wish can't come true")).toBeInTheDocument()
    expect(screen.queryByText(/heads up/i)).not.toBeInTheDocument()
  })

  it('renders "Wants older — no older peers in this session" subtext for age_pref_no_eligible_grade older case', () => {
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          age_pref_no_eligible_grade: [
            {
              request_id: 'br_age',
              reason_code: 'age_pref_no_eligible_grade',
              reason_message: 'no older peer',
              request_type: 'age_preference',
              requester: { name: 'Olivia Chen', cm_id: 1, grade: 6, gender: 'F' },
              requestee: null,
              detail: {
                direction: 'older',
                requester_grade: 6,
                pool_min_grade: 4,
                pool_max_grade: 6,
              },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => 'Session'}
      />
    )

    expect(screen.getByText(/Wants older/)).toBeInTheDocument()
    expect(screen.getByText(/no older peers in this session/)).toBeInTheDocument()
  })

  it('renders "Wants younger — no younger peers in this session" subtext for age_pref_no_eligible_grade younger case', () => {
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          age_pref_no_eligible_grade: [
            {
              request_id: 'br_age_y',
              reason_code: 'age_pref_no_eligible_grade',
              reason_message: 'no younger peer',
              request_type: 'age_preference',
              requester: { name: 'Olivia Chen', cm_id: 1, grade: 9, gender: 'F' },
              requestee: null,
              detail: {
                direction: 'younger',
                requester_grade: 9,
                pool_min_grade: 9,
                pool_max_grade: 10,
              },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => 'Session'}
      />
    )

    expect(screen.getByText(/Wants younger/)).toBeInTheDocument()
    expect(screen.getByText(/no younger peers in this session/)).toBeInTheDocument()
  })

  it('renders cross_session subtext with sessionLookup-resolved session name', () => {
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          cross_session: [
            {
              request_id: 'br_xs',
              reason_code: 'cross_session',
              reason_message: 'different sessions',
              request_type: 'bunk_with',
              requester: { name: 'Olivia Chen', cm_id: 10, grade: 4, gender: 'F' },
              requestee: { name: 'Samuel Johnson', cm_id: 11, grade: 4, gender: 'F' },
              detail: { requester_session: 1000001, requestee_session: 1000002 },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }
    const sessionLookup = (cm: number) => (cm === 1000002 ? 'Pioneer Period' : 'Starter Camp')

    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={sessionLookup}
      />
    )

    expect(screen.getByText(/Pioneer Period/)).toBeInTheDocument()
    expect(screen.getByText(/Samuel Johnson/)).toBeInTheDocument()
  })

  it('cross-gender pair shows requester gender on top line and requestee grade in subtext', () => {
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          pair_no_shared_bunk: [
            {
              request_id: 'br_cg',
              reason_code: 'pair_no_shared_bunk',
              reason_message: 'cross gender',
              request_type: 'bunk_with',
              requester: { name: 'Samuel Johnson', cm_id: 40, grade: 5, gender: 'M' },
              requestee: { name: 'Emma Johnson', cm_id: 41, grade: 7, gender: 'F' },
              detail: { requester_gender: 'M', requestee_gender: 'F', session: 1000001 },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }

    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => undefined}
      />
    )

    // Top line shows requester's gender — used to be only name + grade.
    // Name is now a click-through button; check the assembled text via parent element.
    expect(screen.getByRole('button', { name: /Samuel Johnson/ })).toBeInTheDocument()
    expect(
      screen.getByText((_, el) => el?.textContent === 'Samuel Johnson (M) · 5th')
    ).toBeInTheDocument()
    // Subtext surfaces requestee gender (in parens, right next to name) and
    // grade (short "Xth" form) — staff scan name → gender → grade left-to-right.
    // Name is now a click-through button; check assembled text via parent.
    expect(screen.getByRole('button', { name: /Emma Johnson/ })).toBeInTheDocument()
    expect(screen.getByText((_, el) => el?.textContent === 'Emma Johnson (F)')).toBeInTheDocument()
  })

  it('renders not_bunk_with subtext with negative wording (not "wants to bunk with")', () => {
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          grade_compatibility: [
            {
              request_id: 'br_nb',
              reason_code: 'grade_compatibility',
              reason_message: 'gap too wide',
              request_type: 'not_bunk_with',
              requester: { name: 'Emma Johnson', cm_id: 30, grade: 5, gender: 'F' },
              requestee: { name: 'Olivia Chen', cm_id: 31, grade: 8, gender: 'F' },
              detail: {},
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => undefined}
      />
    )

    // Verb must reflect the negative request type — never the positive "bunk with".
    expect(screen.queryByText(/\bbunk with\b(?! )/i)).not.toBeInTheDocument()
    // Should mention Olivia and use language that fits a "don't bunk with" request.
    expect(screen.getByText(/Olivia Chen/)).toBeInTheDocument()
    expect(screen.getByText(/don['’]t bunk with/i)).toBeInTheDocument()
  })

  it('renders pair_no_shared_bunk subtext with no compatible cabin context', () => {
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          pair_no_shared_bunk: [
            {
              request_id: 'br_gender',
              reason_code: 'pair_no_shared_bunk',
              reason_message: 'no shared bunk',
              request_type: 'bunk_with',
              requester: { name: 'Samuel Johnson', cm_id: 20, grade: 5, gender: 'M' },
              requestee: { name: 'Olivia Chen', cm_id: 21, grade: 5, gender: 'F' },
              detail: { requester_gender: 'M', requestee_gender: 'F', session: 1000001 },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => 'Session'}
      />
    )

    expect(screen.getByText(/Olivia Chen/)).toBeInTheDocument()
    expect(screen.getByText(/not AG session/)).toBeInTheDocument()
  })

  it('folds the wishes that cannot come true, closed at first', () => {
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          grade_compatibility: [
            {
              request_id: 'br_g',
              reason_code: 'grade_compatibility',
              reason_message: '',
              request_type: 'bunk_with',
              requester: { name: 'A', cm_id: 1, grade: 3, gender: 'F' },
              requestee: { name: 'B', cm_id: 2, grade: 5, gender: 'F' },
              detail: {},
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => 'Session'}
      />
    )

    // Modal renders via createPortal into document.body; query there
    const detailsEls = document.querySelectorAll('details')
    expect(detailsEls).toHaveLength(1)
    expect(detailsEls[0]).toHaveTextContent("Wishes that can't come true")
    expect(detailsEls[0]).not.toHaveAttribute('open')
  })
})

describe('PreValidationResultsModal — staff-only view', () => {
  it('shows empty-state banner when no impossibilities', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen={true}
        onClose={() => {}}
        results={baseResults}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.getByText(/no impossible requests/i)).toBeInTheDocument()
  })

  it('renders grouped section for grade_compatibility with friendly label', () => {
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 2,
        by_reason: {
          grade_compatibility: [
            {
              ...oneImpossibleItem,
              requester: { cm_id: 1, name: 'Liam Garcia', grade: 3, gender: 'F' },
              requestee: { cm_id: 2, name: 'Riley Sam', grade: 5, gender: 'F' },
            },
          ],
        },
        flat: [],
      }),
    }

    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen={true}
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.getByText(/grade range too wide/i)).toBeInTheDocument()
    expect(screen.getByText(/Liam Garcia/)).toBeInTheDocument()
    expect(screen.getByText(/Riley Sam/)).toBeInTheDocument()
  })

  it('renders friendly label + subtext for target_not_in_solver (requestee is null)', () => {
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: {
          target_not_in_solver: [
            {
              request_id: 'br_ghost',
              reason_code: 'target_not_in_solver',
              reason_message: 'requested camper not enrolled',
              request_type: 'bunk_with',
              requester: { name: 'Emma Johnson', cm_id: 30, grade: 5, gender: 'F' },
              requestee: null,
              detail: { requested_person_cm_id: 99999 },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }

    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )

    // Section header uses the friendly label, never the raw snake_case code.
    expect(screen.queryByText('target_not_in_solver')).not.toBeInTheDocument()
    expect(screen.getByText(/friend not enrolled/i)).toBeInTheDocument()
    // Subtext explains the situation even though requestee is null — staff get
    // an actionable line instead of a bare requester name.
    expect(screen.getByText(/isn['’]t enrolled in this session/i)).toBeInTheDocument()
  })

  it('leaves a self_conflict to the pair it belongs to, and names no code (#1446)', () => {
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: 2,
        affected_campers: 1,
        by_reason: {
          self_conflict: [
            {
              request_id: 'r_bw',
              reason_code: 'self_conflict',
              reason_message:
                "Emma Johnson has both a 'bunk_with' and a 'not_bunk_with' request toward Liam Garcia",
              request_type: 'bunk_with',
              requester: { cm_id: 1, name: 'Emma Johnson', grade: 6, gender: 'F' },
              requestee: { cm_id: 2, name: 'Liam Garcia', grade: 6, gender: 'M' },
              detail: {
                conflicting_request_id: 'r_nbw',
                requested_person_cm_id: 2,
                this_type: 'bunk_with',
                conflicting_type: 'not_bunk_with',
              },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }

    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )

    expect(screen.queryByText('self_conflict')).not.toBeInTheDocument()
    expect(screen.queryByText(/contradicting requests/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Liam Garcia/)).not.toBeInTheDocument()
  })

  it('does not render cluster_grade_compatibility reason code (clusters removed)', () => {
    // clusters field is no longer part of ImpossibilityReport; this verifies
    // the modal renders cleanly with no cluster-related output
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen={true}
        onClose={() => {}}
        results={baseResults}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.queryByText(/group spans too many grades/i)).not.toBeInTheDocument()
  })

  it('does not render reason codes (staff-only view)', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen={true}
        onClose={() => {}}
        results={resultsWithImpossibility}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.queryByText('grade_compatibility')).not.toBeInTheDocument()
  })

  it('does not render admin tabs (staff-only view)', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen={true}
        onClose={() => {}}
        results={resultsWithImpossibility}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.queryByRole('tab', { name: /by reason/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /flat table/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /json/i })).not.toBeInTheDocument()
  })

  it('renders impossibility section only once in the DOM (no duplicate)', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen={true}
        onClose={() => {}}
        results={resultsWithImpossibility}
        sessionLookup={noopSessionLookup}
      />
    )
    const friendlyLabels = screen.getAllByText(/grade range too wide/i)
    expect(friendlyLabels).toHaveLength(1)
  })
})

describe('PreValidationResultsModal — entirely-impossible MP campers', () => {
  it('marks the campers with no other wish, with action hints by reason code', () => {
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: 2,
        affected_campers: 2,
        by_reason: {
          target_not_in_solver: [
            {
              ...oneImpossibleItem,
              request_id: 'a',
              reason_code: 'target_not_in_solver',
              requester: { cm_id: 1, name: 'Emma Johnson', grade: 5, gender: 'F' },
              requestee: null,
            },
          ],
          grade_compatibility: [
            {
              ...oneImpossibleItem,
              request_id: 'b',
              requester: { cm_id: 2, name: 'Liam Garcia', grade: 6, gender: 'M' },
            },
          ],
        },
        flat: [],
        mp_campers_entirely_impossible: [
          {
            cm_id: 1,
            name: 'Emma Johnson',
            grade: 5,
            gender: 'F',
            reason_codes: ['target_not_in_solver'],
            session_cm_id: 1000001,
          },
          {
            cm_id: 2,
            name: 'Liam Garcia',
            grade: 6,
            gender: 'M',
            reason_codes: ['grade_compatibility'],
            session_cm_id: 1000001,
          },
        ],
      }),
    }

    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )

    expect(screen.getByText('2 campers have no other')).toBeInTheDocument()
    expect(screen.getAllByText('no other wish')).toHaveLength(2)
    expect(screen.getByText(/Emma Johnson/)).toBeInTheDocument()
    expect(
      screen.getByText(/check enrollment — requested camper not on roster/)
    ).toBeInTheDocument()
    expect(screen.getByText(/Liam Garcia/)).toBeInTheDocument()
    expect(
      screen.getByText(/grade gap too wide — confirm priority with the family/)
    ).toBeInTheDocument()
  })

  it('marks nobody when the rollup is empty', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={resultsWithImpossibility}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.getByText("Wishes that can't come true")).toBeInTheDocument()
    expect(screen.queryByText(/no other/)).not.toBeInTheDocument()
  })
})

describe('PreValidationResultsModal — per-reason hint copy', () => {
  const renderWithMpCamper = (reasonCodes: string[]) => {
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: reasonCodes.length,
        affected_campers: 1,
        by_reason: Object.fromEntries(
          reasonCodes.map((reason_code) => [
            reason_code,
            [
              {
                ...oneImpossibleItem,
                reason_code,
                source_field: 'bunk_request_form',
                requester: { cm_id: 100, name: 'Emma Johnson', grade: 4, gender: 'F' },
              },
            ],
          ])
        ),
        flat: [],
        mp_campers_entirely_impossible: [
          {
            cm_id: 100,
            name: 'Emma Johnson',
            grade: 4,
            gender: 'F',
            reason_codes: reasonCodes,
            session_cm_id: 1000001,
          },
        ],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )
  }

  it.each([
    ['target_not_in_solver', 'check enrollment — requested camper not on roster'],
    ['grade_compatibility', 'grade gap too wide — confirm priority with the family'],
    ['cross_session', 'requested friend is in a different session — confirm intent'],
    ['pair_no_shared_bunk', 'cross-gender request — confirm with the family'],
    [
      'age_pref_no_eligible_grade',
      'no peers in the requested direction — preference may not be met',
    ],
    ['malformed', 'request is missing a name — needs parent resubmission'],
  ])('renders the hint for reason code %s', (code, expectedHint) => {
    renderWithMpCamper([code])
    expect(screen.getByText(new RegExp(expectedHint))).toBeInTheDocument()
  })

  it('joins hints for multi-reason campers with " / "', () => {
    renderWithMpCamper(['grade_compatibility', 'cross_session'])
    expect(
      screen.getByText(
        /grade gap too wide — confirm priority with the family \/ requested friend is in a different session — confirm intent/
      )
    ).toBeInTheDocument()
  })

  it('falls back to a generic hint for unknown reason codes', () => {
    renderWithMpCamper(['some_brand_new_code'])
    expect(screen.getByText(/review request/)).toBeInTheDocument()
  })
})

describe('PreValidationResultsModal — click-through to CamperDetailsPanel', () => {
  const resultsWithRedSectionAndYellow = {
    ...baseResults,
    impossibility_report: makeImpossibilityReport({
      total_impossible: 2,
      affected_campers: 2,
      by_reason: {
        grade_compatibility: [oneImpossibleItem],
        cross_session: [
          {
            ...oneImpossibleItem,
            request_id: 'r2',
            reason_code: 'cross_session',
            requester: { cm_id: 500, name: 'Olivia Chen', grade: 6, gender: 'F' },
            requestee: null,
          },
        ],
      },
      flat: [oneImpossibleItem],
      mp_campers_entirely_impossible: [
        {
          cm_id: 500,
          name: 'Olivia Chen',
          grade: 6,
          gender: 'F',
          reason_codes: ['cross_session'],
          session_cm_id: 1000001,
        },
      ],
    }),
  }

  it('opens the panel for a camper with no other wish when their name is clicked', async () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={resultsWithRedSectionAndYellow}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.queryByTestId('camper-details-panel')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Olivia Chen/ }))
    const panel = await screen.findByTestId('camper-details-panel')
    expect(panel).toHaveAttribute('data-camper-id', '500')
  })

  it('opens the panel for a yellow-section requester when their name is clicked', async () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={resultsWithRedSectionAndYellow}
        sessionLookup={noopSessionLookup}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Emma/ }))
    expect(await screen.findByTestId('camper-details-panel')).toHaveAttribute('data-camper-id', '1')
  })

  it('opens the panel for a yellow-section requestee when their name is clicked', async () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={resultsWithRedSectionAndYellow}
        sessionLookup={noopSessionLookup}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Riley Sam/ }))
    expect(await screen.findByTestId('camper-details-panel')).toHaveAttribute('data-camper-id', '2')
  })

  it('wraps CamperDetailsPanel in a session-scoped BunkRequestProvider (#1464 regression)', () => {
    render(
      <PreValidationResultsModal
        isOpen
        sessionCmId={1234567}
        onClose={() => {}}
        results={resultsWithRedSectionAndYellow}
        sessionLookup={noopSessionLookup}
      />
    )
    // Pre-existing test data uses cm_id=500; click and assert the panel is
    // wrapped inside a BunkRequestProvider keyed to the modal's session.
    fireEvent.click(screen.getByRole('button', { name: /Olivia Chen/ }))
    const provider = screen.getByTestId('bunk-request-provider')
    expect(provider).toHaveAttribute('data-session-cm-id', '1234567')
    expect(provider).toContainElement(screen.getByTestId('camper-details-panel'))
  })

  it('renders the requestee as plain text (not a button) when requestee is null', () => {
    const targetMissingItem = {
      request_id: 'r_missing',
      reason_code: 'target_not_in_solver',
      reason_message: 'friend not enrolled',
      request_type: 'bunk_with',
      requester: { cm_id: 7, name: 'Riley Sam', grade: 4, gender: 'M' },
      requestee: null,
      detail: { requested_name: 'Phantom Friend' },
      bucket: 'material_parent' as const,
    }
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: { target_not_in_solver: [targetMissingItem] },
        flat: [targetMissingItem],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )
    expect(screen.getByRole('button', { name: /Riley Sam/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Phantom Friend/ })).not.toBeInTheDocument()
  })
})

describe('PreValidationResultsModal — defense-in-depth immaterial filter (Group 65 #1537)', () => {
  it('filters immaterial age-pref rows from the AGE_PREFERENCE details list', () => {
    // Simulate a backend regression where by_reason contains a socialize_with
    // age-pref row (immaterial) alongside a bunk_with row (material).
    // The modal must suppress the immaterial row even if the backend sends it.
    const results = {
      valid: false,
      errors: [],
      warnings: [],
      statistics: {
        total_campers: 10,
        total_bunks: 2,
        total_capacity: 20,
        total_requests: 5,
        campers_with_requests: 8,
        campers_without_requests: 2,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 2,
        affected_campers: 2,
        by_reason: {
          age_pref_no_eligible_grade: [
            {
              request_id: 'r1',
              reason_code: 'age_pref_no_eligible_grade',
              reason_message: 'no eligible grade',
              request_type: 'age_preference',
              source_field: 'socialize_with',
              requester: { cm_id: 101, name: 'Immaterial Camper', grade: 6, gender: 'F' },
              requestee: null,
              detail: { direction: 'older', pool_max_grade: 6 },
              bucket: 'immaterial_parent' as const,
            },
            {
              request_id: 'r2',
              reason_code: 'age_pref_no_eligible_grade',
              reason_message: 'no eligible grade',
              request_type: 'age_preference',
              source_field: 'bunk_with',
              requester: { cm_id: 102, name: 'Material Camper', grade: 6, gender: 'F' },
              requestee: null,
              detail: { direction: 'younger', pool_min_grade: 6 },
              bucket: 'material_parent' as const,
            },
          ],
        },
        flat: [],
      }),
    }

    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => undefined}
      />
    )

    // Only the material bunk_with row should render
    expect(screen.getByRole('button', { name: /Material Camper/ })).toBeInTheDocument()
    // The immaterial socialize_with row must be suppressed
    expect(screen.queryByRole('button', { name: /Immaterial Camper/ })).not.toBeInTheDocument()
  })
})

describe('PreValidationResultsModal — off-roster requester (kindred#2689)', () => {
  it('falls back to "#<cm_id>" and never renders "undefinedth" when requester is the one-key fallback dict', () => {
    // Python's impossibility.py emits requester={"cm_id": ...} (no name/grade/
    // gender) when the requester person isn't in the solver's roster.
    const offRosterItem = {
      request_id: 'r_off_roster',
      reason_code: 'malformed',
      reason_message: 'bunk_with request is missing requestee_id.',
      request_type: 'bunk_with',
      requester: { cm_id: 999 },
      requestee: null,
      detail: {},
      bucket: 'material_parent' as const,
    }
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: { malformed: [offRosterItem] },
        flat: [offRosterItem],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )
    // Identifiable fallback, not a blank name.
    expect(screen.getByRole('button', { name: /#999/ })).toBeInTheDocument()
    // Never the literal "undefinedth" produced by ordinalGrade(undefined).
    expect(screen.queryByText(/undefinedth/)).not.toBeInTheDocument()
  })

  it('renders no empty parentheses and marks the unknown grade "?"', () => {
    // The first fix removed "undefinedth" but left the gender parenthetical and
    // its separator rendering unconditionally, so an off-roster requester read
    // "#999 () · " -- empty parens and a dangling middot. kindred#2692 scan.
    const offRosterItem = {
      request_id: 'r_off_roster',
      reason_code: 'malformed',
      reason_message: 'bunk_with request is missing requestee_id.',
      request_type: 'bunk_with',
      requester: { cm_id: 999 },
      requestee: null,
      detail: {},
      bucket: 'material_parent' as const,
    }
    const results = {
      ...baseResults,
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 1,
        by_reason: { malformed: [offRosterItem] },
        flat: [offRosterItem],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )
    // The modal portals out of the render container, so query the document.
    const text = document.body.textContent ?? ''
    // No empty gender parenthetical.
    expect(text).not.toMatch(/\(\s*\)/)
    // The unknown grade says so, using the app-wide convention from
    // utils/gradeUtils.ts (19 non-test consumers), not a silent blank.
    expect(text).toMatch(/#999\s*·\s*\?/)
  })
})

// Owner, 2026-12-23 (#2942): staff adjust the cabins after a plan exists, so too few beds is one quiet warning.
describe('PreValidationResultsModal: too few beds', () => {
  const SHORT = "The planned cabins can't hold everyone enrolled. Boys: 97 enrolled, 96 beds."

  it('is one amber line, with the beds still in the details and nothing red', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          valid: true,
          errors: [],
          warnings: [SHORT],
          statistics: {
            total_campers: 107,
            total_bunks: 9,
            total_capacity: 108,
            total_requests: 5,
            campers_with_requests: 5,
            campers_without_requests: 102,
            capacity_breakdown: {
              boys: { campers: 97, beds: 96, sufficient: false },
              girls: { campers: 10, beds: 12, sufficient: true },
            },
          },
          impossibility_report: makeImpossibilityReport({ total_impossible: 0 }),
        }}
        sessionLookup={() => 'Session'}
      />
    )
    expect(screen.getByText('1 thing to review')).toBeInTheDocument()
    expect(screen.getByText(SHORT).parentElement?.className).toContain('amber')
    expect(screen.queryByText('Capacity Issues')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Details for nerds'))
    expect(screen.getByText('1 over').className).toContain('amber')
    expect(screen.getByText('97 / 96')).toBeInTheDocument()
    expect(screen.queryByText(/must be resolved/)).not.toBeInTheDocument()
  })

  it('says the beds are shared where only boys and girls together are too many for them', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          valid: true,
          errors: [],
          warnings: [
            "The planned cabins can't hold everyone enrolled. Boys and girls together: 25 enrolled, 24 beds.",
          ],
          statistics: {
            total_campers: 25,
            total_bunks: 2,
            total_capacity: 24,
            total_requests: 5,
            campers_with_requests: 5,
            campers_without_requests: 20,
            capacity_breakdown: {
              boys: { campers: 16, beds: 24, sufficient: false },
              girls: { campers: 9, beds: 24, sufficient: false },
            },
          },
          impossibility_report: makeImpossibilityReport({ total_impossible: 0 }),
        }}
        sessionLookup={() => 'Session'}
      />
    )
    fireEvent.click(screen.getByText('Details for nerds'))
    expect(screen.getAllByText('shared beds')).toHaveLength(2)
    expect(screen.queryByText(/over$/)).not.toBeInTheDocument()
  })
})

describe('PreValidationResultsModal in dark mode', () => {
  it('gives the tick and the count over, beside each area, a dark colour', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          ...resultsWithImpossibility,
          statistics: {
            ...baseStatistics,
            capacity_breakdown: {
              boys: { campers: 97, beds: 96, sufficient: false },
              girls: { campers: 10, beds: 12, sufficient: true },
              ag: { campers: 4, beds: 6, sufficient: true },
            },
          },
        }}
        sessionLookup={noopSessionLookup}
      />
    )
    fireEvent.click(screen.getByText('Details for nerds'))
    const marks = [...screen.getAllByText('✓'), screen.getByText('1 over')]
    expect(marks).toHaveLength(3)
    expect(marks.flatMap(unpairedLight)).toEqual([])
  })
})

describe('PreValidationResultsModal, every word readable in both themes', () => {
  const person = (cm_id: number, name: string, gender: string, grade: number) => ({
    cm_id,
    name,
    gender,
    grade,
  })
  const request = (
    request_id: string,
    reason_code: string,
    detail = {},
    requestee: unknown = person(9, 'Tariq Castellanos', 'M', 8)
  ) => ({
    request_id,
    reason_code,
    reason_message: 'x',
    request_type: 'bunk_with',
    requester: person(8, 'Bianca Quesada', 'F', 5),
    requestee,
    detail,
    bucket: 'material_parent' as const,
  })
  const open = () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          valid: false,
          errors: ['No cabins are set up.'],
          warnings: ['Too few beds.'],
          opposed_requests: {
            pairs: [makePair({ friend_group: 3 }), makeNotePair()],
            ages: [
              {
                camper: TOBIAS,
                sides: [
                  makeSide('o', 'age_preference', 'bunk_request_form', { direction: 'older' }),
                  makeSide('y', 'age_preference', 'socialize_with', { direction: 'younger' }),
                ],
                code: 'form_counts',
                friend_first: false,
              },
            ],
          },
          statistics: {
            ...baseStatistics,
            capacity_breakdown: {
              boys: { campers: 97, beds: 96, sufficient: false },
              girls: { campers: 10, beds: 12, sufficient: true },
              ag: { campers: 4, beds: 6, sufficient: true },
            },
          },
          impossibility_report: makeImpossibilityReport({
            total_impossible: 7,
            mp_campers_entirely_impossible: [
              {
                ...person(7, 'Quiana Voss', 'F', 4),
                reason_codes: ['cross_session'],
                session_cm_id: 1000001,
              },
            ],
            by_reason: {
              grade_compatibility: [request('a', 'grade_compatibility')],
              cross_session: [request('b', 'cross_session', { requestee_session: 1000002 })],
              pair_no_shared_bunk: [request('c', 'pair_no_shared_bunk')],
              age_pref_no_eligible_grade: [
                {
                  ...request(
                    'd',
                    'age_pref_no_eligible_grade',
                    { direction: 'older', pool_max_grade: 5 },
                    null
                  ),
                  source_field: 'share_bunk_with',
                },
              ],
              malformed: [request('e', 'malformed', {}, null)],
              target_not_in_solver: [request('f', 'target_not_in_solver', {}, null)],
              self_conflict: [request('g', 'self_conflict', { conflicting_type: 'not_bunk_with' })],
            },
          } as never),
        }}
        sessionLookup={noopSessionLookup}
      />
    )
    fireEvent.click(screen.getByText('Details for nerds'))
    return screen.getByRole('dialog')
  }

  it('sets no word too weak or too small in light mode', () => {
    expect(weakInk(open())).toEqual([])
  })

  it('gives every card, word and label a dark colour', () => {
    expect(unpairedLight(open())).toEqual([])
  })

  it('sets the beds of an area, and the figures under them, in bold ink', () => {
    open()
    for (const figure of ['97 / 96', '10 / 12', '4 / 6'])
      expect(screen.getByText(figure)).toHaveClass('font-semibold', 'text-foreground')
  })
})

// The owner, Dec 27: "why did we make the headers less cool or w/e with the serif font and color bg?"
describe('PreValidationResultsModal, the top of the window', () => {
  it.each([
    ['Heads Up', 'amber', { ...baseResults, warnings: ['Too few beds.'] }],
    ['Ready to Run!', 'forest', baseResults],
  ])('"%s" is a serif title on %s', (title, colour, results) => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={noopSessionLookup}
      />
    )
    const top = screen.getByTestId('dialog-head')
    expect(within(top).getByRole('heading', { name: title })).toHaveClass('font-display')
    expect(top.className).toMatch(new RegExp(`(^|\\s)from-${colour}-`))
    expect(within(top).getByTestId('dialog-head-icon')).toHaveClass(`bg-${colour}-500`)
  })
})
