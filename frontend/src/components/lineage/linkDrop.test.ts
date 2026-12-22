import { describe, expect, it } from 'vitest'
import { session, unlinked } from '../../test/explorerSession'
import { dragWords, mayDrag, takesLink } from './linkDrop'

const s = unlinked(2027, 9100016, { name: 'Session F' })
const before = session(2026, 9100006, { name: 'Session F' })

describe('mayDrag', () => {
  it('takes any session of the right page that is no marker, linked or not', () => {
    expect(mayDrag(s, 2027)).toBe(true)
    expect(mayDrag(session(2027, 9100001), 2027)).toBe(true)
    expect(mayDrag(before, 2027)).toBe(false)
    expect(mayDrag(session(2027, 9100008, { marker: 'placeholder', state: 'marker' }), 2027)).toBe(
      false
    )
  })
})

describe('takesLink', () => {
  it('is a session of the season before', () => {
    expect(takesLink(before, s)).toBe(true)
    expect(takesLink(session(2025, 9100006), s)).toBe(false)
    expect(takesLink(session(2027, 9100001), s)).toBe(false)
  })

  it('is never a marker, itself, or its only current link', () => {
    expect(takesLink(session(2026, 9100008, { marker: 'duplicate', state: 'marker' }), s)).toBe(
      false
    )
    expect(takesLink(s, s)).toBe(false)
    const linked = session(2027, 9100016, { prev: [before.id] })
    expect(takesLink(before, linked)).toBe(false)
    expect(takesLink(session(2026, 9100001), linked)).toBe(true)
  })

  it('is one of several current links: the drop leaves only that one', () => {
    const merged = session(2027, 9100016, { prev: [before.id, '2026:9100001'] })
    expect(takesLink(before, merged)).toBe(true)
  })
})

describe('dragWords', () => {
  it('says what to do, and over a card what a drop does', () => {
    expect(dragWords(s, null)).toBe('2027, 5 nights. Drop on the 2026 session it continues')
    expect(dragWords(s, before)).toBe('Link to Session F (2026)')
    expect(dragWords({ ...s, nights: null }, null)).toBe(
      '2027. Drop on the 2026 session it continues'
    )
  })
})
