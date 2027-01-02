/** What could not be read says so and offers a retry: never "nothing is pending", never "nobody fits". */
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { camper, request, tables } from '../test/requestsBench'
import { db, resetDb } from '../test/requestsDb'
import { click, lines, middle, openPage } from '../test/requestsPage'
import { queryKeys } from '../utils/queryKeys'

vi.mock('../lib/pocketbase', () => import('../test/requestsDb'))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))

const NO_NAMES = "Couldn't load the campers' names."
const NO_PLACES = "Couldn't load where friends from other sessions are."
const FAILED = 'Failed to load request data: read timed out'
const STALE = /The last refresh failed/
const LIST = 'merged_into'

beforeEach(() =>
  resetDb({
    ...tables(
      [camper(1, 'Pilar Birdsong'), camper(2, 'Quiana Voss')],
      [
        request(1, {
          id: 'r1',
          requested_person_name: 'Quiana',
          source_fields: ['bunk_request_form', 'bunking_notes'],
        }),
      ]
    ),
    bunk_request_sources: [
      {
        id: 'l1',
        bunk_request: 'r1',
        source_field: 'bunk_request_form',
        expand: { original_request: { content: 'With Quiana please', created: '' } },
      },
    ],
  })
)
const listed = () => waitFor(() => expect(lines()).toHaveLength(1))

describe('the list', () => {
  it('says so, with no numbers, and shows once Try again works', async () => {
    db.down.add(LIST)
    openPage()
    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Pending\D*$/ })).toBeInTheDocument()
    expect(screen.queryByText(/Nothing is pending/)).toBeNull()

    db.down.clear()
    click('Try again')
    await listed()
    expect(screen.getByRole('button', { name: /^Pending\s*1$/ })).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).toBeNull()
  })

  it('shows no number while it loads, never 0', async () => {
    openPage()
    expect(screen.getByText('Loading requests...')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Pending\D*$/ })).toBeInTheDocument()
    await listed()
  })

  it('stays on screen when only a later refresh fails', async () => {
    const { client } = openPage()
    await listed()
    db.down.add(LIST)
    await act(() => client.invalidateQueries({ queryKey: ['bunk-requests'] }))
    expect(await screen.findByText(STALE)).toBeInTheDocument()
    expect(lines()).toHaveLength(1)
    db.down.clear()
    click('Try again')
    await waitFor(() => expect(screen.queryByText(STALE)).toBeNull())
  })
})

describe("the campers' names", () => {
  it('say so until Try again has read them, and the list is not read for that', async () => {
    db.down.add('persons')
    openPage()
    expect(await screen.findByText(NO_NAMES)).toBeInTheDocument()
    await listed()
    const lists = () => db.asked.filter((a) => a.table === 'bunk_requests').length
    const before = lists()
    db.down.clear()
    click('Try again')
    await waitFor(() => expect(screen.queryByText(NO_NAMES)).toBeNull())
    expect(lists()).toBe(before)
  })

  it("say both when the list's own refresh fails too, and Try again reads both", async () => {
    db.down.add('persons')
    const { client } = openPage()
    await screen.findByText(NO_NAMES)
    db.down.add(LIST)
    await act(() => client.invalidateQueries({ queryKey: ['bunk-requests'] }))
    expect(await screen.findByText(STALE)).toBeInTheDocument()
    expect(screen.getByText(/Couldn't load the campers' names\./)).toBeInTheDocument()
    db.down.clear()
    click('Try again')
    await waitFor(() => expect(screen.queryByText(STALE)).toBeNull())
    expect(screen.queryByText(/Couldn't load/)).toBeNull()
  })
})

describe('the campers a name is matched with', () => {
  it('say they could not be read, not that nobody fits', async () => {
    db.down.add('attendees')
    openPage()
    expect(
      await screen.findByText("Couldn't load the campers, so nobody can be offered.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Nobody in Session 2 fits/)).toBeNull()
    db.down.clear()
    fireEvent.click(middle().getByRole('button', { name: 'Try again' }))
    expect(await middle().findByRole('button', { name: /^1\s*Quiana Voss/ })).toBeInTheDocument()
  })
})

describe('where a friend is who is not in the session', () => {
  it('says it could not be read, and the friend is not recommended meanwhile', async () => {
    db.tables['bunk_requests']?.push({ ...request(1, { id: 'away', requestee_id: 9 }) })
    db.tables['persons']?.push({ ...camper(9, 'Katya Popescu') })
    db.tables['attendees']?.push({
      id: 'a9',
      person_id: 9,
      year: 2027,
      status: 'enrolled',
      retired_at: '',
      expand: { session: { cm_id: 3, name: 'Session 3', cancelled_at: '' } },
    })
    db.down.add('person_id =')
    openPage({ at: '/?open=away' })
    expect(await screen.findByText(NO_PLACES)).toBeInTheDocument()
    db.down.clear()
    click('Try again')
    expect(await middle().findByText('in Session 3')).toBeInTheDocument()
    expect(screen.queryByText(NO_PLACES)).toBeNull()
  })
})

describe('the answers a joined request came from', () => {
  it('say what a family told staff too, which has no link to an answer', async () => {
    const [joined] = db.tables['bunk_requests'] ?? []
    Object.assign(joined ?? {}, { source_fields: ['bunk_request_form', 'manual'] })
    Object.assign(db.tables['bunk_request_sources']?.[0] ?? {}, { is_primary: true })
    db.tables['bunk_requests']?.push({
      ...request(1, {
        id: 'typed',
        merged_into: 'r1',
        source_field: 'manual',
        original_text: 'Mom called about it',
      }),
    })
    openPage()
    expect(await screen.findByText('Mom called about it')).toBeInTheDocument()
    expect(screen.getByText('Quiana', { selector: 'mark' })).toBeInTheDocument()
  })

  it('say it when the others were merged into the typed one', async () => {
    const [joined] = db.tables['bunk_requests'] ?? []
    Object.assign(joined ?? {}, {
      source_fields: ['manual', 'bunk_request_form'],
      original_text: 'Mom called about it',
    })
    openPage()
    expect(await screen.findByText('Mom called about it')).toBeInTheDocument()
    expect(screen.getByText('Quiana', { selector: 'mark' })).toBeInTheDocument()
  })

  it('say they could not be read, until Try again works', async () => {
    db.down.add('bunk_request_sources')
    openPage()
    expect(await screen.findByText("Couldn't load what each answer said.")).toBeInTheDocument()
    db.down.clear()
    fireEvent.click(middle().getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Quiana', { selector: 'mark' })).toBeInTheDocument()
  })

  it('stay when a later refresh of them fails', async () => {
    const { client } = openPage()
    await screen.findByText('Quiana', { selector: 'mark' })
    db.down.add('bunk_request_sources')
    await act(() => client.invalidateQueries({ queryKey: queryKeys.expandedSourceLinksPrefix() }))
    expect(await screen.findByText(STALE)).toBeInTheDocument()
    expect(screen.getByText('Quiana', { selector: 'mark' })).toBeInTheDocument()
  })
})
