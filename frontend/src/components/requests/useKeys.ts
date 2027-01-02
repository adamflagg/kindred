import { useEffect, useRef } from 'react'

import { hasOpenModal } from '../../kit/modalStack'

/** Staff are typing, or something stands over the page: a key belongs to that, not to the list. */
export function keyIsTaken(e: KeyboardEvent): boolean {
  const at = e.target instanceof HTMLElement ? e.target : null
  return (
    e.defaultPrevented ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    (at !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName)) ||
    hasOpenModal() ||
    document.querySelector('[role=dialog],[role=listbox]') !== null
  )
}

/** One key, one answer, for whatever request is open. Keys are written as `KeyboardEvent.key` in small letters. */
export function useKeys(keys: Readonly<Record<string, (() => void) | undefined>>) {
  const latest = useRef(keys)
  useEffect(() => {
    latest.current = keys
  })
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      // Held down it would answer one request after the other.
      if (e.repeat || keyIsTaken(e)) return
      const run = latest.current[e.key.toLowerCase()]
      if (!run) return
      e.preventDefault()
      run()
    }
    document.addEventListener('keydown', press)
    return () => document.removeEventListener('keydown', press)
  }, [])
}
