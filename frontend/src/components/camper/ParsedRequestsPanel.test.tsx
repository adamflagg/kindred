import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { EnhancedBunkRequest } from '../../hooks/camper/useAllBunkRequests'
import { ParsedRequestsPanel } from './ParsedRequestsPanel'

/** PocketBase sends an empty number as 0 and an empty text as ''. */
const request = (over: Record<string, unknown> = {}) =>
  ({
    id: 'r1',
    requester_id: 1000001,
    requestee_id: 0,
    request_type: 'age_preference',
    age_preference_target: '',
    status: 'resolved',
    confidence_score: 0.9,
    requestedPersonName: null,
    session_id: 1000001,
    year: 2027,
    is_reciprocal: false,
    ...over,
  }) as unknown as EnhancedBunkRequest

/** The first line of each request, as it reads on screen. */
function titles(requests: EnhancedBunkRequest[]) {
  render(<ParsedRequestsPanel requests={requests} />)
  fireEvent.click(screen.getByText('Parsed Bunk Requests'))
  return screen
    .getAllByText(/^(Age Preference|Bunk With)$/)
    .map((type) => type.parentElement?.textContent)
}

describe('ParsedRequestsPanel', () => {
  it('says which way each age preference goes, so two opposite ones differ', () => {
    expect(
      titles([
        request({ age_preference_target: 'older' }),
        request({ id: 'r2', age_preference_target: 'younger' }),
      ])
    ).toEqual(['Age Preference→ older campers', 'Age Preference→ younger campers'])
  })

  it('says so when nobody chose older or younger', () => {
    expect(titles([request({ status: 'pending' })])).toEqual([
      'Age PreferenceOlder or younger not chosen',
    ])
  })

  it('shows no stray 0 for a request without a camper or a confidence', () => {
    titles([request({ age_preference_target: 'older', confidence_score: 0 })])
    expect(screen.queryByText(/confidence/)).not.toBeInTheDocument()
    expect(screen.getByText('resolved').parentElement).toHaveTextContent(/^resolved$/)
  })

  it('still names the camper of a friend request, and marks one nobody matched', () => {
    expect(
      titles([
        request({
          request_type: 'bunk_with',
          requestee_id: 1000002,
          requestedPersonName: 'Liam Garcia',
        }),
        request({ id: 'r2', request_type: 'bunk_with', requestee_id: -3 }),
      ])
    ).toEqual(['Bunk With→ Liam Garcia', 'Bunk WithUnresolved'])
  })

  it('shows the name the family typed when nobody was matched', () => {
    const typed = { request_type: 'bunk_with', requested_person_name: 'Winnie O.' }
    expect(
      titles([
        request({ ...typed, requestee_id: -3 }),
        // Cleared by staff: no camper at all, so no matched one either.
        request({ ...typed, id: 'r2', requestee_id: 0 }),
      ])
    ).toEqual(['Bunk With→ Winnie O.Unresolved', 'Bunk With→ Winnie O.Unresolved'])

    screen.getAllByText('Bunk With').forEach((line) => fireEvent.click(line))
    const names = screen.getAllByText('Requested Name').map((label) => label.parentElement)
    expect(names).toHaveLength(2)
    names.forEach((name) => expect(name).toHaveTextContent('Winnie O. (needs resolution)'))
  })

  it('does not pass the typed name off as a matched camper whose record is missing', () => {
    expect(
      titles([
        request({
          request_type: 'bunk_with',
          requestee_id: 1000002,
          requestedPersonName: null,
          requested_person_name: 'Leeum',
        }),
      ])
    ).toEqual(['Bunk With'])
  })

  it("keeps the matched camper's name over the one the family typed", () => {
    expect(
      titles([
        request({
          request_type: 'bunk_with',
          requestee_id: 1000002,
          requestedPersonName: 'Liam Garcia',
          requested_person_name: 'Leeum',
        }),
      ])
    ).toEqual(['Bunk With→ Liam Garcia'])
  })
})
