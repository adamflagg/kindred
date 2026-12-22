import { fireEvent, render, screen } from '@testing-library/react'
import { History, ListTodo, Pencil } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueueChip, QueueDone, QueueItem, QueuePanel, QueueRail, QueueSection } from './SideQueue'

afterEach(() => vi.unstubAllGlobals())

describe('QueuePanel', () => {
  const panel = (count: number) => (
    <QueuePanel icon={ListTodo} title="To link in 2027" count={count} maxHeight={500} onFold={fold}>
      <p>Body</p>
    </QueuePanel>
  )
  const fold = vi.fn()

  it('heads the list with its name and count, and folds from its own button', () => {
    render(panel(3))
    expect(screen.getByRole('heading', { name: 'To link in 2027' })).toBeInTheDocument()
    expect(screen.getByTestId('queue-count')).toHaveTextContent('3')
    fireEvent.click(screen.getByRole('button', { name: 'Fold the list' }))
    expect(fold).toHaveBeenCalledTimes(1)
  })

  it('is amber while something waits, and green at none', () => {
    const { rerender } = render(panel(3))
    expect(screen.getByTestId('queue-count').className).toMatch(/amber/)
    rerender(panel(0))
    expect(screen.getByTestId('queue-count').className).toMatch(/forest/)
    expect(screen.getByTestId('queue-count').className).not.toMatch(/amber/)
  })

  it('pops the count when it changes, and not on the way in', () => {
    const animate = vi.fn()
    const had = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate })
    const { rerender } = render(panel(3))
    expect(animate).not.toHaveBeenCalled()
    rerender(panel(2))
    expect(animate).toHaveBeenCalledTimes(1)
    if (had) Object.defineProperty(Element.prototype, 'animate', had)
    else delete (Element.prototype as { animate?: unknown }).animate
  })
})

describe('QueueItem', () => {
  const item = (over: Partial<Parameters<typeof QueueItem>[0]> = {}) => (
    <QueueItem name="Session A" meta="At Camp, 2027, 5 nights" onName={onName} {...over}>
      Likely Session A (2026)
    </QueueItem>
  )
  const onName = vi.fn()

  it('says what it is, why, and what can be done; its name is a button', () => {
    render(
      item({ kick: 'Renamed', actions: <button type="button">Link</button>, hint: 'In Teen.' })
    )
    for (const words of [
      'Renamed',
      'At Camp, 2027, 5 nights',
      'Likely Session A (2026)',
      'In Teen.',
    ])
      expect(screen.getByText(words)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Link' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Session A' }))
    expect(onName).toHaveBeenCalledTimes(1)
  })

  it('puts an icon before the line over its name when it is given one', () => {
    const { rerender } = render(
      <QueueItem name="Session A" meta="x" kick="Renamed" onName={vi.fn()}>
        y
      </QueueItem>
    )
    expect(screen.getByText('Renamed').querySelector('svg')).toBeNull()
    rerender(
      <QueueItem name="Session A" meta="x" kick="Renamed" kickIcon={Pencil} onName={vi.fn()}>
        y
      </QueueItem>
    )
    expect(screen.getByText('Renamed').querySelector('svg.lucide-pencil')).not.toBeNull()
  })

  it('has a grip and a grab hand only when it can be dragged', () => {
    const onPointerDown = vi.fn()
    const { container, rerender } = render(item())
    const box = () => container.firstElementChild as HTMLElement
    expect(screen.queryByTestId('queue-grip')).toBeNull()
    expect(box().className).not.toMatch(/cursor-grab/)
    rerender(item({ drag: { onPointerDown } }))
    expect(screen.getByTestId('queue-grip')).toBeInTheDocument()
    expect(box().className).toMatch(/cursor-grab/)
    fireEvent.pointerDown(box())
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('never starts a drag from its own buttons', () => {
    const listener = vi.fn()
    render(
      <QueueItem
        name="Session A"
        meta="x"
        onName={vi.fn()}
        drag={{ onPointerDown: listener, onMouseDown: listener }}
        actions={<button type="button">Link</button>}
      >
        y
      </QueueItem>
    )
    const link = screen.getByRole('button', { name: 'Link' })
    fireEvent.pointerDown(link)
    fireEvent.mouseDown(link)
    expect(listener).not.toHaveBeenCalled()
    fireEvent.mouseDown(screen.getByText('y'))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('draws each tone apart, and dims while it is lifted', () => {
    const look = (over: Partial<Parameters<typeof QueueItem>[0]>) => {
      const { container, unmount } = render(item(over))
      const { className } = container.firstElementChild as HTMLElement
      unmount()
      return className
    }
    const looks = [
      look({}),
      look({ tone: 'watch' }),
      look({ tone: 'quiet' }),
      look({ lifted: true }),
    ]
    expect(new Set(looks).size).toBe(4)
    expect(looks[2]).not.toMatch(/amber/)
    expect(looks[3]).toMatch(/opacity/)
  })
})

describe('QueueRail', () => {
  const rail = (count: number, onOpen: () => void, onChip = vi.fn()) => (
    <QueueRail
      icon={ListTodo}
      count={count}
      label="to link"
      sub="2027"
      title="3 to link in 2027"
      maxHeight={500}
      earlier={2}
      onOpen={onOpen}
    >
      <QueueChip short="SA" title="Session A, 2027" onOpen={onChip} />
    </QueueRail>
  )

  it('opens from anywhere on it, and from its button once', () => {
    const onOpen = vi.fn()
    render(rail(3, onOpen))
    fireEvent.click(screen.getByText('to link'))
    fireEvent.click(screen.getByRole('button', { name: 'Open the list' }))
    expect(onOpen).toHaveBeenCalledTimes(2)
    expect(screen.getByText('earlier').parentElement).toHaveTextContent('2earlier')
  })

  it('marks the earlier ones with the icon and the words the page gives, and with neither by default', () => {
    const { rerender } = render(rail(3, vi.fn()))
    const earlier = () => screen.getByText('earlier').parentElement
    expect(earlier()?.querySelector('svg')).toBeNull()
    expect(earlier()).not.toHaveAttribute('title')
    rerender(
      <QueueRail
        icon={ListTodo}
        count={3}
        label="to link"
        sub="2027"
        title="3 to link in 2027"
        maxHeight={500}
        earlier={2}
        earlierIcon={History}
        earlierTitle="2 left over from earlier seasons"
        onOpen={vi.fn()}
      />
    )
    expect(earlier()?.querySelector('svg.lucide-history')).not.toBeNull()
    expect(earlier()).toHaveAttribute('title', '2 left over from earlier seasons')
  })

  it('leaves a chip its own click', () => {
    const onOpen = vi.fn()
    const onChip = vi.fn()
    render(rail(3, onOpen, onChip))
    fireEvent.click(screen.getByTitle('Session A, 2027'))
    expect(onChip).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('shows a tick in place of the count when nothing waits', () => {
    render(rail(0, vi.fn()))
    expect(screen.queryByTestId('queue-count')).toBeNull()
    expect(screen.getByTestId('queue-tick')).toBeInTheDocument()
  })

  it('names nothing earlier when there is none', () => {
    render(
      <QueueRail
        icon={ListTodo}
        count={0}
        label="linked"
        sub="2027"
        title="x"
        maxHeight={500}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('earlier')).toBeNull()
  })
})

describe('QueueSection and QueueDone', () => {
  it('head a second list, and say the first is finished', () => {
    render(
      <>
        <QueueDone>Every 2027 session is linked.</QueueDone>
        <QueueSection icon={History} title="Left over" note="Still unlinked.">
          <p>Item</p>
        </QueueSection>
      </>
    )
    expect(screen.getByText('Every 2027 session is linked.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Left over' })).toBeInTheDocument()
    expect(screen.getByText('Still unlinked.')).toBeInTheDocument()
  })
})
