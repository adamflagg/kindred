/** The page's place follows into the address a moment later, under the app's own router: a new address comes as a transition. */
import type { ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { BrowserRouter, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useRequestPlace } from './useRequestPlace'

const wrapper = ({ children }: { children: ReactNode }) => <BrowserRouter>{children}</BrowserRouter>
/** What was open in every render since it was last emptied. */
let drawn: string[]
const show = () =>
  renderHook(
    () => {
      const page = useRequestPlace('requests')
      drawn.push(page.place.open)
      return { ...page, navigate: useNavigate() }
    },
    { wrapper }
  ).result
const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

beforeEach(() => {
  window.history.replaceState(null, '', '/requests?open=a')
  drawn = []
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

describe('the address', () => {
  it('follows the open row, which never falls back to the one before', () => {
    const page = show()
    act(() => page.current.go({ open: 'b' }))
    drawn = []
    later(300)
    expect(window.location.search).toBe('?open=b')
    expect(new Set(drawn)).toEqual(new Set(['b']))
  })

  it('still opens what a link names', () => {
    const page = show()
    act(() => page.current.go({ open: 'b' }))
    later(300)
    act(() => void page.current.navigate('/requests?open=a'))
    expect(page.current.place.open).toBe('a')
  })

  it('is left alone once staff went to another page', () => {
    const page = show()
    act(() => page.current.go({ open: 'b' }))
    act(() => {
      void page.current.navigate('/bunks')
      vi.advanceTimersByTime(300) // the timer ends before React has drawn the other page
    })
    later(300)
    expect(window.location.pathname).toBe('/bunks')
  })
})
