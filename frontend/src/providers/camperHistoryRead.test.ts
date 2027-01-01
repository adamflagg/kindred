/**
 * The Bunks tab's last-year history read (kindred#3198).
 *
 * It used to read EVERY prior year of bunk assignments for the session's
 * campers (`person.cm_id = N || …` in chunks of 25, `year < N`,
 * `expand=person,session,bunk`) and then keep only last year's row: 55–65 % of
 * the board's PocketBase time on the #3198 bench. It now reads last year only,
 * by id: last year's person rows first (persons are year-scoped records), then
 * their assignments.
 *
 * What must not move is WHICH row a camper with two at-camp rows last year
 * shows. The old read's plan returned a camper's last-year rows in descending
 * (session, bunk) order and took the first bunked at-camp one; the new read
 * asks PocketBase for that order (`-session,-bunk`) and takes the first.
 */
import { describe, expect, it, vi } from 'vitest'
import { fetchLastYearHistory, type HistoryReadClient } from './camperHistoryRead'

const YEAR = 2026
const LAST = 2025

interface Row {
  id: string
  person: string
  year: number
  expand?: {
    session?: {
      name: string
      session_type: string
      start_date: string
      end_date: string
      cancelled_at?: string
    }
    bunk?: { name: string }
  }
}

const session = (name: string, session_type = 'main') => ({
  name,
  session_type,
  start_date: '2025-06-15',
  end_date: '2025-07-05',
})

interface ReadOptions {
  filter?: string
  sort?: string
  expand?: string
  fields?: string
}

function fakePb(persons: Array<{ id: string; cm_id: number }>, assignments: Row[], fail = false) {
  const calls: Array<{ collection: string; options: ReadOptions }> = []
  const client: HistoryReadClient = {
    collection: (name: string) => ({
      getFullList: vi.fn(async (options: ReadOptions = {}) => {
        calls.push({ collection: name, options })
        if (fail) throw new Error('boom')
        const filter = String(options.filter ?? '')
        if (name === 'persons') {
          const ids = [...filter.matchAll(/cm_id = (\d+)/g)].map((m) => Number(m[1]))
          return persons.filter((p) => ids.includes(p.cm_id))
        }
        if (name === 'bunk_assignments') {
          const ids = [...filter.matchAll(/person = "([^"]+)"/g)].map((m) => m[1])
          return assignments.filter((a) => ids.includes(a.person))
        }
        throw new Error(`unexpected read of ${name}`)
      }),
    }),
  } as unknown as HistoryReadClient
  const of = (name: string) => calls.filter((c) => c.collection === name).map((c) => c.options)
  return { client, calls, of }
}

const EMMA = { id: 'pemma0000000001', cm_id: 1000001 }
const LIAM = { id: 'pliam0000000002', cm_id: 1000002 }

describe('fetchLastYearHistory', () => {
  it('reads nothing for no campers', async () => {
    const { client, calls } = fakePb([], [])
    expect(await fetchLastYearHistory(client, [], YEAR)).toEqual({})
    expect(calls).toEqual([])
  })

  it("reads last year only, by last year's person ids, with no relation filter", async () => {
    const { client, of } = fakePb(
      [EMMA, LIAM],
      [
        {
          id: 'a1',
          person: EMMA.id,
          year: LAST,
          expand: { session: session('Session 2'), bunk: { name: 'G-4' } },
        },
      ]
    )

    await fetchLastYearHistory(client, [1000001, 1000002], YEAR)

    const [personsRead] = of('persons')
    expect(personsRead?.filter).toContain(`year = ${LAST}`)
    expect(personsRead?.filter).toContain('cm_id = 1000001')
    expect(personsRead?.filter).toContain('cm_id = 1000002')
    const [assignmentsRead] = of('bunk_assignments')
    expect(assignmentsRead?.filter).toContain(`year = ${LAST}`)
    expect(assignmentsRead?.filter).toContain(`person = "${EMMA.id}"`)
    expect(assignmentsRead?.filter).toContain(`person = "${LIAM.id}"`)
    for (const { options } of [...of('persons'), ...of('bunk_assignments')].map((options) => ({
      options,
    }))) {
      expect(String(options.filter)).not.toContain('year <')
      expect(String(options.filter)).not.toContain('person.cm_id')
    }
  })

  it("asks for a camper's rows in the order the old read returned them", async () => {
    const { client, of } = fakePb([EMMA], [])

    await fetchLastYearHistory(client, [1000001], YEAR)

    // No assignments read: the camper's person row is found, so one read is made.
    const [assignmentsRead] = of('bunk_assignments')
    expect(assignmentsRead?.sort).toBe('-session,-bunk')
    expect(assignmentsRead?.expand).toBe('session,bunk')
  })

  it('does not take a cabin of a session that was cancelled', async () => {
    const { client } = fakePb(
      [EMMA],
      [
        {
          id: 'a1',
          person: EMMA.id,
          year: LAST,
          expand: {
            session: { ...session('Session 3'), cancelled_at: '2025-04-01 12:00:00.000Z' },
            bunk: { name: 'G-3' },
          },
        },
        {
          id: 'a2',
          person: EMMA.id,
          year: LAST,
          expand: { session: { ...session('Session 2'), cancelled_at: '' }, bunk: { name: 'G-2' } },
        },
      ]
    )
    expect((await fetchLastYearHistory(client, [EMMA.cm_id], YEAR))[EMMA.cm_id]?.bunkName).toBe(
      'G-2'
    )
  })

  it('takes the first bunked at-camp row, skipping other programs and rows with no bunk', async () => {
    const { client } = fakePb(
      [EMMA],
      [
        {
          id: 'a1',
          person: EMMA.id,
          year: LAST,
          expand: { session: session('Quest A', 'quest'), bunk: { name: 'Q-1' } },
        },
        { id: 'a2', person: EMMA.id, year: LAST, expand: { session: session('Session 3') } },
        {
          id: 'a3',
          person: EMMA.id,
          year: LAST,
          expand: { session: session('Session 3'), bunk: { name: '' } },
        },
        {
          id: 'a4',
          person: EMMA.id,
          year: LAST,
          expand: { session: session('Session 2'), bunk: { name: 'G-4' } },
        },
        {
          id: 'a5',
          person: EMMA.id,
          year: LAST,
          expand: { session: session('Session 1'), bunk: { name: 'G-2' } },
        },
      ]
    )

    const history = await fetchLastYearHistory(client, [1000001], YEAR)

    expect(history).toEqual({
      1000001: {
        year: LAST,
        sessionName: 'Session 2',
        sessionType: 'main',
        bunkName: 'G-4',
        startDate: '2025-06-15',
        endDate: '2025-07-05',
      },
    })
  })

  it('gives null to a camper with no row last year or no person row last year', async () => {
    const { client, of } = fakePb([EMMA], [])

    const history = await fetchLastYearHistory(client, [1000001, 1000099], YEAR)

    expect(history).toEqual({ 1000001: null, 1000099: null })
    expect(of('bunk_assignments')).toHaveLength(1)
  })

  it('reads no assignments when no camper was here last year', async () => {
    const { client, of } = fakePb([], [])

    expect(await fetchLastYearHistory(client, [1000099], YEAR)).toEqual({ 1000099: null })
    expect(of('bunk_assignments')).toEqual([])
  })

  it('reads a big session in chunks that stay under the filter limit', async () => {
    const people = Array.from({ length: 250 }, (_, n) => ({
      id: `p${String(n).padStart(14, '0')}`,
      cm_id: 2000000 + n,
    }))
    const { client, calls } = fakePb(people, [])

    await fetchLastYearHistory(
      client,
      people.map((p) => p.cm_id),
      YEAR
    )

    expect(calls.filter((c) => c.collection === 'persons').length).toBeGreaterThanOrEqual(3)
    expect(calls.filter((c) => c.collection === 'bunk_assignments').length).toBeGreaterThanOrEqual(
      3
    )
    for (const { options } of calls) {
      expect(String(options.filter).length).toBeLessThanOrEqual(3500) // PocketBase's MaxFilterLength
    }
  })

  it('fails when a read fails, never "nobody was here last year"', async () => {
    const { client } = fakePb([EMMA], [], true)

    await expect(fetchLastYearHistory(client, [1000001, 1000002], YEAR)).rejects.toThrow('boom')
  })
})
