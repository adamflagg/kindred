import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DragTag } from './DragTag'

describe('DragTag', () => {
  it('names what is dragged and what a drop would do, and turns green over a target', () => {
    const { container, rerender } = render(
      <DragTag title="Session A">Drop on a 2026 session</DragTag>
    )
    const box = () => (container.firstElementChild as HTMLElement).className
    expect(screen.getByText('Session A')).toBeInTheDocument()
    expect(box()).toMatch(/amber/)
    // The pointer must reach what is under it.
    expect(box()).toMatch(/pointer-events-none/)
    rerender(
      <DragTag title="Session A" over>
        Link to Session A (2026)
      </DragTag>
    )
    expect(box()).toMatch(/forest/)
  })
})
