import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { unlinked } from '../../test/explorerSession'
import type { DragSlotProps } from './DragSlot'
import { PAYLOAD } from './testPayload'
import { ToLinkRail, type ToLinkRailProps } from './ToLinkRail'

const DATA = {
  ...PAYLOAD,
  sessions: [
    ...PAYLOAD.sessions,
    unlinked(2027, 9100041, { name: 'Quest 2', tab: 'quest', order: 20 }),
    unlinked(2025, 9100042, { name: 'Session Old', order: 9 }),
  ],
}
const DONE = {
  ...PAYLOAD,
  sessions: PAYLOAD.sessions.filter((s) => s.state !== 'to_link' && !s.check),
}

function setup(over: Partial<Omit<ToLinkRailProps, 'onOpen'>> = {}) {
  const props = {
    data: DATA,
    right: 2027,
    tab: 'summer',
    maxHeight: 600,
    saving: false,
    onOpen: vi.fn<(id?: string) => void>(),
    ...over,
  }
  render(<ToLinkRail {...props} />)
  return props
}

describe('ToLinkRail', () => {
  it('shows the count, a chip for each item of the season, and how many wait from earlier', () => {
    setup()
    expect(screen.getByTestId('queue-count')).toHaveTextContent('3')
    expect(screen.getByText('to link')).toBeInTheDocument()
    expect(screen.getByText('2027')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'SF' })).toHaveAttribute('title', 'Session F, 2027')
    expect(screen.getByRole('button', { name: 'SG' })).toHaveAttribute(
      'title',
      'Session G Too, 2027: renamed, still linked'
    )
    expect(screen.getByRole('button', { name: 'Q2' })).toBeInTheDocument()
    expect(screen.getByText('earlier').previousSibling).toHaveTextContent('1')
    expect(screen.getByTitle('1 left over from earlier seasons')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'SO' })).toBeNull()
  })

  it('ticks a season with nothing left', () => {
    setup({ data: DONE })
    expect(screen.getByTestId('queue-tick')).toBeInTheDocument()
    expect(screen.getByText('linked')).toBeInTheDocument()
    expect(screen.queryByText('earlier')).toBeNull()
    expect(
      screen.getByTitle('Every 2027 session is linked or marked new. Click to open the list.')
    ).toBeInTheDocument()
  })

  it('opens from anywhere on it, once a click, and a chip says which item', () => {
    const { onOpen } = setup()
    fireEvent.click(screen.getByTitle('3 to link in 2027. Click to open the list.'))
    expect(onOpen.mock.calls).toEqual([[]])
    fireEvent.click(screen.getByRole('button', { name: 'Open the list' }))
    expect(onOpen).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Q2' }))
    expect(onOpen).toHaveBeenCalledTimes(3)
    expect(onOpen).toHaveBeenLastCalledWith('2027:9100041')
  })

  it('gives a chip its drag only where the item can be dragged and nothing is saving', () => {
    const Slot = ({ children }: DragSlotProps) => children({ drag: { lang: 'grab' } })
    setup({ Drag: Slot })
    expect(screen.getByRole('button', { name: 'SF' })).toHaveAttribute('lang', 'grab')
    expect(screen.getByRole('button', { name: 'SG' })).not.toHaveAttribute('lang')
    expect(screen.getByRole('button', { name: 'Q2' })).not.toHaveAttribute('lang')
  })

  it('has no drag while saving', () => {
    const Slot = ({ children }: DragSlotProps) => children({ drag: { lang: 'grab' } })
    setup({ Drag: Slot, saving: true })
    expect(screen.getByRole('button', { name: 'SF' })).not.toHaveAttribute('lang')
  })
})
