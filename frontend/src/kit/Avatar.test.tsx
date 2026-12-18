import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Avatar, AvatarMini, InitialTile, type InitialTileSize } from './Avatar'

const classSet = (el: Element) =>
  new Set((el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean))
const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

describe('Avatar', () => {
  it('user: draws the initial in a round tone box sized by inline style', () => {
    render(
      <Avatar
        variant="user"
        src=""
        alt=""
        fallback="O"
        toneClass="bg-sky-100"
        size={22}
        testId="u"
      />
    )
    const el = screen.getByTestId('u')
    expect(el.tagName).toBe('SPAN')
    expect(el.style.width).toBe('22px')
    expect(el.style.height).toBe('22px')
    expect(el.style.fontSize).toBe('9px')
    const cls = classSet(el)
    for (const c of 'flex flex-shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold bg-sky-100'.split(
      ' '
    )) {
      expect(cls.has(c)).toBe(true)
    }
    expect(el.textContent).toBe('O')
  })

  it('user: draws the photo without the tone, and falls back to the initial when it fails', () => {
    render(
      <Avatar variant="user" src="/a.png" alt="" fallback="O" toneClass="bg-sky-100" testId="u" />
    )
    const el = screen.getByTestId('u')
    const img = el.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('alt')).toBe('')
    expect(classSet(img)).toEqual(set('h-full w-full object-cover'))
    expect(classSet(el).has('bg-sky-100')).toBe(false)
    expect(el.style.width).toBe('28px')
    fireEvent.error(img)
    expect(el.querySelector('img')).toBeNull()
    expect(el.textContent).toBe('O')
    expect(classSet(el).has('bg-sky-100')).toBe(true)
  })

  it('navBar: white frame with the fallback icon, no error fallback', () => {
    const { container, rerender } = render(
      <Avatar variant="navBar" src="" alt="Emma" fallback={<i data-testid="ic" />} />
    )
    const el = container.firstElementChild as HTMLElement
    expect(el.tagName).toBe('DIV')
    expect(classSet(el)).toEqual(
      set(
        'flex h-8 w-8 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/30 bg-white/20'
      )
    )
    expect(screen.getByTestId('ic')).toBeTruthy()
    rerender(<Avatar variant="navBar" src="/a.png" alt="Emma" fallback={<i />} />)
    const img = container.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('alt')).toBe('Emma')
    fireEvent.error(img)
    expect(container.querySelector('img')).not.toBeNull()
  })

  it('navMenu: primary tint at h-10', () => {
    const { container } = render(<Avatar variant="navMenu" src="" alt="Emma" fallback="x" />)
    expect(classSet(container.firstElementChild as Element)).toEqual(
      set(
        'bg-primary/10 border-primary/20 flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border'
      )
    )
  })

  const TILES: Array<[InitialTileSize, string, string]> = [
    [
      'hero',
      'h-20 w-20 rounded-2xl sm:h-24 sm:w-24 bg-sky-500 flex flex-shrink-0 items-center justify-center shadow-lg ring-4 ring-white/20',
      'font-display text-3xl font-bold text-white sm:text-4xl',
    ],
    [
      'panelHero',
      'h-16 w-16 rounded-2xl bg-sky-500 flex flex-shrink-0 items-center justify-center shadow-lg ring-4 ring-white/20',
      'font-display text-2xl font-bold text-white',
    ],
    [
      'panelHead',
      'h-12 w-12 rounded-xl bg-sky-500 flex flex-shrink-0 items-center justify-center shadow-lg ring-2 ring-white/20',
      'font-display text-lg font-bold text-white',
    ],
    [
      'sibling',
      'h-10 w-10 rounded-xl bg-sky-500 flex flex-shrink-0 items-center justify-center',
      'font-display text-sm font-bold text-white',
    ],
    [
      'siblingSm',
      'h-8 w-8 rounded-lg bg-sky-500 flex flex-shrink-0 items-center justify-center shadow-sm',
      'font-display text-xs font-bold text-white',
    ],
  ]
  it.each(TILES)('InitialTile %s keeps the call site classes', (size, box, letter) => {
    const { container } = render(
      <InitialTile size={size} toneClass="bg-sky-500">
        E
      </InitialTile>
    )
    const div = container.firstElementChild as Element
    expect(classSet(div)).toEqual(set(box))
    const span = div.firstElementChild as Element
    expect(classSet(span)).toEqual(set(letter))
    expect(span.textContent).toBe('E')
  })

  it('AvatarMini: muted circle, title only when given', () => {
    const { container, rerender } = render(<AvatarMini title="Emma Johnson">E</AvatarMini>)
    const el = container.firstElementChild as Element
    expect(classSet(el)).toEqual(
      set(
        'bg-muted border-background flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs font-medium shadow-sm'
      )
    )
    expect(el.getAttribute('title')).toBe('Emma Johnson')
    rerender(<AvatarMini>+2</AvatarMini>)
    expect((container.firstElementChild as Element).hasAttribute('title')).toBe(false)
  })
})
