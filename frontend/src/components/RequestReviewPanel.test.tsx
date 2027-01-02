/** The Requests page: its two lists, what narrows them, the search, the open row and its camper. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { camper, request, tables, YEAR } from '../test/requestsBench'
import { db, resetDb } from '../test/requestsDb'
import {
  answer,
  click,
  lines,
  list,
  middle,
  openPage,
  openRow,
  press,
  rail,
  row,
  title,
} from '../test/requestsPage'
import { chooseAid } from '../test/aidPicker'
import { invalidateRequestQueries } from '../utils/queryKeys'
import type { PersonsResponse } from '../types/pocketbase-types'

vi.mock('../lib/pocketbase', () => import('../test/requestsDb'))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('./CamperDetailsPanel', () => ({
  default: ({ camperId, onClose }: { camperId: string; onClose: () => void }) => (
    <button onClick={onClose}>Panel of {camperId}</button>
  ),
}))

const pilar = camper(1, 'Pilar Birdsong', { grade: 4, grade_name: '4th' })
const quiana = camper(2, 'Quiana Voss')
const bianca = camper(3, 'Bianca Quesada')
const vikram = camper(4, 'Vikram Igwe', { gender: 'M' })
const theo = camper(5, 'Theodore Winterbourne', { gender: 'M', preferred_name: 'Teddy' })
const CAMPERS = [pilar, quiana, bianca, vikram, theo]

const ROWS = [
  request(1, { id: 'who', requested_person_name: 'Quiana' }),
  request(1, { id: 'note', requestee_id: 3, source_field: 'bunking_notes', source_fields: null }),
  request(2, { id: 'sure', requestee_id: 1 }),
  request(2, { id: 'yes', requestee_id: 3, status: 'resolved' }),
  request(4, {
    id: 'no',
    requestee_id: 5,
    request_type: 'not_bunk_with' as never,
    status: 'declined' as never,
    source_field: 'staff_not_bunk_with',
    source_fields: null,
    staff_touched: true,
  }),
  request(5, {
    id: 'age',
    request_type: 'age_preference' as never,
    age_preference_target: 'older',
    status: 'resolved' as never,
    source_field: 'socialize_with',
    source_fields: null,
  }),
]

beforeEach(() => resetDb(tables(CAMPERS, ROWS)))

describe('Pending', () => {
  it('holds only what waits, the form before the notes, a camper by grade and named once', async () => {
    openPage()
    await waitFor(() => expect(lines()).toHaveLength(3))
    expect(lines()).toEqual([
      '4thPilar Birdsong“Quiana”1 fits',
      '5thQuiana VossPilar Birdsong 4th',
      '4thPilar BirdsongBianca Quesada 5th',
    ])
    expect(within(list()).getByText('The form and “Do Not Share Bunk With”')).toBeInTheDocument()
    expect(within(list()).getByText('Notes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Pending\s*3$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^All\s*6$/ })).toBeInTheDocument()
  })

  it('folds a part, and the arrow passes over what is folded', async () => {
    openPage()
    await waitFor(() => expect(openRow()).toBe('who'))
    fireEvent.click(within(list()).getByRole('button', { name: /^Notes/ }))
    expect(row('note')).toBeUndefined()
    press('ArrowDown')
    press('ArrowDown')
    expect(openRow()).toBe('sure')
  })

  it('narrows to one reason, each with its number', async () => {
    openPage()
    await waitFor(() => expect(lines()).toHaveLength(3))
    await chooseAid('Reason', /^Who is meant\?/)
    expect(lines()).toEqual(['4thPilar Birdsong“Quiana”1 fits'])
  })

  it('says so when nothing waits', async () => {
    db.tables['bunk_requests'] = ROWS.filter((r) => r.status !== 'pending').map((r) => ({ ...r }))
    openPage()
    expect(await screen.findByText('Nothing is pending in Session 2.')).toBeInTheDocument()
  })
})

describe('All', () => {
  const openAll = async () => {
    openPage()
    await waitFor(() => expect(lines()).toHaveLength(3))
    click(/^All/)
    expect(lines()).toHaveLength(6)
  }

  it('says where each request stands, and "note" where no heading does', async () => {
    await openAll()
    expect(row('note')).toHaveTextContent('Bianca Quesada 5th note')
    expect(row('yes')).toHaveTextContent(/Approved/)
    expect(within(row('no')!).getByTitle('Declined')).toBeInTheDocument()
    expect(row('age')).toHaveTextContent(/Older kids/)
  })

  it.each([
    ['Status', /^Approved/, ['yes', 'age']],
    ['Type', /^Apart/, ['no']],
    ['Source', /^Age dropdown/, ['age']],
  ])('narrows by %s', async (label, option, left) => {
    await openAll()
    await chooseAid(label, option)
    expect(ROWS.map((r) => r.id).filter((id) => row(id))).toEqual(left)
  })

  it('sorts by who was asked for, and back', async () => {
    await openAll()
    const first = () => lines()[0]
    fireEvent.click(screen.getByRole('button', { name: /^Asked for/ }))
    expect(first()).toContain('“Quiana”')
    fireEvent.click(screen.getByRole('button', { name: /^Asked for/ }))
    expect(first()).toContain('Winterbourne')
  })

  it('draws every row with the same room above and below, so the open one stands in the middle of its green', async () => {
    await openAll()
    for (const id of ['who', 'note', 'sure', 'yes']) {
      expect(row(id)?.className).toMatch(/(^|\s)(py-\[5px\]|border-t pt-\[5px\] pb-\[6px\])(\s|$)/)
    }
  })
})

describe('the search', () => {
  const find = async (typed: string) => {
    openPage()
    await waitFor(() => expect(lines()).toHaveLength(3))
    fireEvent.change(screen.getByPlaceholderText('Camper, friend or both'), {
      target: { value: typed },
    })
  }

  it.each([
    ['Pilar Birdsong', ['who', 'note', 'sure']],
    ['quesada', ['note', 'yes']],
    ['teddy winterbourne', ['no', 'age']],
    ['winterbourne theodore', ['no', 'age']],
    ['pilar voss', ['sure']],
    ['quiana', ['who', 'sure', 'yes']],
  ])('"%s" looks through every list, in the camper and the friend', async (typed, found) => {
    await find(typed)
    expect(ROWS.map((r) => r.id).filter((id) => row(id))).toEqual(found)
  })

  it('puts the camper who is looked for first, also one without a request', async () => {
    await find('bianca')
    expect(lines()[0]).toBe('5thBianca Quesadano requests')
    fireEvent.click(list().firstElementChild!.firstElementChild!)
    expect(title()).toBe('Bianca Quesada')
    expect(rail().getByText('Quiana Voss')).toBeInTheDocument()
  })

  it('says when nobody fits, and Clear brings the list back', async () => {
    await find('zzz')
    expect(screen.getByText('Nobody in Session 2 fits “zzz”')).toBeInTheDocument()
    click('Clear')
    expect(lines()).toHaveLength(3)
  })
})

describe('the open request', () => {
  it('opens the first that waits, and the arrows walk the list', async () => {
    openPage()
    await waitFor(() => expect(openRow()).toBe('who'))
    press('ArrowDown')
    expect(openRow()).toBe('sure')
    expect(title()).toBe('Quiana Voss asked for Pilar Birdsong. The right camper?')
    press('ArrowUp')
    expect(openRow()).toBe('who')
  })

  it('stays open when a request that stands before it comes in', async () => {
    const { client } = openPage()
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('open=who'))
    db.tables['bunk_requests']?.push({
      ...request(1, { id: 'a-new', requestee_id: 4, csv_position: -1 }),
    })
    invalidateRequestQueries(client)
    await waitFor(() => expect(row('a-new')).toBeDefined())
    expect(lines()[0]).toContain('Vikram Igwe')
    expect(openRow()).toBe('who')
  })

  it('is the first that is left when a filter takes it out of the list', async () => {
    openPage({ at: '/?list=all' })
    await waitFor(() => expect(openRow()).toBe('who'))
    await chooseAid('Status', /^Declined/)
    expect(openRow()).toBe('no')
  })

  it('keeps its keys to itself while staff type', async () => {
    openPage()
    await waitFor(() => expect(openRow()).toBe('who'))
    fireEvent.keyDown(screen.getByPlaceholderText('Camper, friend or both'), { key: 'd' })
    expect(db.update).not.toHaveBeenCalled()
  })

  it('stands in the address, and a link opens it', async () => {
    const { unmount } = openPage()
    await waitFor(() => expect(openRow()).toBe('who'))
    fireEvent.click(row('sure')!)
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('?open=sure'))
    unmount()
    openPage({ at: '/?list=all&open=no' })
    await waitFor(() => expect(openRow()).toBe('no'))
    expect(title()).toBe('Keep Vikram Igwe apart from Theodore Winterbourne')
  })

  it('has its camper beside it: who they asked for, who asked for them, and the way to their page', async () => {
    openPage({ at: '/?open=sure' })
    await waitFor(() => expect(openRow()).toBe('sure'))
    expect(
      rail()
        .getAllByRole('listitem')
        .map((li) => li.querySelector('span')?.textContent)
    ).toEqual(['Pilar Birdsong 4th', 'Bianca Quesada 5th'])
    fireEvent.click(rail().getByRole('button', { name: /Bianca Quesada/ }))
    expect(title()).toBe('Quiana Voss asked for Bianca Quesada')
    fireEvent.click(rail().getByRole('button', { name: /page$/ }))
    fireEvent.click(screen.getByText('Panel of 2'))
    expect(screen.queryByText('Panel of 2')).toBeNull()
  })

  it('opens the window with that camper in it', async () => {
    openPage({ at: '/?open=sure' })
    await waitFor(() => expect(openRow()).toBe('sure'))
    fireEvent.click(rail().getByRole('button', { name: 'Add a request' }))
    expect(await screen.findByLabelText('Camper')).toHaveValue('Quiana Voss')
  })

  it('never says "protected", nor shows how a name was matched', async () => {
    openPage({ at: '/?open=yes' })
    await waitFor(() => expect(title()).toBe('Quiana Voss asked for Bianca Quesada'))
    expect(document.body.textContent).not.toMatch(/protect|exact|fuzzy/i)
  })
})

describe('what was written', () => {
  const text = 'We hope for Quiana, or else Vikram Igwe. Thank you!'
  beforeEach(() =>
    resetDb(
      tables(CAMPERS, [
        request(1, {
          id: 'a',
          requestee_id: 2,
          original_text: text,
          parse_notes: 'Direct bunk request',
        }),
        request(1, {
          id: 'b',
          requestee_id: 4,
          original_text: text,
          parse_notes: 'A boy, the form says both',
        }),
        request(2, {
          id: 'c',
          requestee_id: 1,
          request_type: 'not_bunk_with' as never,
          source_field: 'manual',
        }),
      ])
    )
  )

  it('marks the name that is asked about', async () => {
    openPage({ at: '/?open=b' })
    await waitFor(() => expect(openRow()).toBe('b'))
    expect(middle().getByText('Vikram Igwe', { selector: 'mark' })).toBeInTheDocument()
    expect(middle().queryByText('Quiana', { selector: 'mark' })).toBeNull()
  })

  it("shows Kindred's note only when it says more than that it is a request", async () => {
    openPage({ at: '/?open=b' })
    await waitFor(() => expect(openRow()).toBe('b'))
    expect(middle().getByText(/A boy, the form says both/)).toBeInTheDocument()
    fireEvent.click(row('a')!)
    expect(middle().queryByText(/Direct bunk request/)).toBeNull()
  })

  it('says that nothing was written, and where the request is from', async () => {
    openPage({ at: '/?open=c' })
    await waitFor(() => expect(openRow()).toBe('c'))
    expect(middle().getByText('Nothing written down.')).toBeInTheDocument()
    expect(middle().getByText(/^Family told us/)).toBeInTheDocument()
  })

  it('shows the opposite request between the two, and opens it', async () => {
    openPage({ at: '/?open=a' })
    await waitFor(() => expect(openRow()).toBe('a'))
    answer(/Quiana Voss apart from Pilar Birdsong/)
    expect(openRow()).toBe('c')
  })
})

describe('the campers the board already holds', () => {
  const seed = CAMPERS as unknown as PersonsResponse[]
  const persons = () =>
    db.asked.filter((a) => a.table === 'persons' && a.filter.includes(`year = ${YEAR}`))

  it('are not read again', async () => {
    openPage({ seed })
    await waitFor(() => expect(lines()).toHaveLength(3))
    expect(persons()).toEqual([])
  })

  it('are read for those it does not hold', async () => {
    openPage({ seed: seed.slice(1) })
    await waitFor(() => expect(lines()[0]).toContain('Pilar Birdsong'))
    expect(persons()).toHaveLength(1)
    expect(persons()[0]?.filter).toContain('(cm_id = 1)')
  })
})
