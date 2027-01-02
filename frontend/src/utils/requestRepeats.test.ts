/** Whether a request would repeat another live one of the same camper, asked of everything stored, not of a list on screen. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BunkRequestsRequestTypeOptions as Type } from '../types/pocketbase-types'
import { findRepeatedRequest, saveRefusedWords } from './requestRepeats'

const getFullList = vi.hoisted(() => vi.fn())
vi.mock('../lib/pocketbase', () => ({ pb: { collection: () => ({ getFullList }) } }))

const stored = (id: string, over: object = {}) => ({
  id,
  requester_id: 201,
  requestee_id: 102,
  request_type: 'bunk_with',
  session_id: 1000002,
  year: 2026,
  status: 'resolved',
  source_field: 'bunk_request_form',
  ...over,
})
const wanted = {
  requestId: 'a',
  requesterId: 201,
  requesteeId: 102,
  type: Type.bunk_with,
  sessionId: 1000002,
  year: 2026,
  sourceField: 'bunk_request_form',
}

beforeEach(() => {
  getFullList.mockReset().mockResolvedValue([])
})

describe('findRepeatedRequest', () => {
  it('asks for every live request of the same camper, kind, person, session and season, in any status', async () => {
    await findRepeatedRequest(wanted)
    const { filter } = getFullList.mock.calls[0]?.[0] as { filter: string }
    expect(filter).toBe(
      '(session_id = 1000002) && year = 2026 && (merged_into = "" || merged_into = null)' +
        " && requester_id = 201 && requestee_id = 102 && request_type = 'bunk_with'"
    )
    expect(filter).not.toContain('status')
  })

  it('answers with the other request, never the one being edited', async () => {
    getFullList.mockResolvedValue([stored('a'), stored('b')])
    expect((await findRepeatedRequest(wanted))?.id).toBe('b')
    getFullList.mockResolvedValue([stored('a')])
    expect(await findRepeatedRequest(wanted)).toBeUndefined()
  })

  // The family's and staff's requests about one child both stay, so the one is no repeat of the other.
  it.each([
    ['bunk_request_form', 'socialize_with', true],
    ['staff_not_bunk_with', 'bunking_notes', true],
    ['internal_notes', 'bunking_notes', true],
    ['manual', 'bunk_request_form', true],
    ['bunk_request_form', 'staff_not_bunk_with', false],
    ['bunking_notes', 'bunk_request_form', false],
    ['manual', 'internal_notes', false],
    ['manual', 'staff_not_bunk_with', false],
  ])('%s beside %s: a repeat = %s', async (sourceField, other, repeats) => {
    getFullList.mockResolvedValue([stored('b', { source_field: other })])
    const found = await findRepeatedRequest({ ...wanted, sourceField })
    expect(found?.id).toBe(repeats ? 'b' : undefined)
  })

  it('names a request that counts before one that waits, and a declined one last', async () => {
    getFullList.mockResolvedValue([
      stored('b', { status: 'declined' }),
      stored('c', { status: 'pending' }),
      stored('d', { status: 'resolved' }),
    ])
    expect((await findRepeatedRequest(wanted))?.id).toBe('d')
  })

  it('asks nothing when no camper is named: there is nobody to ask for twice', async () => {
    getFullList.mockResolvedValue([stored('b', { requestee_id: 0 })])
    expect(await findRepeatedRequest({ ...wanted, requesteeId: 0 })).toBeUndefined()
    expect(getFullList).not.toHaveBeenCalled()
  })
})

describe('saveRefusedWords', () => {
  const refusal = (code: string) => ({ response: { data: { requester_id: { code } } } })

  it('says why when the database already holds the same request', () => {
    expect(saveRefusedWords(refusal('validation_not_unique'), 'Failed to update request')).toMatch(
      /^Not saved: this camper already has the same request/
    )
  })

  it('keeps the plain words for any other failure', () => {
    for (const error of [refusal('validation_required'), new Error('offline'), undefined]) {
      expect(saveRefusedWords(error, 'Failed to update request')).toBe('Failed to update request')
    }
  })
})
