import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { AidDefinitionNotes } from './AidDefinitionNotes'

let state: { notes: Array<{ n: number; text: string }>; isPending: boolean; error: Error | null }
vi.mock('../../../hooks/camperships/useAidDefinitions', () => ({
  useAidDefinitions: () => ({ ...state, numberOf: () => null }),
}))

describe('AidDefinitionNotes', () => {
  it("lists the surface's notes", () => {
    state = {
      notes: [{ n: 1, text: 'Decided: the award computed or decided for the round.' }],
      isPending: false,
      error: null,
    }
    render(<AidDefinitionNotes surface="requests" />)
    expect(screen.getByRole('listitem')).toHaveTextContent('1. Decided')
  })

  it('draws nothing while loading', () => {
    state = { notes: [], isPending: true, error: null }
    const { container } = render(<AidDefinitionNotes surface="requests" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says so when the definitions cannot load, rather than showing figures without them', () => {
    state = { notes: [], isPending: false, error: new Error('boom') }
    render(<AidDefinitionNotes surface="requests" />)
    expect(screen.getByText("The definitions for these figures couldn't load.")).toBeInTheDocument()
  })

  it('keeps the notes it has when a later refetch fails', () => {
    state = {
      notes: [{ n: 1, text: 'Decided: the award computed or decided for the round.' }],
      isPending: false,
      error: new Error('refetch failed'),
    }
    render(<AidDefinitionNotes surface="requests" />)
    expect(screen.getByRole('listitem')).toHaveTextContent('1. Decided')
    expect(screen.queryByText(/couldn't load/)).not.toBeInTheDocument()
  })

  it("numbers extra notes after the registry's, and draws them when the registry has none", () => {
    state = {
      notes: [
        { n: 1, text: 'Decided: the award computed or decided for the round.' },
        { n: 2, text: 'Posted: the amount in CampMinder.' },
      ],
      isPending: false,
      error: null,
    }
    const { unmount } = render(
      <AidDefinitionNotes surface="requests" extra={['Outside: a fund.']} />
    )
    expect(screen.getAllByRole('listitem').at(-1)).toHaveTextContent('3. Outside: a fund.')
    unmount()
    state = { notes: [], isPending: false, error: null }
    render(<AidDefinitionNotes surface="requests" extra={['Outside: a fund.']} />)
    expect(screen.getByRole('listitem')).toHaveTextContent('1. Outside: a fund.')
  })

  it("starts after another surface's notes on the same page", () => {
    state = { notes: [{ n: 1, text: 'Fees: full prices.' }], isPending: false, error: null }
    render(<AidDefinitionNotes surface="reports-prices" after={6} />)
    expect(screen.getByRole('listitem')).toHaveTextContent('7. Fees: full prices.')
  })

  it('appends text to the last registry note, never as a new numbered note', () => {
    state = {
      notes: [
        { n: 1, text: 'Decided: the award.' },
        { n: 2, text: 'Posted: the amount in CampMinder.' },
      ],
      isPending: false,
      error: null,
    }
    render(<AidDefinitionNotes surface="requests" appendToLast="For you, totals only." />)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('1. Decided: the award.')
    expect(items[0]).not.toHaveTextContent('totals only')
    expect(items[1]).toHaveTextContent('2. Posted: the amount in CampMinder. For you, totals only.')
  })

  it('appends nothing when the registry has no notes', () => {
    state = { notes: [], isPending: false, error: null }
    const { container } = render(<AidDefinitionNotes surface="requests" appendToLast="Totals." />)
    expect(container).toBeEmptyDOMElement()
  })
})
