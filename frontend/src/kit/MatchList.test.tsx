import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MatchHead, MatchRow, MatchSearch } from './MatchList'

describe('MatchRow', () => {
  const row = (over: Partial<Parameters<typeof MatchRow>[0]> = {}) => (
    <MatchRow title="Session A" detail="name 80% alike" score={0.8} onPick={onPick} {...over} />
  )
  const onPick = vi.fn()

  it('is one button: a name, why it fits, and how well', () => {
    render(row())
    const button = screen.getByRole('button')
    expect(button).toHaveTextContent('Session Aname 80% alike')
    expect(screen.getByTestId('match-score').style.width).toBe('80%')
    fireEvent.click(button)
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  it('tags the best and the current one', () => {
    render(row({ best: 'Best match', current: 'Current link' }))
    expect(screen.getByText('Best match')).toBeInTheDocument()
    expect(screen.getByText('Current link')).toBeInTheDocument()
  })

  it('marks the row the keys are on, and is off while disabled', () => {
    const { rerender } = render(row())
    const rest = screen.getByRole('button').className
    rerender(row({ active: true, disabled: true }))
    expect(screen.getByRole('button').className).not.toBe(rest)
    expect(screen.getByRole('button')).toBeDisabled()
  })

  it('never draws a score outside the meter', () => {
    render(row({ score: 1.4 }))
    expect(screen.getByTestId('match-score').style.width).toBe('100%')
  })
})

describe('MatchSearch and MatchHead', () => {
  it('passes the field its own props, and heads a list', () => {
    const onChange = vi.fn()
    render(
      <>
        <MatchSearch placeholder="Search" onChange={onChange} />
        <MatchHead>Likely matches</MatchHead>
      </>
    )
    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'q' } })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Likely matches')).toBeInTheDocument()
  })
})
