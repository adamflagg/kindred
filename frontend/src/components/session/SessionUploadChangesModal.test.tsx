import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { UploadChange, UploadedRequest } from '../../services/sessionUploadChanges'
import type { Bunk, Camper } from '../../types/app-types'
import { emptyCamperSatisfaction, type CamperSatisfaction } from '../../types/satisfaction'

const satisfaction = vi.hoisted((): { result: { data: unknown; isError: boolean } } => ({
  result: { data: undefined, isError: false },
}))
const useSessionSatisfaction = vi.hoisted(() => vi.fn(() => satisfaction.result))
vi.mock('../../hooks/useSessionSatisfaction', () => ({ useSessionSatisfaction }))

import SessionUploadChangesModal from './SessionUploadChangesModal'

const EMMA = 1
const LIAM = 2
const OLIVIA = 3

const camper = (id: number, first: string, last: string, bunk?: number) =>
  ({
    id: `${id}:1000001`,
    person_cm_id: id,
    name: `${first} ${last}`,
    first_name: first,
    last_name: last,
    grade: 6,
    grade_name: '6th',
    ...(bunk !== undefined && { assigned_bunk_cm_id: bunk }),
  }) as unknown as Camper
const CAMPERS = [
  camper(EMMA, 'Emma', 'Johnson', 501),
  camper(LIAM, 'Liam', 'Garcia', 501),
  camper(OLIVIA, 'Olivia', 'Chen'),
]
const BUNKS = [{ id: 'b1', cm_id: 501, name: 'G-2' }] as unknown as Bunk[]

const request = (over: Partial<UploadedRequest> = {}): UploadedRequest => ({
  id: 'r1',
  requester_id: EMMA,
  requestee_id: LIAM,
  request_type: 'bunk_with',
  status: 'resolved',
  source_field: 'bunk_request_form',
  source_fields: null,
  requested_person_name: 'Liam Garcia',
  age_preference_target: '',
  disposition_reason: '',
  ...over,
})
const change = (over: Partial<UploadChange> = {}): UploadChange => ({
  camperCmId: EMMA,
  camperName: 'Emma Johnson',
  changedAnswer: false,
  requests: [request()],
  ...over,
})
/** Family (satisfied, total), staff (satisfied, total), age preference (satisfied, total). */
const stands = (
  family: [number, number],
  staff: [number, number] = [0, 0],
  age: [number, number] = [0, 0]
): CamperSatisfaction => ({
  ...emptyCamperSatisfaction(EMMA),
  counted_totals: {
    material_parent: { satisfied: family[0], total: family[1] },
    staff: { satisfied: staff[0], total: staff[1] },
  },
  immaterial: { satisfied: age[0], total: age[1] },
})
const standing = (camperStands: CamperSatisfaction) => {
  satisfaction.result = { data: { campers: { [EMMA]: camperStands } }, isError: false }
}

function show(changes: UploadChange[], over: { campers?: Camper[]; isOpen?: boolean } = {}) {
  return render(
    <SessionUploadChangesModal
      isOpen={over.isOpen ?? true}
      sessionCmId={1000001}
      sessionName="Session 2"
      uploadedAt="2027-05-18T14:05:00-07:00"
      changes={changes}
      campers={over.campers ?? CAMPERS}
      bunks={BUNKS}
      onClose={() => {}}
    />
  )
}
const row = (name: string) => within(screen.getByTestId(`upload-camper-${name}`))

beforeEach(() => {
  vi.clearAllMocks()
  satisfaction.result = { data: { campers: {} }, isError: false }
})

describe('SessionUploadChangesModal', () => {
  it('says when the CSV was uploaded, and counts its requests, campers and reviews', () => {
    show([
      change({ requests: [request(), request({ id: 'r2', status: 'pending' })] }),
      change({
        camperCmId: LIAM,
        camperName: 'Liam Garcia',
        requests: [request({ id: 'r3', requester_id: LIAM, status: 'pending' })],
      }),
    ])
    expect(screen.getByRole('dialog', { name: "What's new — Session 2" })).toBeInTheDocument()
    expect(screen.getByText('Uploaded May 18, 2027, 2:05 PM')).toBeInTheDocument()
    expect(screen.getByText('3 requests from 2 campers')).toBeInTheDocument()
    expect(screen.getByText('2 need review')).toBeInTheDocument()
  })

  it('says one request, one camper, and nothing of review when none needs it', () => {
    show([change()])
    expect(screen.getByText('1 request from 1 camper')).toBeInTheDocument()
    expect(screen.queryByText(/review/i)).not.toBeInTheDocument()
  })

  it('lists campers to review first, then by last name', () => {
    show([
      change(),
      change({
        camperCmId: LIAM,
        camperName: 'Liam Garcia',
        requests: [request({ id: 'r3', requester_id: LIAM })],
      }),
      change({
        camperCmId: 9,
        camperName: 'Riley Zed',
        requests: [request({ id: 'r4', requester_id: 9, status: 'pending' })],
      }),
    ])
    expect(screen.getAllByTestId('camper-group-name').map((n) => n.textContent)).toEqual([
      'Riley Zed',
      'Liam Garcia',
      'Emma Johnson',
    ])
  })

  it('says what was asked in words, not in field names', () => {
    show([
      change({
        requests: [
          request(),
          request({
            id: 'r2',
            request_type: 'not_bunk_with',
            requestee_id: 0,
            requested_person_name: 'Noah Smith',
          }),
          request({
            id: 'r3',
            request_type: 'age_preference',
            requested_person_name: '',
            requestee_id: 0,
            age_preference_target: 'older',
          }),
          request({
            id: 'r4',
            request_type: 'age_preference',
            requested_person_name: '',
            requestee_id: 0,
            status: 'pending',
          }),
        ],
      }),
    ])
    const emma = screen.getByTestId('upload-camper-Emma Johnson')
    expect(emma).toHaveTextContent('Bunk with Liam Garcia')
    expect(emma).toHaveTextContent('Keep apart from Noah Smith')
    expect(emma).toHaveTextContent('Prefers older campers')
    expect(emma).toHaveTextContent('Older or younger not chosen')
    expect(emma).not.toHaveTextContent('Prefers older or younger')
  })

  it('says whether each request matched, and why one was not used', () => {
    show([
      change({
        requests: [
          request(),
          request({ id: 'r2', status: 'pending', disposition_reason: 'target_waitlisted' }),
          request({ id: 'r3', status: 'declined', disposition_reason: 'session_mismatch' }),
        ],
      }),
    ])
    expect(row('Emma Johnson').getByText('Matched')).toBeInTheDocument()
    expect(row('Emma Johnson').getByText('Needs review')).toBeInTheDocument()
    expect(row('Emma Johnson').getByText('Waitlisted')).toBeInTheDocument()
    expect(row('Emma Johnson').getByText('Not used')).toBeInTheDocument()
    expect(row('Emma Johnson').getByText('Different sessions')).toBeInTheDocument()
  })

  it('does not repeat "Needs review" as its own reason', () => {
    show([
      change({ requests: [request({ status: 'pending', disposition_reason: 'needs_review' })] }),
    ])
    expect(row('Emma Johnson').getAllByText('Needs review')).toHaveLength(1)
  })

  it.each([
    ['picked older', { request_type: 'age_preference', age_preference_target: 'older' }],
    ['made it a friend request', { request_type: 'bunk_with' }],
  ])('drops "Unclear age preference" once staff have %s', (_, edited) => {
    const unclear = { status: 'pending', disposition_reason: 'undirected_preference' }
    show([
      change({
        requests: [
          request({ ...unclear, request_type: 'age_preference' }),
          request({ ...unclear, ...edited, id: 'r2' }),
        ],
      }),
    ])
    expect(row('Emma Johnson').getAllByText('Unclear age preference')).toHaveLength(1)
  })

  it('names the matched camper, and otherwise the name as it was written', () => {
    show([
      change({
        requests: [
          request({ requested_person_name: 'Liam G' }),
          request({
            id: 'r2',
            requestee_id: 0,
            status: 'pending',
            requested_person_name: 'Theo W',
          }),
        ],
      }),
    ])
    const emma = screen.getByTestId('upload-camper-Emma Johnson')
    expect(emma).toHaveTextContent('Bunk with Liam Garcia')
    expect(emma).toHaveTextContent('Bunk with Theo W')
  })

  it('marks a staff note and a changed answer', () => {
    show([change({ changedAnswer: true, requests: [request({ source_field: 'bunking_notes' })] })])
    expect(row('Emma Johnson').getByText('staff note')).toBeInTheDocument()
    expect(row('Emma Johnson').getByText(/changed answer/)).toBeInTheDocument()
  })

  describe('how the camper stands now', () => {
    it('gives the cabin and grade, and how many family requests are met', () => {
      standing(stands([2, 3]))
      show([change()])
      expect(row('Emma Johnson').getByText('G-2 · 6th Grade')).toBeInTheDocument()
      expect(row('Emma Johnson').getByText('2 of 3 family requests met')).toBeInTheDocument()
    })

    it.each<[string, CamperSatisfaction, string]>([
      ['one, met', stands([1, 1]), 'Family request met'],
      ['one, not met', stands([0, 1]), 'Family request not met'],
      ['several, none met', stands([0, 3]), 'None of 3 family requests met'],
      ['only an age preference, met', stands([0, 0], [0, 0], [1, 1]), 'Age preference met'],
      ['only an age preference, not met', stands([0, 0], [0, 0], [0, 1]), 'Age preference not met'],
      ['nothing matched yet', stands([0, 0]), 'No family request matched yet'],
      ['a staff request missed', stands([0, 0], [0, 1]), 'Staff request not met'],
      ['two staff requests missed', stands([0, 0], [1, 3]), '2 staff requests not met'],
    ])('%s', (_case, camperStands, words) => {
      standing(camperStands)
      show([change()])
      expect(row('Emma Johnson').getByText(words)).toBeInTheDocument()
    })

    it('shows a missed staff request beside the family ones', () => {
      standing(stands([1, 1], [0, 1]))
      show([change()])
      expect(row('Emma Johnson').getByText('Family request met')).toBeInTheDocument()
      expect(row('Emma Johnson').getByText('Staff request not met')).toBeInTheDocument()
    })

    it('says a camper has no cabin yet, instead of that their request was missed', () => {
      satisfaction.result = {
        data: { campers: { [OLIVIA]: { ...stands([0, 1]), person_cm_id: OLIVIA } } },
        isError: false,
      }
      show([change({ camperCmId: OLIVIA, camperName: 'Olivia Chen' })])
      expect(row('Olivia Chen').getByText('Not placed yet')).toBeInTheDocument()
      expect(row('Olivia Chen').queryByText(/not met/)).not.toBeInTheDocument()
    })

    it('says a camper has left the session, once the session has loaded', () => {
      const gone = change({ camperCmId: 9, camperName: 'Riley Zed' })
      const { unmount } = show([gone])
      expect(row('Riley Zed').getByText('No longer in this session')).toBeInTheDocument()
      unmount()
      show([gone], { campers: [] })
      expect(row('Riley Zed').queryByText('No longer in this session')).not.toBeInTheDocument()
    })

    it('says so when it cannot load, and still lists the requests', () => {
      satisfaction.result = { data: undefined, isError: true }
      show([change()])
      expect(screen.getByText("Couldn't load how campers stand now.")).toBeInTheDocument()
      expect(row('Emma Johnson').getByText('Matched')).toBeInTheDocument()
      expect(
        row('Emma Johnson').queryByText('No family request matched yet')
      ).not.toBeInTheDocument()
    })

    it('is not read while the window is closed (kindred#2529: it stays mounted)', () => {
      show([change()], { isOpen: false })
      expect(useSessionSatisfaction).toHaveBeenLastCalledWith(1000001, { enabled: false })
    })
  })
})
