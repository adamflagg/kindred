/**
 * A checkbox in an editor (design-language rule 14, amended): Add a Request…'s "Record CampMinder's $2,258 as Round
 * 1, posted", checked by default. It keeps the editor field grammar: a caption in the label column, then a 30px row
 * holding the box and its sentence at 13.5px. The sentence is a real label, so a click on it checks the box. Switched
 * off, it stays on screen, dimmed (rule 14: shown off, never hidden).
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { EditorCheck, EditorGrid } from './EditorLayout'

function Harness({ off = false, onChange }: { off?: boolean; onChange?: (v: boolean) => void }) {
  const [checked, setChecked] = useState(true)
  return (
    <EditorGrid columns={2}>
      <EditorCheck
        id="r1"
        label="Round 1"
        checked={checked}
        off={off}
        onChange={(v) => {
          setChecked(v)
          onChange?.(v)
        }}
      >
        Record CampMinder's $2,258 as Round 1, posted (Mar 9)
      </EditorCheck>
    </EditorGrid>
  )
}

describe('EditorCheck', () => {
  it('sits in the grid as caption · field, the box and its sentence on one 30px row at 13.5px', () => {
    render(<Harness />)
    const grid = screen.getByTestId('aid-editor-grid')
    expect(grid.children).toHaveLength(2)
    expect(grid.children[0]).toHaveTextContent('Round 1')
    const box = screen.getByRole('checkbox', { name: /Record CampMinder's \$2,258/ })
    const row = box.closest('label') as HTMLElement
    expect(row).toHaveClass('h-[30px]', 'text-[13.5px]', 'items-center', 'cursor-pointer')
    expect(box).toHaveClass('accent-primary')
  })

  it('shows the state it is given (checked by default here), and a click on its sentence unchecks it', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const box = screen.getByRole('checkbox')
    expect(box).toBeChecked()
    await userEvent.click(screen.getByText(/as Round 1, posted/))
    expect(onChange).toHaveBeenCalledWith(false)
    expect(box).not.toBeChecked()
  })

  it('the caption is a real label for the box too (a click on "Round 1" toggles it)', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByText('Round 1'))
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it('switched off it stays on screen, disabled and dimmed, caption and sentence both', () => {
    render(<Harness off />)
    const box = screen.getByRole('checkbox')
    expect(box).toBeDisabled()
    expect(screen.getByText('Round 1')).toHaveClass('opacity-50')
    expect(box.closest('label')).toHaveClass('opacity-50', 'cursor-not-allowed')
  })

  it('puts a muted aside beside the box, titled, and outside the box’s own label', () => {
    render(
      <EditorGrid columns={2}>
        <EditorCheck id="x" label="Label" checked onChange={() => {}} aside="Changes no money.">
          Incentive
        </EditorCheck>
      </EditorGrid>
    )
    const box = screen.getByRole('checkbox', { name: 'Label Incentive' })
    const aside = screen.getByText('Changes no money.')
    expect(aside).toHaveClass('text-muted-foreground', 'text-xs')
    expect(aside).toHaveAttribute('title', 'Changes no money.')
    expect(box.closest('label')?.contains(aside)).toBe(false)
    expect(box.closest('label')?.parentElement?.contains(aside)).toBe(true)
  })

  it('takes the rest of its row in a four-column grid (a sentence, like a typed reason)', () => {
    render(
      <EditorGrid>
        <EditorCheck id="x" label="Round 1" checked onChange={() => {}}>
          Record it
        </EditorCheck>
      </EditorGrid>
    )
    const field = screen.getByRole('checkbox').closest('div') as HTMLElement
    expect(field).toHaveClass('col-[2/-1]')
  })
})

describe('EditorCheck width and note', () => {
  // Owner 2026-12-08 (Funders editor): a checkbox beside another field must stay in its own half of the row, or it
  // jumps to a row of its own and drags the fields after it out of line.
  it('takes the rest of the row by default, and one column when wide is off', () => {
    const { rerender } = render(
      <EditorGrid>
        <EditorCheck id="c1" label="Pays last" checked={false} onChange={() => {}}>
          Sentence
        </EditorCheck>
      </EditorGrid>
    )
    const cell = () => screen.getByRole('checkbox', { name: /Pays last/ }).closest('div')!
    expect(cell()).toHaveClass('col-[2/-1]')
    rerender(
      <EditorGrid>
        <EditorCheck id="c1" label="Pays last" checked={false} onChange={() => {}} wide={false}>
          Sentence
        </EditorCheck>
      </EditorGrid>
    )
    expect(cell()).not.toHaveClass('col-[2/-1]')
  })

  it('keeps the box and its muted note on one row, the note cut with a title', () => {
    render(
      <EditorGrid>
        <EditorCheck
          id="c2"
          label="Pays last"
          checked={false}
          onChange={() => {}}
          aside="Why it matters."
        >
          Consequence
        </EditorCheck>
      </EditorGrid>
    )
    const note = screen.getByText('Why it matters.')
    expect(note).toHaveClass('truncate')
    expect(note).toHaveAttribute('title', 'Why it matters.')
    expect(note.parentElement).toHaveClass('flex', 'min-w-0', 'items-center')
    // The note gives way first (it only takes what is left); the box's own sentence can still shrink in a cell narrower
    // than itself, so it never spills past the cell (scan of #3438, 2026-12-08).
    expect(note).toHaveClass('flex-1')
    expect(screen.getByRole('checkbox').closest('label')).not.toHaveClass('flex-none')
  })
})
