import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PairCard, PairFrame, PairGhost, PairTag } from './PairedCards'

describe('PairCard', () => {
  it('shows its title whole in the tooltip, the aside, the line under it, a note and a foot', () => {
    render(
      <PairCard
        title="Session A"
        aside="5 nights"
        line={<span>Jun 13</span>}
        note="with AG 2"
        foot={<span>Buttons</span>}
        data={{ 'data-key': '2026:9100001' }}
      />
    )
    expect(screen.getByTitle('Session A')).toHaveTextContent('Session A')
    for (const words of ['5 nights', 'Jun 13', 'with AG 2', 'Buttons'])
      expect(screen.getByText(words)).toBeInTheDocument()
    const card = screen.getByRole('article')
    expect(card).toHaveAttribute('data-key', '2026:9100001')
    expect(card).toHaveAttribute('data-glow-card')
  })

  it('draws each tone and the lit ring its own way', () => {
    const look = (el: React.ReactElement) => {
      const { container, unmount } = render(el)
      const classes = container.firstElementChild?.getAttribute('class') ?? ''
      unmount()
      return classes
    }
    const looks = [
      ...(['plain', 'attention', 'watch', 'quiet'] as const).map((tone) =>
        look(<PairCard title="A" tone={tone} />)
      ),
      look(<PairCard title="A" lit />),
      look(<PairCard title="A" tone="attention" lit />),
    ]
    expect(new Set(looks).size).toBe(looks.length)
    // One shadow each: two shadow utilities on one element leave the winner to the stylesheet's order.
    for (const classes of looks)
      expect(classes.split(' ').filter((c) => c.startsWith('shadow-'))).toHaveLength(1)
  })

  it('opens from its title and its face once, never from a button on it', () => {
    const onOpen = vi.fn()
    const onFoot = vi.fn()
    render(
      <PairCard
        title="Session A"
        onOpen={onOpen}
        foot={
          <button type="button" onClick={onFoot}>
            Link
          </button>
        }
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Session A' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('article'))
    expect(onOpen).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    expect(onFoot).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('is no button when it opens nothing', () => {
    render(<PairCard title="Session A" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('PairFrame', () => {
  it('names the group and counts its parts, and says no count for one', () => {
    const { rerender } = render(
      <PairFrame title="Session D" parts={2}>
        <p>inside</p>
      </PairFrame>
    )
    expect(screen.getByText('Session D')).toBeInTheDocument()
    expect(screen.getByText('2 parts')).toBeInTheDocument()
    expect(screen.getByText('inside')).toBeInTheDocument()
    rerender(
      <PairFrame title="Session D" parts={1}>
        <p>inside</p>
      </PairFrame>
    )
    expect(screen.queryByText(/part/)).toBeNull()
  })
})

describe('PairGhost', () => {
  it('is one line with its words in the tooltip, and a button only when it opens something', () => {
    const onOpen = vi.fn()
    const { rerender } = render(<PairGhost kind="skip" words="Session A skips 2025" />)
    expect(screen.getByTitle('Session A skips 2025')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<PairGhost kind="elsewhere" words="From Teen Programs: Trip (2025)" onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: 'From Teen Programs: Trip (2025)' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('makes the name in its words bold, and draws words without it plainly', () => {
    const { container, rerender } = render(
      <PairGhost kind="elsewhere" words="From Teen Programs: Trip (2025)" strong="Trip" />
    )
    expect(container).toHaveTextContent('From Teen Programs: Trip (2025)')
    expect(container.querySelector('b')).toHaveTextContent(/^Trip$/)
    rerender(<PairGhost kind="elsewhere" words="From Trips: Trip (2025)" strong="Trip" />)
    expect(container.querySelector('b')?.previousSibling).toHaveTextContent('From Trips:')
    rerender(<PairGhost kind="skip" words="Session A skips 2025" strong="Trip" />)
    expect(container).toHaveTextContent('Session A skips 2025')
    expect(container.querySelector('b')).toBeNull()
  })
})

describe('PairTag', () => {
  it('draws the neutral tag with no sky colour, and each tone its own way', () => {
    const { container } = render(
      <>
        {(['neutral', 'group', 'skip', 'likely'] as const).map((tone) => (
          <PairTag key={tone} tone={tone}>
            {tone}
          </PairTag>
        ))}
      </>
    )
    const looks = [...container.children].map((el) => el.getAttribute('class') ?? '')
    expect(new Set(looks).size).toBe(4)
    expect(looks[0]).not.toMatch(/sky|blue|amber|berry/)
  })

  it('keeps its own look when dimmed, and only fades', () => {
    const { container } = render(
      <>
        <PairTag tone="neutral">renamed</PairTag>
        <PairTag tone="neutral" dim>
          renamed
        </PairTag>
      </>
    )
    const [plain, dim] = [...container.children].map((el) => [...el.classList])
    expect(dim).toEqual([...(plain ?? []), 'opacity-30'])
  })
})

describe('PairCard: dragged, dropped on, and its More button', () => {
  const look = (over: Partial<Parameters<typeof PairCard>[0]>) => {
    const { container, unmount } = render(<PairCard title="A" {...over} />)
    const { className } = container.firstElementChild as HTMLElement
    unmount()
    return className
  }

  it('looks as it did when none of it is asked for', () => {
    expect(look({})).toBe(look({ lifted: false, drop: undefined, drag: undefined }))
    expect(look({})).not.toMatch(/group\/pair|cursor-grab|outline/)
  })

  it('draws a card that is lifted, one a drop may land on, and the one it would land on', () => {
    const looks = [look({}), look({ lifted: true }), look({ drop: 'open' }), look({ drop: 'over' })]
    expect(new Set(looks).size).toBe(4)
    expect(looks[1]).toMatch(/opacity/)
    expect(looks[2]).toMatch(/outline-dashed/)
    expect(looks[3]).toMatch(/outline-solid/)
  })

  it('has one shadow and one face, whatever it is', () => {
    for (const tone of ['plain', 'attention', 'watch', 'quiet'] as const)
      for (const drop of ['open', 'over'] as const) {
        const classes = look({ tone, drop }).split(' ')
        expect(classes.filter((c) => c.startsWith('shadow-'))).toHaveLength(1)
        expect(classes.filter((c) => c.startsWith('[--glow-face:')).length).toBeLessThanOrEqual(1)
        expect(classes.filter((c) => c.startsWith('[--glow-edge:')).length).toBeLessThanOrEqual(1)
      }
  })

  it('has an amber ring of its own while something beside the page points at it', () => {
    expect(look({ pointed: false })).toBe(look({}))
    for (const tone of ['plain', 'attention', 'watch', 'quiet'] as const) {
      const shadows = look({ tone, pointed: true })
        .split(' ')
        .filter((c) => c.startsWith('shadow-'))
      expect(shadows).toHaveLength(1)
      expect(look({ tone })).not.toContain(shadows[0])
    }
    // The line under the pointer, and a drop, come first.
    expect(look({ lit: true, pointed: true })).toBe(look({ lit: true }))
  })

  it('can switch its More button off', () => {
    const onClick = vi.fn()
    render(<PairCard title="A" more={{ onClick, open: false, title: 'More', disabled: true }} />)
    const more = screen.getByRole('button', { name: 'More' })
    expect(more).toBeDisabled()
    fireEvent.click(more)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('is picked up from anywhere but its own buttons', () => {
    const onPointerDown = vi.fn()
    render(
      <PairCard
        title="A"
        onOpen={vi.fn()}
        drag={{ onPointerDown }}
        more={{ onClick: vi.fn(), open: false, title: 'More' }}
        foot={<button type="button">Link</button>}
      />
    )
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Link' }))
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }))
    expect(onPointerDown).not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'A' }))
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('hands its More button to the menu it opens, without opening the card', () => {
    const onOpen = vi.fn()
    const onClick = vi.fn()
    render(<PairCard title="A" onOpen={onOpen} more={{ onClick, open: false, title: 'More' }} />)
    const more = screen.getByRole('button', { name: 'More' })
    fireEvent.click(more)
    expect(onClick).toHaveBeenCalledWith(more)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it("sits its More button on the card's own face, so an amber card shows no white patch", () => {
    render(
      <PairCard
        title="A"
        tone="attention"
        more={{ onClick: vi.fn(), open: false, title: 'More' }}
      />
    )
    const more = screen.getByRole('button', { name: 'More' })
    expect(more).toHaveClass('bg-[var(--glow-face,var(--color-card))]')
    expect(more).not.toHaveClass('bg-card')
  })

  it.each(['mouseDown', 'touchStart', 'keyDown'] as const)(
    'keeps a %s on its own buttons from the drag, and still lets the page hear it',
    (event) => {
      const heard = vi.fn()
      const name = event.toLowerCase()
      document.addEventListener(name, heard)
      const listener = vi.fn()
      const drag = { onMouseDown: listener, onTouchStart: listener, onKeyDown: listener }
      render(
        <PairCard
          title="A"
          onOpen={vi.fn()}
          drag={drag}
          more={{ onClick: vi.fn(), open: false, title: 'More' }}
          foot={<button type="button">Link</button>}
        />
      )
      fireEvent[event](screen.getByRole('button', { name: 'Link' }))
      fireEvent[event](screen.getByRole('button', { name: 'More' }))
      expect(listener).not.toHaveBeenCalled()
      // A menu open elsewhere closes on a press outside it, so the press must reach the document.
      expect(heard).toHaveBeenCalledTimes(2)
      fireEvent[event](screen.getByRole('button', { name: 'A' }))
      expect(listener).toHaveBeenCalledTimes(1)
      document.removeEventListener(name, heard)
    }
  )
})
