import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { session } from '../../test/explorerSession'
import type { Session } from './lineageIndex'
import { PAYLOAD } from './testPayload'
import { WinterSeasonDialog } from './WinterSeasonDialog'

const ID = '2028:9100070'
const winter = (over: Partial<Session> = {}) =>
  session(2028, 9100070, {
    name: 'Winter Weekend',
    start_date: '2028-01-14',
    end_date: '2028-01-17',
    ...over,
  })

function setup(s: Session = winter(), saving = false) {
  const props = { id: ID, saving, onEdit: vi.fn(() => Promise.resolve()), onClose: vi.fn() }
  const view = render(<WinterSeasonDialog data={{ ...PAYLOAD, sessions: [s] }} {...props} />)
  return {
    ...props,
    again: (sessions: Session[]) =>
      view.rerender(<WinterSeasonDialog data={{ ...PAYLOAD, sessions }} {...props} />),
  }
}
const go = (year: number) => screen.getByRole('button', { name: `Count it toward ${year}` })
const set = (lineage_season: number | null) => [
  { action: 'set_season', year: 2028, cm_id: 9100070, lineage_season },
]

describe('WinterSeasonDialog', () => {
  it('asks between the winter before and the season it is filed in', () => {
    setup()
    expect(
      screen.getByRole('dialog', { name: 'Which season does it count toward?' })
    ).toBeInTheDocument()
    expect(screen.getByText('2027, the winter before')).toBeInTheDocument()
    expect(
      screen.getByText(
        'It starts Jan 14, 2028: the 2027–28 winter. Its numbers pair with 2026 and 2028.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /2028, where CampMinder filed it/ })).toBeChecked()
    expect(go(2028)).toBeDisabled()
  })

  it('only asks, so its top is blue', () => {
    setup()
    expect(screen.getByTestId('dialog-head')).toHaveClass('from-sky-500/15')
    expect(screen.getByTestId('dialog-head-icon')).toHaveClass('bg-sky-500')
  })

  it('counts it toward the season before, and closes first', () => {
    const { onEdit, onClose } = setup()
    fireEvent.click(screen.getByText('2027, the winter before'))
    fireEvent.click(go(2027))
    expect(onEdit.mock.calls).toEqual([set(2027)])
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(
      onEdit.mock.invocationCallOrder[0] ?? 0
    )
  })

  it('takes the setting off with null: the server refuses the season it is filed in', () => {
    const { onEdit } = setup(winter({ season: 2027 }))
    expect(screen.getByRole('radio', { name: /2027, the winter before/ })).toBeChecked()
    expect(go(2027)).toBeDisabled()
    fireEvent.click(screen.getByText('2028, where CampMinder filed it'))
    fireEvent.click(go(2028))
    expect(onEdit.mock.calls).toEqual([set(null)])
  })

  it('names a winter only for a winter start', () => {
    setup(winter({ season: 2027, start_date: '2028-06-01' }))
    expect(screen.getByText('Its numbers pair with 2026 and 2028.')).toBeInTheDocument()
  })

  it('sends nothing on Cancel, or while a save runs', () => {
    const { onEdit, onClose } = setup(winter(), true)
    fireEvent.click(screen.getByText('2027, the winter before'))
    expect(go(2027)).toBeDisabled()
    fireEvent.click(screen.getByText('Cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('closes when a refetch no longer has the session', () => {
    const { again, onClose } = setup()
    again([winter({ name: 'Winter Weekend 2' })])
    expect(screen.getByText('Winter Weekend 2')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    again([])
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
