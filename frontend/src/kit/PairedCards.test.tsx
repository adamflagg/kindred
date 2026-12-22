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
