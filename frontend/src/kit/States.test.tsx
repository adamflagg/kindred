import { fireEvent, render, screen } from '@testing-library/react'
import { Home } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { EmptyPanel, ErrorPanel, LoadingBlock, Spinner, StateLine } from './States'

// Owner ruling 2026-12-23 (#3801): loading, empty and failed are each one look, large and centred, in every
// module. A page keeps its own icon and words. A one-line note inside a card stays a line.

const root = (container: HTMLElement) => container.firstElementChild as HTMLElement
const classes = (el: Element | null | undefined) => (el?.getAttribute('class') ?? '').split(/\s+/)
const CENTRED = ['flex', 'flex-col', 'items-center', 'justify-center', 'text-center']

describe('Spinner', () => {
  it('is one turning mark, in the text colour unless told to be primary', () => {
    const plain = render(<Spinner size="4" className="mr-2" />).container.querySelector('svg')
    expect(classes(plain)).toEqual(expect.arrayContaining(['h-4', 'w-4', 'animate-spin', 'mr-2']))
    expect(classes(plain)).not.toContain('text-primary')
    const primary = render(<Spinner size="8" tone="primary" />).container.querySelector('svg')
    expect(classes(primary)).toEqual(expect.arrayContaining(['h-8', 'w-8', 'text-primary']))
  })
})

describe('LoadingBlock', () => {
  it('is a large mark with the words under it, centred', () => {
    const { container } = render(<LoadingBlock>Loading cabins…</LoadingBlock>)
    expect(classes(root(container))).toEqual(expect.arrayContaining([...CENTRED, 'py-14']))
    expect(classes(container.querySelector('svg'))).toEqual(
      expect.arrayContaining(['h-7', 'w-7', 'text-primary', 'animate-spin'])
    )
    expect(root(container).lastElementChild).toHaveTextContent('Loading cabins…')
    expect(classes(root(container).lastElementChild)).toEqual(
      expect.arrayContaining(['text-muted-foreground', 'text-[13.5px]'])
    )
  })

  it('draws no words element when a page has none', () => {
    const { container } = render(<LoadingBlock testId="season-rows-loading" className="min-h-96" />)
    expect(root(container).children).toHaveLength(1)
    expect(screen.getByTestId('season-rows-loading')).toHaveClass('min-h-96')
  })

  it('cover lies over what is still there', () => {
    const { container } = render(<LoadingBlock cover>Computing layout...</LoadingBlock>)
    expect(classes(root(container))).toEqual(
      expect.arrayContaining([...CENTRED, 'absolute', 'inset-0'])
    )
    expect(classes(root(container))).not.toContain('py-14')
  })
})

describe('EmptyPanel', () => {
  it('is a large centred panel: icon, title, detail, note, then the button', () => {
    const { container } = render(
      <EmptyPanel
        icon={Home}
        title="No weekends found"
        detail="They appear once sessions sync."
        note="Try another year."
        action={<button type="button">Go</button>}
      />
    )
    const panel = root(container)
    expect(classes(panel)).toEqual(
      expect.arrayContaining([...CENTRED, 'px-6', 'py-12', 'bg-card', 'border', 'border-dashed'])
    )
    expect(classes(container.querySelector('svg'))).toEqual(expect.arrayContaining(['h-8', 'w-8']))
    expect(classes(screen.getByText('No weekends found'))).toEqual(
      expect.arrayContaining(['text-base', 'font-semibold', 'text-foreground'])
    )
    expect(classes(screen.getByText('They appear once sessions sync.'))).toEqual(
      expect.arrayContaining(['text-[13.5px]', 'text-muted-foreground'])
    )
    expect(panel.textContent).toBe(
      'No weekends foundThey appear once sessions sync.Try another year.Go'
    )
    // A button with no size of its own (Retry) reads at the words' size, not the page's 16px.
    expect(classes(screen.getByText('Go').parentElement)).toContain('text-[13.5px]')
  })

  it('draws only the parts it is given', () => {
    const { container } = render(<EmptyPanel title="No bunks in this area" action={false} />)
    expect(container.querySelector('svg')).toBeNull()
    expect(container.querySelectorAll('p')).toHaveLength(1)
    expect(container.querySelector('button')).toBeNull()
  })

  it('drops its own border inside a card that already has one, and nothing else', () => {
    const { container } = render(<EmptyPanel frame={false} title="No campers found" />)
    expect(classes(root(container))).toEqual(expect.arrayContaining([...CENTRED, 'px-6', 'py-12']))
    for (const c of ['border', 'bg-card', 'border-dashed'])
      expect(classes(root(container))).not.toContain(c)
  })
})

describe('ErrorPanel', () => {
  it('is the same panel in red', () => {
    const retry = vi.fn()
    const { container } = render(
      <ErrorPanel
        title="Failed to load sessions"
        detail="read timed out"
        action={
          <button type="button" onClick={retry}>
            Try again
          </button>
        }
      />
    )
    expect(classes(root(container))).toEqual(
      expect.arrayContaining([...CENTRED, 'px-6', 'py-12', 'bg-card', 'border-red-300'])
    )
    expect(classes(container.querySelector('svg'))).toEqual(
      expect.arrayContaining(['h-8', 'w-8', 'text-red-700', 'dark:text-red-300'])
    )
    expect(classes(screen.getByText('Failed to load sessions'))).toEqual(
      expect.arrayContaining(['text-base', 'font-semibold', 'text-red-700', 'dark:text-red-300'])
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it('passes its role and data handles to the outer element', () => {
    const { container } = render(
      <ErrorPanel title="T" role="alert" data={{ 'panel-error': true, testid: 'x' }} />
    )
    expect(root(container)).toHaveAttribute('role', 'alert')
    expect(root(container)).toHaveAttribute('data-panel-error', 'true')
    expect(root(container)).toHaveAttribute('data-testid', 'x')
  })

  it('docked stands where the side panel would', () => {
    const { container } = render(<ErrorPanel docked title="T" />)
    expect(classes(root(container))).toEqual(
      expect.arrayContaining([...CENTRED, 'fixed', 'inset-y-0', 'right-0', 'z-50'])
    )
  })
})

describe('StateLine', () => {
  it('takes the ink of the words around it on a coloured ground, where grey is too weak', () => {
    render(
      <StateLine loading small tone="inherit" testId="line">
        Updating…
      </StateLine>
    )
    expect(screen.getByTestId('line').className).not.toMatch(/(^|\s)text-(muted|red)/)
  })

  it('is one muted line, one red line, each with a smaller size', () => {
    render(
      <>
        <StateLine>No sources</StateLine>
        <StateLine tone="error">Search failed</StateLine>
        <StateLine small>No candidates</StateLine>
      </>
    )
    expect(classes(screen.getByText('No sources'))).toEqual(
      expect.arrayContaining(['text-muted-foreground', 'text-[13.5px]'])
    )
    expect(classes(screen.getByText('Search failed'))).toEqual(
      expect.arrayContaining(['text-red-700', 'dark:text-red-300', 'text-[13.5px]'])
    )
    expect(classes(screen.getByText('No candidates'))).toContain('text-xs')
    expect(classes(screen.getByText('No candidates'))).not.toContain('text-[13.5px]')
  })

  it('loading puts a small turning mark before the words', () => {
    render(
      <StateLine loading testId="housing-need-loading">
        Loading housing needs…
      </StateLine>
    )
    const line = screen.getByTestId('housing-need-loading')
    expect(classes(line)).toEqual(expect.arrayContaining(['flex', 'items-center', 'gap-2']))
    expect(classes(line.querySelector('svg'))).toEqual(
      expect.arrayContaining(['h-4', 'w-4', 'animate-spin', 'text-primary'])
    )
  })

  it('renders its tag, role and placement', () => {
    render(
      <StateLine as="li" role="alert" className="py-2">
        Words
      </StateLine>
    )
    expect(screen.getByRole('alert').tagName).toBe('LI')
    expect(screen.getByRole('alert')).toHaveClass('py-2')
  })
})
