/**
 * Tests for QueryGuard - TDD tests written first.
 *
 * (Merged with the former app-wide components/QueryGuard.test.tsx; the old re-export is gone.)
 *
 * QueryGuard handles loading/error/empty states for metrics pages,
 * rendering children only when data is available.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { Busy, QueryGuard } from './QueryGuard'

describe('QueryGuard', () => {
  it('shows loading spinner when isLoading is true', () => {
    render(
      <QueryGuard isLoading={true} error={null} data={undefined} label="registration">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Loading registration data...')).toBeInTheDocument()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('shows error message when error is present', () => {
    const error = new Error('Network failure')
    render(
      <QueryGuard isLoading={false} error={error} data={undefined} label="retention">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Failed to load retention data: Network failure')).toBeInTheDocument()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('shows empty message when data is undefined', () => {
    render(
      <QueryGuard isLoading={false} error={null} data={undefined} label="waitlist">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('No data available')).toBeInTheDocument()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('renders children with data when data is available', () => {
    const data = { total: 42 }
    render(
      <QueryGuard isLoading={false} error={null} data={data} label="registration">
        {(d) => <div>Total: {d.total}</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Total: 42')).toBeInTheDocument()
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument()
  })

  it('uses custom empty message when provided', () => {
    render(
      <QueryGuard
        isLoading={false}
        error={null}
        data={undefined}
        label="trends"
        emptyMessage="No historical data available"
      >
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('No historical data available')).toBeInTheDocument()
  })

  it('prioritizes loading over error', () => {
    const error = new Error('Some error')
    render(
      <QueryGuard isLoading={true} error={error} data={undefined} label="test">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Loading test data...')).toBeInTheDocument()
    expect(screen.queryByText(/Failed/)).not.toBeInTheDocument()
  })
})

describe('QueryGuard — Try again and the busy cue (D-UNCOVERED, #3207)', () => {
  it('offers "Try again" on an error and calls onRetry', () => {
    const onRetry = vi.fn()
    render(
      <QueryGuard
        isLoading={false}
        error={new Error('timeout')}
        data={undefined}
        label="cancellations"
        onRetry={onRetry}
      >
        {() => <p>content</p>}
      </QueryGuard>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows no button when there is nothing to retry with', () => {
    render(
      <QueryGuard isLoading={false} error={new Error('x')} data={undefined} label="waitlist">
        {() => <p>content</p>}
      </QueryGuard>
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('dims the old numbers, makes them inert and says what is loading while placeholder data shows', () => {
    render(
      <QueryGuard
        isLoading={false}
        error={null}
        data={{ n: 1 }}
        label="cancellations"
        isPlaceholderData
        loadingLabel="2025"
      >
        {() => <p>old numbers</p>}
      </QueryGuard>
    )
    expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
    const region = screen.getByText('old numbers').closest('[inert]')
    expect(region).not.toBeNull()
    expect(region?.className).toContain('opacity-')
  })

  it('shows the numbers plainly once the new data lands', () => {
    render(
      <QueryGuard isLoading={false} error={null} data={{ n: 1 }} label="x" loadingLabel="2025">
        {() => <p>new numbers</p>}
      </QueryGuard>
    )
    expect(screen.queryByText(/Loading 2025/)).toBeNull()
    expect(screen.getByText('new numbers').closest('[inert]')).toBeNull()
  })
})

describe('Busy, steady', () => {
  it('keeps what is inside it, a sorted table or a ticked box, when it dims and when it clears', () => {
    const page = (busy: boolean) => (
      <Busy busy={busy} what="2027" steady>
        <input aria-label="kept" defaultValue="" />
      </Busy>
    )
    const { rerender } = render(page(false))
    const field = screen.getByLabelText('kept')
    fireEvent.change(field, { target: { value: 'typed' } })
    expect(field.closest('[inert]')).toBeNull()

    rerender(page(true))
    expect(screen.getByText('Loading 2027…')).toBeInTheDocument()
    expect(screen.getByLabelText('kept')).toBe(field)
    expect(field.closest('[inert]')).not.toBeNull()

    rerender(page(false))
    expect(screen.getByLabelText('kept')).toBe(field)
    expect(field).toHaveValue('typed')
    expect(field.closest('[inert]')).toBeNull()
  })
})

describe('QueryGuard — app-wide use', () => {
  it('shows loading spinner when isLoading is true', () => {
    render(
      <QueryGuard isLoading={true} error={null} data={undefined} label="sessions">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Loading sessions data...')).toBeInTheDocument()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('shows error message when error is present', () => {
    const error = new Error('Connection refused')
    render(
      <QueryGuard isLoading={false} error={error} data={undefined} label="campers">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Failed to load campers data: Connection refused')).toBeInTheDocument()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('shows default empty message when data is undefined', () => {
    render(
      <QueryGuard isLoading={false} error={null} data={undefined} label="sessions">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('No data available')).toBeInTheDocument()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('renders children with data when data is available', () => {
    const data = { sessions: ['Session 1', 'Session 2'] }
    render(
      <QueryGuard isLoading={false} error={null} data={data} label="sessions">
        {(d) => <div>Count: {d.sessions.length}</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Count: 2')).toBeInTheDocument()
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument()
  })

  it('uses custom empty message when provided', () => {
    render(
      <QueryGuard
        isLoading={false}
        error={null}
        data={undefined}
        label="campers"
        emptyMessage="No campers enrolled yet"
      >
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('No campers enrolled yet')).toBeInTheDocument()
  })

  it('prioritizes loading over error', () => {
    const error = new Error('Some error')
    render(
      <QueryGuard isLoading={true} error={error} data={undefined} label="test">
        {() => <div>Content</div>}
      </QueryGuard>
    )

    expect(screen.getByText('Loading test data...')).toBeInTheDocument()
    expect(screen.queryByText(/Failed/)).not.toBeInTheDocument()
  })
})

// Owner ruling 2026-12-23 (#3801): the guard's three states are the kit's three, large and centred, so every page
// and the summer board (its LoadError) follow.
describe('the three states are the large centred ones', () => {
  const guard = (over: { isLoading?: boolean; error?: Error }) =>
    render(
      <QueryGuard
        isLoading={over.isLoading ?? false}
        error={over.error ?? null}
        data={undefined}
        label="board"
        onRetry={vi.fn()}
      >
        {() => <div>Content</div>}
      </QueryGuard>
    ).container.firstElementChild

  it('loading', () => {
    expect(guard({ isLoading: true })).toHaveClass('flex-col', 'items-center', 'py-14')
  })
  it('empty', () => {
    const panel = guard({})
    expect(panel).toHaveClass('flex-col', 'items-center', 'py-12', 'border-dashed')
    expect(panel?.querySelector('p')).toHaveClass('text-base', 'font-semibold')
  })
  it('error, with Try again under the words', () => {
    const panel = guard({ error: new Error('read timed out') })
    expect(panel).toHaveClass('flex-col', 'items-center', 'py-12', 'border-red-300')
    expect(panel?.querySelector('p')).toHaveTextContent('Failed to load board data: read timed out')
    expect(panel?.lastElementChild).toHaveTextContent('Try again')
  })
})

// A card, or a table's scroll box, already draws the box: a second border inside it reads as a mistake.
describe('inside a card, frame={false}', () => {
  const show = (error: Error | null) =>
    render(
      <QueryGuard
        isLoading={false}
        error={error}
        data={undefined}
        label="past seasons"
        frame={false}
      >
        {() => null}
      </QueryGuard>
    ).container.querySelector('[data-kit-state]')

  it('a failed load has no border of its own', () => {
    expect(show(new Error('Boom'))).not.toHaveClass('border')
  })
  it('an empty read has no border of its own', () => {
    expect(show(null)).not.toHaveClass('border')
  })
})

describe('QueryGuard, a refresh that failed after the page was up', () => {
  const FAILED = /The last refresh failed/
  function Row() {
    const [open, setOpen] = useState(false)
    return <button onClick={() => setOpen(true)}>{open ? 'row open' : 'row closed'}</button>
  }
  const page = (error: Error | null, onRetry?: () => void) => (
    <QueryGuard isLoading={false} error={error} data={{ n: 1 }} label="session" onRetry={onRetry}>
      {() => <Row />}
    </QueryGuard>
  )

  it('keeps the page and says so in one line, with Try again', () => {
    const onRetry = vi.fn()
    render(page(new Error('Network failure'), onRetry))
    expect(screen.getByText('row closed')).toBeInTheDocument()
    expect(screen.getByText(FAILED)).toBeInTheDocument()
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('keeps an opened row open when the line comes and when it goes', () => {
    const { rerender } = render(page(null))
    fireEvent.click(screen.getByText('row closed'))
    rerender(page(new Error('down')))
    expect(screen.getByText('row open')).toBeInTheDocument()
    rerender(page(null))
    expect(screen.getByText('row open')).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).toBeNull()
  })

  it('says it in the words of the page when it has its own', () => {
    render(
      <QueryGuard
        isLoading={false}
        error={new Error('down')}
        data={{ n: 1 }}
        label="session"
        failedWords="Couldn't load 2025, so nothing is compared."
      >
        {() => <Row />}
      </QueryGuard>
    )
    expect(screen.getByText("Couldn't load 2025, so nothing is compared.")).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(screen.getByText('row closed')).toBeInTheDocument()
  })

  it('offers no Try again when the page cannot refetch', () => {
    render(page(new Error('down')))
    expect(screen.getByText(FAILED)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})
