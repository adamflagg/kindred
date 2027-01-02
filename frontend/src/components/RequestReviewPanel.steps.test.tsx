/** What staff do with a request: every step is saved at once, leads on to the next question and can be undone. */
import { onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { camper, request, tables } from '../test/requestsBench'
import { db, resetDb, save, type Row } from '../test/requestsDb'
import {
  answer,
  click,
  lines,
  middle,
  openPage,
  openRow,
  press,
  row,
  title,
} from '../test/requestsPage'

vi.mock('../lib/pocketbase', () => import('../test/requestsDb'))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('../kit/toast', () => ({ default: toasts, toast: toasts }))
/** The open merge window's own "it is saved", which can come after staff opened another session. */
const merge = vi.hoisted(() => ({ done: () => {} }))
vi.mock('./MergeRequestsModal', () => ({
  default: ({ onMergeComplete }: { onMergeComplete: () => void }) => {
    merge.done = onMergeComplete
    return <p>Merge window</p>
  },
}))

const THERE = 3
const CAMPERS = [
  camper(1, 'Pilar Birdsong'),
  camper(2, 'Quiana Voss'),
  camper(3, 'Bianca Quesada', { school: 'Westbrook' }),
  camper(4, 'Katya Popescu'),
]
const age = (id: string, more: object = {}) =>
  request(4, {
    id,
    request_type: 'age_preference' as never,
    source_field: 'socialize_with',
    source_fields: null,
    ...more,
  })
const friend = (id: string, from: number, to: number, more: object = {}) =>
  request(from, { id, requestee_id: to, ...more })

/** The body of every save, in order. */
const saved = () => db.update.mock.calls.map(([id, body]) => [id, body] as const)
const stored = (id: string) => db.tables['bunk_requests']?.find((r) => r['id'] === id)

async function open(rows: Array<ReturnType<typeof request>>, at?: string) {
  resetDb(tables(CAMPERS, rows))
  const page = openPage(at ? { at } : {})
  await waitFor(() => expect(lines().length).toBeGreaterThan(0))
  // Who may be meant is known once the campers are read.
  await waitFor(() => expect(middle().queryByText('Looking for who fits...')).toBeNull())
  return page
}

beforeEach(() => {
  toasts.error.mockReset()
  toasts.success.mockReset()
})
afterEach(() => onlineManager.setOnline(true))

describe('a request that names a camper', () => {
  const three = () => [friend('a', 1, 2), friend('b', 2, 3), friend('c', 3, 1)]

  it('is approved with 1, and the next one that waits opens', async () => {
    await open(three())
    press('1')
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
    expect(saved()[0]).toEqual(['c', { status: 'resolved', staff_touched: true }])
    expect(openRow()).toBe('a')
  })

  it('stays in the list with its answer until another list is opened', async () => {
    await open(three())
    press('1')
    await waitFor(() => expect(row('c')).toHaveTextContent('Approved'))
    expect(screen.getByRole('button', { name: /^Pending\s*2$/ })).toBeInTheDocument()
    click(/^All/)
    click(/^Pending/)
    expect(row('c')).toBeUndefined()
  })

  it('is declined with D, and asks nothing first', async () => {
    await open(three())
    press('d')
    await waitFor(() =>
      expect(saved()).toEqual([['c', { status: 'declined', staff_touched: true }]])
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('saves once when a key is pressed twice', async () => {
    await open([friend('a', 1, 2)])
    press('1')
    press('1')
    await waitFor(() => expect(stored('a')).toMatchObject({ status: 'resolved' }))
    expect(db.update).toHaveBeenCalledTimes(1)
  })

  it('saves once when the key comes again before the first save is in', async () => {
    await open([friend('a', 1, 2)], '/?list=all')
    db.update.mockImplementation(() => new Promise(() => {}))
    press('d')
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
    press('d')
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(db.update).toHaveBeenCalledTimes(1)
  })

  it('answers one request when a key is held down', async () => {
    await open(three())
    press('d')
    for (let i = 0; i < 5; i++) fireEvent.keyDown(document.body, { key: 'd', repeat: true })
    await waitFor(() => expect(stored('c')).toMatchObject({ status: 'declined' }))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(saved().map(([id]) => id)).toEqual(['c'])
  })

  it('leaves a key with Ctrl to the browser', async () => {
    await open(three())
    fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true })
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(db.update).not.toHaveBeenCalled()
  })

  it('does not offer the named camper again under Somebody else', async () => {
    await open([friend('a', 1, 2)])
    press('s')
    await waitFor(() => expect(middle().getByText('Katya Popescu')).toBeInTheDocument())
    expect(middle().getAllByText('Quiana Voss')).toHaveLength(1)
  })

  it('says what was not saved, and keeps it waiting', async () => {
    await open([friend('a', 1, 2)])
    db.update.mockRejectedValue(new Error('down'))
    press('1')
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(expect.stringMatching(/^Not saved: Pilar Birdsong/))
    )
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull()
  })

  it('goes back to pending with P once it is settled', async () => {
    await open([friend('a', 1, 2, { status: 'resolved' })], '/?list=all&open=a')
    press('p')
    await waitFor(() =>
      expect(saved()).toEqual([['a', { status: 'pending', staff_touched: true }]])
    )
    expect(openRow()).toBe('a')
  })

  it('waits again when staff change it to Apart, and Keep apart settles it', async () => {
    await open([friend('a', 1, 2, { status: 'resolved' })], '/?list=all&open=a')
    answer('Apart')
    await waitFor(() =>
      expect(saved()[0]?.[1]).toMatchObject({ request_type: 'not_bunk_with', status: 'pending' })
    )
    await waitFor(() => expect(title()).toBe('Keep Pilar Birdsong apart from Quiana Voss?'))
    answer(/Keep apart$/)
    await waitFor(() =>
      expect(stored('a')).toMatchObject({ request_type: 'not_bunk_with', status: 'resolved' })
    )
  })

  it('stays open on Pending when only Together or Apart was changed', async () => {
    await open(three())
    answer('Apart')
    await waitFor(() => expect(stored('c')).toMatchObject({ request_type: 'not_bunk_with' }))
    expect(openRow()).toBe('c')
    // It still waits, so it is not dimmed like the answered ones once staff go on.
    await screen.findByRole('button', { name: 'Undo (1)' })
    press('ArrowDown')
    await waitFor(() => expect(openRow()).toBe('a'))
    expect(row('c')).not.toHaveClass('opacity-50')
  })
})

describe('a name nobody was found for', () => {
  const unknown = () => request(1, { id: 'a', requested_person_name: 'Bianca' })

  it('offers who fits, and a pick names them and approves', async () => {
    await open([unknown()])
    expect(title()).toBe('Pilar Birdsong asked for “Bianca”. Is it Bianca Quesada?')
    press('1')
    await waitFor(() =>
      expect(saved()).toEqual([
        ['a', { requestee_id: 3, status: 'resolved', confidence_score: 1, staff_touched: true }],
      ])
    )
  })

  it('takes somebody else from the search', async () => {
    await open([unknown()])
    press('s')
    fireEvent.change(await screen.findByPlaceholderText('Any camper in Session 2'), {
      target: { value: 'katya' },
    })
    answer(/^⏎\s*Katya Popescu/)
    await waitFor(() => expect(stored('a')).toMatchObject({ requestee_id: 4, status: 'resolved' }))
  })

  it('becomes a request for older kids, approved at once', async () => {
    await open([unknown()])
    press('s')
    fireEvent.click(await middle().findByRole('button', { name: 'Older kids' }))
    await waitFor(() =>
      expect(saved()[0]?.[1]).toEqual({
        request_type: 'age_preference',
        requestee_id: null,
        age_preference_target: 'older',
        status: 'resolved',
        confidence_score: 1,
        staff_touched: true,
      })
    )
  })
})

describe('a request that says neither older nor younger', () => {
  it.each([
    ['1', 'older'],
    ['2', 'younger'],
  ])(
    'is answered with %s: %s, and Undo takes the answer back with the approval',
    async (key, way) => {
      await open([age('a')])
      expect(title()).toBe('Does Katya Popescu want older or younger kids?')
      press(key)
      await waitFor(() =>
        expect(stored('a')).toMatchObject({ age_preference_target: way, status: 'resolved' })
      )
      fireEvent.click(await screen.findByRole('button', { name: 'Undo (1)' }))
      await waitFor(() =>
        expect(stored('a')).toMatchObject({ age_preference_target: '', status: 'pending' })
      )
    }
  )

  it('is declined without an answer', async () => {
    await open([age('a')])
    press('d')
    await waitFor(() =>
      expect(saved()).toEqual([['a', { status: 'declined', staff_touched: true }]])
    )
  })
})

describe('Undo', () => {
  it.each([
    ['the day it stood since', { status_changed_at: '2027-05-20T18:00:00Z', merged_from: ['x'] }],
    ['that it never changed', null],
  ])('puts back %s', async (_what, metadata) => {
    await open([friend('a', 1, 2, { metadata })])
    press('1')
    const undo = await screen.findByRole('button', { name: 'Undo (1)' })
    Object.assign(stored('a') ?? {}, {
      metadata: { ...metadata, status_changed_at: '2027-06-01T18:00:00Z' },
    })
    fireEvent.click(undo)
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(2))
    // The server takes the key off and sets the day by it (`StatusPutBackKey` in pocketbase/bunk_requests/hooks.go).
    expect(saved()[1]?.[1]).toMatchObject({
      status: 'pending',
      metadata: {
        ...(metadata && { merged_from: ['x'] }), // what else was noted stays
        status_put_back: metadata?.status_changed_at ?? '',
      },
    })
  })

  it('waits for a step that is being saved, so it never takes back the one before', async () => {
    await open([friend('a', 1, 2), friend('b', 2, 3)])
    press('1')
    await screen.findByRole('button', { name: 'Undo (1)' })
    let finish = () => {}
    db.update.mockImplementationOnce(
      (id, body) => new Promise((resolve) => (finish = () => resolve(save(id, body))))
    )
    press('d')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo (1)' })).toBeDisabled())
    await act(async () => finish())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo (2)' })).toBeEnabled())
  })

  it('takes a picked camper off again with nothing in its place', async () => {
    await open([age('a')])
    press('s')
    fireEvent.change(await screen.findByPlaceholderText('Any camper in Session 2'), {
      target: { value: 'quiana' },
    })
    answer(/^⏎\s*Quiana Voss/)
    await waitFor(() => expect(stored('a')).toMatchObject({ requestee_id: 2, status: 'resolved' }))
    click(/^Undo/)
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(2))
    // 0 would count as a camper in the database's own check for the same request twice.
    expect(saved()[1]?.[1]).toMatchObject({ requestee_id: null, request_type: 'age_preference' })
  })

  it('counts the steps, takes the last one back first, and goes when none is left', async () => {
    await open([friend('a', 1, 2), friend('b', 2, 3)])
    press('1')
    await screen.findByRole('button', { name: 'Undo (1)' })
    press('d')
    fireEvent.click(await screen.findByRole('button', { name: 'Undo (2)' }))
    await waitFor(() => expect(stored('b')).toMatchObject({ status: 'pending' }))
    expect(stored('a')).toMatchObject({ status: 'resolved' })
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        'Undone: Quiana Voss, together: Bianca Quesada, declined'
      )
    )
    click('Undo (1)')
    await waitFor(() => expect(stored('a')).toMatchObject({ status: 'pending' }))
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull()
    await waitFor(() => expect(row('a')).not.toHaveTextContent('Approved'))
  })

  it('stays when it fails, so staff can try again', async () => {
    await open([friend('a', 1, 2)])
    press('1')
    const undo = await screen.findByRole('button', { name: 'Undo (1)' })
    db.update.mockRejectedValueOnce(new Error('down'))
    fireEvent.click(undo)
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Undo failed. Try again.'))
    click('Undo (1)')
    await waitFor(() => expect(stored('a')).toMatchObject({ status: 'pending' }))
  })
})

const bar = () => screen.getByRole('toolbar', { name: /bulk actions/i })
const tickAll = () => fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
async function bulk(action: 'Approve' | 'Decline' | 'Merge') {
  fireEvent.click(within(bar()).getByRole('button', { name: action }))
  if (action === 'Merge') return
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: action }))
}

describe('several at once', () => {
  const pair = () => [friend('a', 1, 2), friend('b', 2, 3)]
  const all = async (rows: Array<ReturnType<typeof request>>) => {
    const page = await open(rows, '/?list=all')
    click('Select')
    tickAll()
    return page
  }

  it('has no boxes until staff select, and no bar until one is ticked', async () => {
    await open(pair())
    expect(screen.queryByRole('checkbox')).toBeNull()
    click('Select')
    expect(screen.queryByRole('toolbar', { name: /bulk actions/i })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Pilar Birdsong' }))
    expect(within(bar()).getByText('1 selected')).toBeInTheDocument()
    expect(openRow()).toBe('a')
    click('Stop selecting')
    expect(screen.queryByRole('toolbar', { name: /bulk actions/i })).toBeNull()
  })

  it('is asked first, and one Undo takes all of them back', async () => {
    await all(pair())
    await bulk('Decline')
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Requests updated'))
    expect(saved().map(([, body]) => body)).toEqual([
      { status: 'declined', staff_touched: true },
      { status: 'declined', staff_touched: true },
    ])
    click('Undo (1)')
    await waitFor(() =>
      expect(['a', 'b'].map((id) => stored(id)?.['status'])).toEqual(['pending', 'pending'])
    )
  })

  it('passes over a request that is so already', async () => {
    await all([friend('a', 1, 2, { status: 'resolved' }), friend('b', 2, 3)])
    await bulk('Approve')
    await waitFor(() =>
      expect(saved()).toEqual([['b', { status: 'resolved', staff_touched: true }]])
    )
  })

  it('leaves out one that names nobody or neither age, says so, and keeps it ticked', async () => {
    await all([
      friend('a', 1, 2),
      age('neither'),
      request(3, { id: 'nobody', requested_person_name: 'Zo' }),
    ])
    fireEvent.click(within(bar()).getByRole('button', { name: 'Approve' }))
    const box = await screen.findByRole('dialog')
    expect(box).toHaveTextContent('Approve 1 request?')
    expect(box).toHaveTextContent(
      'Left as they are: 2 requests name nobody yet, or neither older nor younger kids.'
    )
    fireEvent.click(within(box).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(saved().map(([id]) => id)).toEqual(['a']))
    await waitFor(() => expect(within(bar()).getByText('2 selected')).toBeInTheDocument())
  })

  it('approves nothing when none of them can be', async () => {
    await all([age('neither')])
    fireEvent.click(within(bar()).getByRole('button', { name: 'Approve' }))
    expect(toasts.error).toHaveBeenCalledWith(
      expect.stringMatching(/^Nothing approved: 1 request names nobody yet/)
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ticks on Pending only what waits and can be seen', async () => {
    await open([
      friend('a', 1, 2),
      friend('b', 2, 3),
      friend('c', 3, 1),
      friend('note', 1, 3, { source_field: 'bunking_notes', source_fields: null }),
    ])
    press('1')
    await waitFor(() => expect(row('c')).toHaveTextContent('Approved'))
    click(/^Notes/)
    click('Select')
    tickAll()
    expect(within(bar()).getByText('2 selected')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeChecked()
    await bulk('Decline')
    await waitFor(() => expect(saved().slice(1)).toHaveLength(2))
    expect(
      saved()
        .slice(1)
        .map(([id]) => id)
        .toSorted()
    ).toEqual(['a', 'b'])
  })

  it('offers Merge for one camper only', async () => {
    await all([friend('a', 1, 2), friend('b', 1, 3), friend('c', 2, 3)])
    expect(within(bar()).queryByRole('button', { name: 'Merge' })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Quiana Voss' }))
    await bulk('Merge')
    expect(screen.getByText('Merge window')).toBeInTheDocument()
  })

  it('names what failed, shows what was saved, keeps the failed one ticked and undoes only the saved', async () => {
    await all(pair())
    db.update.mockImplementation((id, body) =>
      id === 'b' ? Promise.reject(new Error('down')) : save(id, body)
    )
    await bulk('Approve')
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith('1 of 2 requests not updated: Quiana Voss.')
    )
    expect(toasts.success).not.toHaveBeenCalled()
    await waitFor(() => expect(row('a')).toHaveTextContent('Approved'))
    expect(screen.getByRole('checkbox', { name: 'Select Quiana Voss' })).toBeChecked()
    db.update.mockReset().mockImplementation(save)
    click('Undo (1)')
    await waitFor(() =>
      expect(saved()).toEqual([
        ['a', { status: 'pending', staff_touched: true, metadata: { status_put_back: '' } }],
      ])
    )
  })

  it('closes its question with Escape and saves nothing', async () => {
    await all(pair())
    fireEvent.click(within(bar()).getByRole('button', { name: 'Decline' }))
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(db.update).not.toHaveBeenCalled()
  })

  it('keeps room under the list as soon as staff select, so a tick moves nothing', async () => {
    await open(pair())
    click('Select')
    const room = () => document.querySelectorAll('.pb-20').length
    expect(room()).toBe(1)
    tickAll()
    expect(room()).toBe(1)
  })
})

describe('a save that ends after staff opened another session', () => {
  let finish: Array<(error?: Error) => void>
  const there = () => friend('there', 2, 3, { session_id: THERE })
  /** A bulk step in this session that hangs, then the other one with its request ticked. */
  const leaveDuring = async (action: 'Approve' | 'Decline') => {
    finish = []
    const { goTo } = await open([friend('here', 1, 2), age('neither'), there()], '/?list=all')
    db.tables['attendees']?.push(
      ...(tables([camper(2, 'Quiana Voss', { session_cm_id: THERE })], []).attendees as Row[])
    )
    db.update.mockImplementation(
      (id, body) =>
        new Promise((resolve, reject) =>
          finish.push((error) => (error ? reject(error) : resolve(save(id, body))))
        )
    )
    click('Select')
    tickAll()
    await bulk(action)
    await waitFor(() => expect(finish.length).toBeGreaterThan(0))
    goTo(THERE)
    await waitFor(() => expect(row('there')).toBeDefined())
    click('Select')
    tickAll()
    expect(within(bar()).getByText('1 selected')).toBeInTheDocument()
  }

  it('saves a camper picked just before, and opens nothing there', async () => {
    const { goTo } = await open([request(1, { id: 'a', requested_person_name: 'Bianca' }), there()])
    press('1')
    goTo(THERE)
    await waitFor(() => expect(row('there')).toBeDefined())
    await waitFor(() => expect(stored('a')).toMatchObject({ requestee_id: 3, status: 'resolved' }))
    expect(openRow()).toBe('there')
  })

  it('unticks nothing there, and says whose request failed', async () => {
    await leaveDuring('Approve')
    await act(async () => finish[0]?.(new Error('down')))
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith('1 of 1 requests not updated: Pilar Birdsong.')
    )
    expect(within(bar()).getByText('1 selected')).toBeInTheDocument()
  })

  it('leaves both steps to undo when one more was started there', async () => {
    await leaveDuring('Approve')
    await bulk('Decline')
    await waitFor(() => expect(finish).toHaveLength(2))
    await act(async () => finish.forEach((done) => done()))
    expect(await screen.findByRole('button', { name: 'Undo (2)' })).toBeInTheDocument()
  })

  it('keeps what is ticked there when a merge ends', async () => {
    const { goTo } = await open([friend('a', 1, 2), friend('b', 1, 3), there()], '/?list=all')
    click('Select')
    tickAll()
    await bulk('Merge')
    goTo(THERE)
    await waitFor(() => expect(row('there')).toBeDefined())
    click('Select')
    tickAll()
    act(() => merge.done())
    expect(within(bar()).getByText('1 selected')).toBeInTheDocument()
  })
})

/**
 * The nightly job declined it because its camper changed session. It comes back by itself if the camper does, so staff
 * turning it down, or undoing that, has to reach the note that says so.
 */
describe('a request set aside because its camper changed session', () => {
  const NOTE = { status: 'resolved', disposition_reason: 'exact_match' }
  const aside = (more: object = {}) =>
    friend('aside', 1, 2, {
      status: 'declined',
      disposition_reason: 'session_mismatch',
      metadata: { before_session_move: NOTE },
      ...more,
    })
  const declined = () => friend('declined', 2, 3, { status: 'declined', disposition_reason: '' })
  /** As the server does it: a staff save takes the note off (releaseOnStaffSave). */
  const release = (id: string, body: Row) => {
    const { before_session_move: noted, ...rest } = (stored(id)?.['metadata'] ?? {}) as Row
    return save(id, {
      ...body,
      ...(noted !== undefined && { metadata: rest, disposition_reason: '' }),
    })
  }
  const openAside = async (rows: Array<ReturnType<typeof request>>) => {
    const page = await open(rows, '/?list=all&open=aside')
    db.update.mockImplementation(release)
    return page
  }

  it('is reached by a Decline of several, which passes over one staff declined', async () => {
    await openAside([aside(), declined()])
    click('Select')
    tickAll()
    await bulk('Decline')
    await waitFor(() => expect(saved().map(([id]) => id)).toEqual(['aside']))
  })

  it('is so too when the connection was gone for a while', async () => {
    const { goTo } = await openAside([aside(), declined(), friend('here', 3, 1)])
    onlineManager.setOnline(false)
    click('Select')
    tickAll()
    await bulk('Decline')
    goTo(THERE)
    await act(async () => onlineManager.setOnline(true))
    await waitFor(() =>
      expect(
        saved()
          .map(([id]) => id)
          .toSorted()
      ).toEqual(['aside', 'here'])
    )
  })

  it('leaves alone a live request that only got the note from one merged into it', async () => {
    await openAside([aside({ status: 'resolved' }), friend('waits', 2, 3)])
    click('Select')
    tickAll()
    await bulk('Approve')
    await waitFor(() => expect(saved().map(([id]) => id)).toEqual(['waits']))
  })

  it.each([
    ['1', 'resolved'],
    ['d', 'declined'],
  ])('is set aside again by Undo after %s', async (key, status) => {
    await openAside([aside()])
    press(key)
    await waitFor(() =>
      expect([stored('aside')?.['status'], stored('aside')?.['metadata']]).toEqual([status, {}])
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Undo (1)' }))
    await waitFor(() =>
      expect(stored('aside')).toMatchObject({
        status: 'declined',
        disposition_reason: 'session_mismatch',
        staff_touched: false,
        metadata: { before_session_move: NOTE },
      })
    )
  })

  it('keeps what else was noted on it since', async () => {
    await openAside([aside()])
    press('1')
    await waitFor(() => expect(stored('aside')?.['metadata']).toEqual({}))
    Object.assign(stored('aside') ?? {}, { metadata: { merged_from: ['another'] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Undo (1)' }))
    await waitFor(() =>
      expect(stored('aside')).toMatchObject({
        metadata: { merged_from: ['another'], before_session_move: NOTE },
      })
    )
  })
})
