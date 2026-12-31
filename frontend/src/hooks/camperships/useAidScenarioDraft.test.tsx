/** The sandbox's work (§S5 F, A, B, G): typing prices and records nothing; a release records; writes run in order. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  scenarioDraft,
  workspace,
} from '../../components/camperships/season/scenarios/scenarioFixtures'
import { AidWriteError } from '../../services/camperships/aidApi'
import { queryKeys } from '../../utils/queryKeys'
import { useAidScenarioDraft } from './useAidScenarioDraft'

const calls: Array<[string, unknown]> = []
const save = vi.fn()
const load = vi.fn()
const keep = vi.fn()
const freeze = vi.fn()
vi.mock('../../services/camperships/aidApi', async (original) => ({
  ...(await original<object>()),
  saveAidScenarioDraft: (_f: unknown, _y: number, body: unknown) => {
    calls.push(['save', body])
    return save(body)
  },
  loadAidScenarioDraft: (_f: unknown, _y: number, body: unknown) => {
    calls.push(['load', body])
    return load(body)
  },
  keepAidScenario: (_f: unknown, _y: number, body: unknown) => {
    calls.push(['keep', body])
    return keep(body)
  },
  freezeAidScenarioSeason: () => {
    calls.push(['freeze', null])
    return freeze()
  },
}))
const toastError = vi.fn<(words: string) => void>()
vi.mock('../../kit/toast', () => ({ toast: { error: (words: string) => toastError(words) } }))
vi.mock('../useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
const auth = vi.hoisted((): { authStore: { record: { id: string } | null } } => ({
  authStore: { record: { id: 'emma' } },
}))
vi.mock('../../lib/pocketbase', () => ({ pb: auth }))
let year = 2027
vi.mock('../useCurrentYear', () => ({ useYear: () => year }))

const WS = workspace({ draft: scenarioDraft({ from_code: 'B' }) })

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

function setup(ws = WS, client = newClient()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useAidScenarioDraft(ws), { wrapper })
}

beforeEach(() => {
  calls.length = 0
  year = 2027
  auth.authStore.record = { id: 'emma' }
  for (const mock of [save, load, keep, freeze, toastError]) mock.mockReset()
  save.mockImplementation((body: { document: unknown }) =>
    Promise.resolve(scenarioDraft({ document: body.document as never }))
  )
  load.mockResolvedValue(scenarioDraft())
  keep.mockResolvedValue({})
  freeze.mockResolvedValue(WS.snapshot)
})

describe('useAidScenarioDraft', () => {
  it('prices the typed document 300 ms after the typing stops, recording nothing', async () => {
    vi.useFakeTimers()
    const { result } = setup()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    act(() => result.current.type('awards.minimum', '125'))
    expect(result.current.edits.get('awards.minimum')).toBe('125')
    expect(result.current.pricedDocument?.awards.minimum).not.toBe('125')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(result.current.pricedDocument?.awards.minimum).toBe('125')
    expect(calls).toEqual([])
    vi.useRealTimers()
  })

  it('sends nothing before any applications are held, and keeps the typing (§S5 M; disagreement 17)', async () => {
    const { result } = setup(workspace({ snapshot: null }))
    act(() => result.current.type('awards.minimum', '125'))
    let landed = false
    await act(async () => {
      landed = await result.current.release()
    })
    expect([landed, calls]).toEqual([true, []]) // nothing to record yet, so nothing refused either
    expect(result.current.edits.get('awards.minimum')).toBe('125')
  })

  it('neither prices nor records a bad figure', async () => {
    const { result } = setup()
    act(() => result.current.type('awards.minimum', 'abc'))
    await act(async () => {
      await result.current.release()
    })
    expect(calls).toEqual([])
    expect(result.current.edits.get('awards.minimum')).toBe('abc')
  })

  it('keeps a good tier box typed while another tier box is bad, and records both once it is fixed', async () => {
    const { result } = setup()
    act(() => result.current.type('tiers.count', ''))
    act(() => result.current.type('tiers.width', '12345'))
    await act(async () => {
      await result.current.release()
    })
    expect(calls).toEqual([]) // nothing could be applied, so nothing is recorded
    expect([...result.current.edits]).toEqual([
      ['tiers.count', ''],
      ['tiers.width', '12345'],
    ])
    act(() => result.current.type('awards.minimum', '125'))
    await act(async () => {
      await result.current.release() // the minimum is recorded; the width still waits
    })
    expect([...result.current.edits.keys()]).toEqual(['tiers.count', 'tiers.width'])
    act(() => result.current.type('tiers.count', '2'))
    await act(async () => {
      await result.current.release()
    })
    expect(
      (calls.at(-1)?.[1] as { document: { tiers: { bands: unknown } } }).document.tiers.bands
    ).toEqual([
      { lower: '0', upper: '12345' },
      { lower: '12346', upper: null },
    ])
    expect(result.current.edits.size).toBe(0)
  })

  it('records one release with the typed document and drops the edits it recorded', async () => {
    const { result } = setup()
    act(() => result.current.type('awards.minimum', '125'))
    await act(async () => {
      await result.current.release()
    })
    expect(calls.map(([name]) => name)).toEqual(['save'])
    expect(
      (calls[0]?.[1] as { document: { awards: { minimum: string } } }).document.awards.minimum
    ).toBe('125')
    expect(result.current.edits.size).toBe(0)
    await act(async () => {
      await result.current.release() // nothing typed: nothing recorded
    })
    expect(calls).toHaveLength(1)
  })

  it('keeps the typing and says the server’s words when a release is refused (Review Focus 1)', async () => {
    save.mockRejectedValueOnce(
      new AidWriteError(
        'Update Applications first: every scenario is priced on the applications held',
        422
      )
    )
    const { result } = setup()
    act(() => result.current.type('award_tables.general.tiers.1.r1_pct', '85'))
    let landed = true
    await act(async () => {
      landed = await result.current.release()
    })
    expect(landed).toBe(false)
    expect(result.current.error).toBe(
      'Update Applications first: every scenario is priced on the applications held'
    )
    expect(result.current.edits.get('award_tables.general.tiers.1.r1_pct')).toBe('85')
    act(() => result.current.type('award_tables.general.tiers.1.r1_pct', '86')) // the next action clears it
    expect(result.current.error).toBeNull()
  })

  it('says in plain words that the dashboard gave no answer, not the browser’s "Failed to fetch"', async () => {
    save.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { result } = setup()
    act(() => result.current.type('awards.minimum', '125'))
    await act(async () => {
      await result.current.release()
    })
    expect(result.current.error).toBe("The dashboard couldn't be reached")
    expect(result.current.edits.get('awards.minimum')).toBe('125')
  })

  /** A save the server has not answered yet, refused when the test says so. */
  const slowRefusal = () => {
    const { promise, reject } = Promise.withResolvers<never>()
    save.mockReturnValueOnce(promise)
    return () => reject(new AidWriteError('Your draft changed in another window.', 409))
  }

  it('says a save failed after the season was switched, and shows the typing again on return', async () => {
    const client = newClient()
    const refuse = slowRefusal()
    const left = setup(WS, client)
    act(() => left.result.current.type('awards.minimum', '125'))
    let saving: Promise<boolean> = Promise.resolve(true)
    act(() => {
      saving = left.result.current.release()
    })
    left.unmount()
    year = 2026
    const other = setup(workspace({ year: 2026 }), client)
    await act(async () => {
      refuse()
      await saving
    })
    expect(toastError.mock.calls).toEqual([
      [
        "Your change in 2027's Scenarios wasn't saved: Your draft changed in another window. Open 2027 again to find it as you typed it.",
      ],
    ])
    expect(other.result.current.edits.size).toBe(0) // never in another season's draft
    expect(other.result.current.error).toBeNull()
    other.unmount()

    year = 2027
    const back = setup(WS, client)
    expect([...back.result.current.edits]).toEqual([['awards.minimum', '125']])
    expect(back.result.current.error).toBe('Your draft changed in another window.')
    await act(async () => {
      await back.result.current.release()
    })
    expect(back.result.current.edits.size).toBe(0)
    back.unmount()
    expect(setup(WS, client).result.current.edits.size).toBe(0) // shown again once, not for ever
  })

  it('hands the typing back when the save fails after the season was already opened again', async () => {
    const client = newClient()
    const refuse = slowRefusal()
    const left = setup(WS, client)
    act(() => left.result.current.type('awards.minimum', '125'))
    act(() => left.result.current.type('tiers.width', '9000'))
    let saving: Promise<boolean> = Promise.resolve(true)
    act(() => {
      saving = left.result.current.release()
    })
    left.unmount()
    const back = setup(WS, client)
    act(() => back.result.current.type('tiers.width', '8000'))
    await act(async () => {
      refuse()
      await saving
    })
    await waitFor(() => expect(back.result.current.error).not.toBeNull())
    expect(new Map(back.result.current.edits)).toEqual(
      new Map([
        ['awards.minimum', '125'],
        ['tiers.width', '8000'], // typed since: the newer one stands
      ])
    )
    expect(back.result.current.error).toBe('Your draft changed in another window.')
    expect(toastError).not.toHaveBeenCalled() // said on the page itself
  })

  it('says nothing once a discard asked before the season was switched has landed after the failed save', async () => {
    const client = newClient()
    const refuse = slowRefusal()
    const left = setup(WS, client)
    act(() => left.result.current.type('awards.minimum', '125'))
    let discarding: Promise<boolean> = Promise.resolve(false)
    act(() => {
      void left.result.current.release()
      discarding = left.result.current.discard()
    })
    left.unmount()
    await act(async () => {
      refuse()
      await discarding
    })
    expect(calls.map(([name]) => name)).toEqual(['save', 'load'])
    expect(toastError).not.toHaveBeenCalled()
    expect(setup(WS, client).result.current.edits.size).toBe(0) // the discarded figure stays discarded
  })

  it('says a save failed even when the keep asked after it has landed', async () => {
    const client = newClient()
    const refuse = slowRefusal()
    const left = setup(WS, client)
    act(() => left.result.current.type('awards.minimum', '125'))
    let keeping: Promise<string | null> = Promise.resolve(null)
    act(() => {
      void left.result.current.release()
      keeping = left.result.current.keep('Higher minimum')
    })
    left.unmount()
    await act(async () => {
      refuse()
      await keeping
    })
    expect(toastError).toHaveBeenCalledTimes(1)
    expect([...setup(WS, client).result.current.edits]).toEqual([['awards.minimum', '125']])
  })

  it('never puts an old figure back over a newer one saved since the season was opened again', async () => {
    const client = newClient()
    const refuse = slowRefusal()
    const left = setup(WS, client)
    act(() => left.result.current.type('awards.minimum', '125'))
    let saving: Promise<boolean> = Promise.resolve(true)
    act(() => {
      saving = left.result.current.release()
    })
    left.unmount()
    const back = setup(WS, client)
    act(() => back.result.current.type('awards.minimum', '200'))
    await act(async () => {
      await back.result.current.release()
    })
    expect(back.result.current.edits.size).toBe(0)
    await act(async () => {
      refuse()
      await saving
    })
    // The refusal has reached the open sandbox (it took it off the shelf), and had nothing left to give back.
    await waitFor(() => expect(client.getQueryData(queryKeys.aidScenarioUnsaved(2027))).toBeNull())
    expect(back.result.current.edits.size).toBe(0)
    expect(back.result.current.error).toBeNull()
  })

  it.each([
    ['signed out', null],
    ['somebody else signed in', { id: 'liam' }],
  ])('leaves nothing behind when the save fails after %s', async (_when, record) => {
    const client = newClient()
    const refuse = slowRefusal()
    const left = setup(WS, client)
    act(() => left.result.current.type('awards.minimum', '125'))
    let saving: Promise<boolean> = Promise.resolve(true)
    act(() => {
      saving = left.result.current.release()
    })
    left.unmount()
    auth.authStore.record = record
    client.clear()
    await act(async () => {
      refuse()
      await saving
    })
    expect(toastError).not.toHaveBeenCalled()
    expect(setup(WS, client).result.current.edits.size).toBe(0)
  })

  it('says nothing more when the save lands after the season was switched', async () => {
    const client = newClient()
    const left = setup(WS, client)
    act(() => left.result.current.type('awards.minimum', '125'))
    let saving: Promise<boolean> = Promise.resolve(true)
    act(() => {
      saving = left.result.current.release()
    })
    left.unmount()
    await act(async () => {
      await saving
    })
    expect(toastError).not.toHaveBeenCalled()
    expect(setup(WS, client).result.current.edits.size).toBe(0)
  })

  it('runs writes in the order asked: a load waits for the release before it', async () => {
    const { result } = setup()
    act(() => result.current.type('awards.minimum', '125'))
    await act(async () => {
      void result.current.release()
      await result.current.load({ option: 'A' })
    })
    expect(calls.map(([name, body]) => [name, name === 'load' ? body : null])).toEqual([
      ['save', null],
      ['load', { option: 'A' }],
    ])
  })

  it('does not start a load until a slow release has landed', async () => {
    let finish: (value: unknown) => void = () => undefined
    save.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const { result } = setup()
    act(() => result.current.type('awards.minimum', '125'))
    let loading: Promise<boolean> = Promise.resolve(false)
    await act(async () => {
      void result.current.release()
      loading = result.current.load({ option: 'A' })
      await Promise.resolve()
    })
    expect(calls.map(([name]) => name)).toEqual(['save']) // the load is still waiting its turn
    await act(async () => {
      finish(scenarioDraft())
      await loading
    })
    expect(calls.map(([name]) => name)).toEqual(['save', 'load'])
  })

  it('discards by loading the source again: a kept option, or a built-in start', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.discard()
    })
    const fromRules = setup(workspace({ draft: scenarioDraft({ from_code: 'rules' }) }))
    await act(async () => {
      await fromRules.result.current.discard()
    })
    expect(calls).toEqual([
      ['load', { option: 'B' }],
      ['load', { start: 'rules' }],
    ])
  })

  it('keeps with the name given, and says when nothing new arrived', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.keep('Higher minimum')
      await result.current.update()
    })
    expect(calls).toEqual([
      ['keep', { name: 'Higher minimum' }],
      ['freeze', null],
    ])
    expect(result.current.nothingNew).toBe(true)
  })

  it('resolves a keep to the new code, and to null when it is refused (§S5 B)', async () => {
    keep.mockResolvedValueOnce({ code: 'C' })
    const { result } = setup()
    const codes: Array<string | null> = []
    await act(async () => {
      codes.push(await result.current.keep('Higher minimum'))
    })
    keep.mockRejectedValueOnce(
      new AidWriteError('Your draft is the same as C: there is nothing new to keep', 409)
    )
    await act(async () => {
      codes.push(await result.current.keep('Again'))
    })
    expect(codes).toEqual(['C', null])
    expect(result.current.error).toBe('Your draft is the same as C: there is nothing new to keep')
  })

  it('refuses a fitted document once the draft has moved on', async () => {
    const { result } = setup()
    let landed = true
    await act(async () => {
      landed = await result.current.adopt(WS.draft!.document, 'trail0000000099')
    })
    expect(landed).toBe(false)
    expect(result.current.error).toBe('Your draft changed since: fit again.')
    expect(calls).toEqual([])
  })

  it('sends the rules version the screen opened with on a release and on Use It (A11b; F6)', async () => {
    const ws = workspace({
      pricing_version: 3,
      draft: scenarioDraft({ trail_id: 'trail0000000001' }),
    })
    const { result } = setup(ws)
    act(() => result.current.type('awards.minimum', '125'))
    await act(async () => {
      await result.current.release()
    })
    await act(async () => {
      await result.current.adopt(ws.draft!.document, 'trail0000000001')
    })
    expect(calls.map(([, body]) => (body as { opened_version?: number }).opened_version)).toEqual([
      3, 3,
    ])
  })
})
