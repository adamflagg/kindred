import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { hasOpenModal } from '../../kit/modalStack'
import { session } from '../../test/explorerSession'
import type { Session } from './lineageIndex'
import { MoreMenu } from './MoreMenu'
import { PAYLOAD } from './testPayload'

const A = '2027:9100001'
const winter = session(2027, 9100070, { name: 'Winter Weekend', start_date: '2027-01-14' })

/** The page: a More button that opens and closes the menu. */
function Page({
  id = A,
  sessions = PAYLOAD.sessions,
  saving = false,
  onEdit = () => Promise.resolve(),
}: {
  id?: string
  sessions?: Session[]
  saving?: boolean
  onEdit?: (request: unknown) => Promise<void>
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          const el = e.currentTarget
          setAnchor((was) => (was === el ? null : el))
        }}
      >
        <span>More</span>
      </button>
      <p>elsewhere</p>
      {anchor && (
        <MoreMenu
          data={{ ...PAYLOAD, sessions }}
          id={id}
          anchor={anchor}
          saving={saving}
          onEdit={onEdit}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  )
}
const opener = () => screen.getByText('More')
/** As a mouse does it. */
const press = (el: Element) => {
  fireEvent.mouseDown(el)
  fireEvent.mouseUp(el)
  fireEvent.click(el)
}
const menu = () => screen.queryByRole('menu')
const rows = () =>
  screen
    .getAllByRole('menuitem')
    .map((r) => r.firstElementChild?.nextElementSibling?.firstChild?.textContent)

describe('MoreMenu', () => {
  it('names the session and offers the markers', () => {
    render(<Page />)
    press(opener())
    expect(menu()).toHaveTextContent('Session A, 2027')
    expect(rows()).toEqual(['Mark placeholder', 'Mark duplicate'])
  })

  it('offers Clear marker on a placeholder, and the winter row on a January start', () => {
    const { unmount } = render(<Page id="2027:9100008" />)
    press(opener())
    expect(rows()).toEqual(['Clear marker', 'Mark duplicate'])
    unmount()
    render(<Page id={winter.id} sessions={[winter]} />)
    press(opener())
    expect(rows()).toEqual(['Mark placeholder', 'Mark duplicate', 'Filed a season late…'])
  })

  it('sends the row’s edit and closes', () => {
    const onEdit = vi.fn(() => Promise.resolve())
    render(<Page onEdit={onEdit} />)
    press(opener())
    press(screen.getByText('Mark duplicate'))
    expect(onEdit.mock.calls).toEqual([[{ action: 'mark_duplicate', year: 2027, cm_id: 9100001 }]])
    expect(menu()).toBeNull()
  })

  it('asks which season first for the winter row', () => {
    const onEdit = vi.fn(() => Promise.resolve())
    render(<Page id={winter.id} sessions={[winter]} onEdit={onEdit} />)
    press(opener())
    press(screen.getByText('Filed a season late…'))
    expect(menu()).toBeNull()
    expect(onEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('2026, the winter before'))
    fireEvent.click(screen.getByRole('button', { name: 'Count it toward 2026' }))
    expect(onEdit.mock.calls).toEqual([
      [{ action: 'set_season', year: 2027, cm_id: 9100070, lineage_season: 2026 }],
    ])
  })

  it('closes on a second click of its own button, and does not come back', () => {
    render(<Page />)
    press(opener())
    fireEvent.mouseDown(opener())
    expect(menu()).toBeInTheDocument()
    fireEvent.click(opener())
    expect(menu()).toBeNull()
  })

  it('closes on a mousedown elsewhere, not on one inside', () => {
    render(<Page />)
    press(opener())
    fireEvent.mouseDown(screen.getByText('Mark duplicate'))
    expect(menu()).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('elsewhere'))
    expect(menu()).toBeNull()
  })

  it('holds the keys while it is open, and Escape closes it', () => {
    render(<Page />)
    expect(hasOpenModal()).toBe(false)
    press(opener())
    expect(hasOpenModal()).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(menu()).toBeNull()
    expect(hasOpenModal()).toBe(false)
  })

  it('has every row off while a save runs', () => {
    render(<Page id={winter.id} sessions={[winter]} saving />)
    press(opener())
    for (const row of screen.getAllByRole('menuitem')) expect(row).toBeDisabled()
  })

  it('closes when a refetch no longer has the session', () => {
    const { rerender } = render(<Page />)
    press(opener())
    rerender(<Page sessions={[winter]} />)
    expect(menu()).toBeNull()
    press(opener())
    expect(menu()).toBeNull()
  })
})
