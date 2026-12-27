import { render, screen } from '@testing-library/react'
import { AlertTriangle } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { DialogHead } from './DialogHead'

describe('DialogHead', () => {
  it('is a sans heading with its words, and names its dialog', () => {
    render(
      <DialogHead titleId="t1" title="Change how they link?">
        Staff have read these numbers.
      </DialogHead>
    )
    const heading = screen.getByRole('heading', { name: 'Change how they link?' })
    expect(heading).toHaveAttribute('id', 't1')
    expect(heading).toHaveClass('font-sans')
    expect(screen.getByText('Staff have read these numbers.')).toBeInTheDocument()
    expect(screen.queryByTestId('dialog-head-icon')).toBeNull()
  })

  it('tints its icon by what it is about', () => {
    const tint = (tone: 'warn' | 'note' | 'stop' | 'ok') => {
      const { unmount } = render(
        <DialogHead titleId="t" title="T" icon={AlertTriangle} tone={tone} />
      )
      const { className } = screen.getByTestId('dialog-head-icon')
      unmount()
      return className
    }
    expect(tint('warn')).toMatch(/amber/)
    expect(tint('note')).toMatch(/sky/)
    // How a check came out: something must be done, or all is well.
    expect(tint('stop')).toMatch(/red/)
    expect(tint('ok')).toMatch(/forest/)
  })
})
