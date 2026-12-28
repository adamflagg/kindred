/**
 * Tests for GraphHelp component
 * TDD - tests written first, implementation follows
 */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import GraphHelp from './GraphHelp'

describe('GraphHelp', () => {
  it('does not mention ego network', () => {
    render(<GraphHelp />)
    expect(screen.queryByText(/ego network/i)).not.toBeInTheDocument()
  })

  it('does not mention edge confidence / opacity encoding', () => {
    render(<GraphHelp />)
    expect(screen.queryByText(/higher confidence/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/more opaque/i)).not.toBeInTheDocument()
  })

  // A dashed line is one camper's request on this graph; it never meant several kinds of tie at once.
  it('explains the lines as they are drawn', () => {
    render(<GraphHelp />)
    expect(screen.getByText(/dashed line is one camper's request/i)).toHaveTextContent(
      /solid line means both asked/i
    )
    expect(screen.queryByText(/bundled/i)).not.toBeInTheDocument()
  })
})
