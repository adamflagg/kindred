import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

import type { Kind } from '../../components/requests/model'

export type ListName = 'pending' | 'all'

/** What the page shows: the list, the search and the open row. All three are in the address. */
export interface Place {
  readonly list: ListName
  readonly find: string
  /** A request's id, or `c` and a camper's number; '' = the first row. */
  readonly open: string
}
/** What staff last narrowed a session's lists to, kept in the browser. */
export interface Filters {
  readonly kind: Kind | ''
  readonly statuses: readonly string[]
  readonly types: readonly string[]
  readonly sources: readonly string[]
}

const NO_FILTERS: Filters = { kind: '', statuses: [], types: [], sources: [] }
const MIRROR_MS = 250

function remembered(key: string): { list: ListName; filters: Filters } {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as {
      list?: ListName
      filters?: Partial<Filters>
    } | null
    return {
      list: kept?.list === 'all' ? 'all' : 'pending',
      filters: { ...NO_FILTERS, ...kept?.filters },
    }
  } catch {
    return { list: 'pending', filters: NO_FILTERS } // unreadable: as if nothing was kept
  }
}

/** Where a link leads, or undefined when the address says nothing. */
function linked(params: URLSearchParams): Place | undefined {
  // The Sessions page's "N review" number leads to exactly what it counted.
  if (params.get('status') === 'pending') return { list: 'pending', find: '', open: '' }
  const [list, find, open] = [params.get('list'), params.get('find'), params.get('open')]
  if (list === null && find === null && open === null) return undefined
  return { list: list === 'all' ? 'all' : 'pending', find: find ?? '', open: open ?? '' }
}
const said = (params: URLSearchParams) =>
  ['status', 'list', 'find', 'open'].map((name) => params.get(name) ?? '').join('\n')

/**
 * The page's place, kept in the address so a reload or a link comes back to it, and the filters, kept for each session
 * and season. The address follows a moment later: walking through a list with the arrow keys doesn't redraw the boards.
 */
export function useRequestPlace(storageKey: string) {
  const [params, setParams] = useSearchParams()
  const arrived = linked(params)
  const [state, setState] = useState(() => {
    const kept = remembered(storageKey)
    const fresh = params.get('status') === 'pending'
    return {
      key: storageKey,
      said: said(params),
      /** Our own addresses that are still on their way: the router brings a new one in as a transition, a render later. */
      wrote: [] as readonly string[],
      place: arrived ?? { list: kept.list, find: '', open: '' },
      filters: fresh ? NO_FILTERS : kept.filters,
    }
  })

  // Corrected while it renders, not in an effect: one frame would show, and save, the last session's under this key.
  let now = state
  const address = said(params)
  const own = state.wrote.indexOf(address)
  if (state.key !== storageKey) {
    const kept = remembered(storageKey)
    // The address may still say what was open in the last one; only new words in it are a link to this one.
    const link = state.said === address || own >= 0 ? undefined : arrived
    now = {
      key: storageKey,
      said: address,
      wrote: state.wrote.slice(own + 1),
      place: link ?? { list: kept.list, find: '', open: '' },
      filters: kept.filters,
    }
  } else if (state.said !== address && own >= 0) {
    now = { ...state, said: address, wrote: state.wrote.slice(own + 1) }
  } else if (state.said !== address) {
    // Somebody followed a link while the page was up. An address that says nothing leaves the page as it is.
    now = {
      ...state,
      said: address,
      wrote: [],
      ...(arrived && { place: arrived }),
      ...(params.get('status') === 'pending' && { filters: NO_FILTERS }),
    }
  }
  if (now !== state) setState(now)

  const { place, filters } = now
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ list: place.list, filters }))
    } catch {
      // Full or blocked: nothing is remembered.
    }
  }, [storageKey, place.list, filters])

  const { list, find, open } = place
  useEffect(() => {
    const page = window.location.pathname
    const timer = setTimeout(() => {
      // Staff went to another page, which React has not drawn yet: writing now would bring them back.
      if (window.location.pathname !== page) return
      const next = new URLSearchParams(params)
      next.delete('status')
      const write = (name: string, value: string) => {
        if (value) next.set(name, value)
        else next.delete(name)
      }
      write('list', list === 'all' ? 'all' : '')
      write('find', find)
      write('open', open)
      if (next.toString() === params.toString()) return
      if (said(next) !== said(params)) setState((s) => ({ ...s, wrote: [...s.wrote, said(next)] }))
      setParams(next, { replace: true })
    }, MIRROR_MS)
    return () => clearTimeout(timer)
  }, [list, find, open, params, setParams])

  const go = useCallback(
    (to: Partial<Place>) => setState((s) => ({ ...s, place: { ...s.place, ...to } })),
    []
  )
  const narrow = useCallback(
    (to: Partial<Filters>) => setState((s) => ({ ...s, filters: { ...s.filters, ...to } })),
    []
  )
  return { place, filters, go, narrow }
}
