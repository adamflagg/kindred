import { useState } from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { NumberBox } from './NumberBox'
import { KIT_NUM, KIT_NUM_FILLED } from './tokens'

function Held({ start, kind }: { start: number | null; kind: 'dollars' | 'count' }) {
  const [value, setValue] = useState(start)
  return (
    <>
      <NumberBox label="Session 2 Fee" kind={kind} value={value} onChange={setValue} />
      <output>{String(value)}</output>
    </>
  )
}
const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Session 2 Fee' })

describe('NumberBox', () => {
  it('reads with commas at rest and plain while staff type in it', async () => {
    const user = userEvent.setup()
    render(<Held start={4000} kind="dollars" />)
    expect(box()).toHaveValue('4,000')
    await user.click(box())
    expect(box()).toHaveValue('4000')
    await user.clear(box())
    await user.type(box(), '5200')
    expect(screen.getByText('5200')).toBeInTheDocument()
    await user.tab()
    expect(box()).toHaveValue('5,200')
  })

  // In a browser, dropping the comma undid Tab's own select-all, so a 5 typed over 4,000 read 40005.
  it('selects its number when it takes focus, so typing replaces it', () => {
    render(<Held start={4000} kind="dollars" />)
    act(() => {
      box().focus()
    })
    expect(box()).toHaveValue('4000')
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 4])
  })

  it('an emptied box is null, not 0', async () => {
    const user = userEvent.setup()
    render(<Held start={60} kind="count" />)
    await user.clear(box())
    expect(screen.getByText('null')).toBeInTheDocument()
  })

  it('a count takes digits only', async () => {
    const user = userEvent.setup()
    render(<Held start={null} kind="count" />)
    await user.type(box(), '-1.2x3')
    expect(screen.getByText('123')).toBeInTheDocument()
  })

  it('dollars keep a sign and a point, so the page can say what is wrong with them', async () => {
    const user = userEvent.setup()
    render(<Held start={null} kind="dollars" />)
    await user.type(box(), '-40.5')
    expect(screen.getByText('-40.5')).toBeInTheDocument()
    await user.clear(box())
    await user.type(box(), '$1,200')
    expect(screen.getByText('1200')).toBeInTheDocument()
  })

  it('shows the dollar sign before a dollar box only', () => {
    const { rerender } = render(
      <NumberBox label="Fee" kind="dollars" value={5} onChange={vi.fn()} />
    )
    expect(screen.getByText('$')).toBeInTheDocument()
    rerender(<NumberBox label="Goal" kind="count" value={5} onChange={vi.fn()} />)
    expect(screen.queryByText('$')).not.toBeInTheDocument()
  })

  it('wears the 26px control face, and the filled face when something else filled it', () => {
    const { rerender } = render(<NumberBox label="Session 2 Fee" value={5} onChange={vi.fn()} />)
    expect(box()).toHaveClass(...KIT_NUM.split(' '))
    rerender(<NumberBox label="Session 2 Fee" value={5} onChange={vi.fn()} filled />)
    expect(box()).toHaveClass(...KIT_NUM_FILLED.split(' '))
  })
})
