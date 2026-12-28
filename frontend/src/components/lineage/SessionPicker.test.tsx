import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Modal } from '../../kit/Modal'
import { session, unlinked } from '../../test/explorerSession'
import type { Session } from './lineageIndex'
import { SessionPicker, type SessionPickerProps } from './SessionPicker'
import { PAYLOAD } from './testPayload'

const F = '2027:9100016'
const withSessions = (sessions: Session[]) => ({ ...PAYLOAD, sessions })

function setup(over: Partial<Omit<SessionPickerProps, 'onEdit' | 'onClose'>> = {}) {
  const props = {
    data: PAYLOAD,
    id: F,
    saving: false,
    onEdit: vi.fn(() => Promise.resolve()),
    onClose: vi.fn(),
    ...over,
  }
  const view = render(<SessionPicker {...props} />)
  return {
    ...props,
    again: (next: Partial<SessionPickerProps>) =>
      view.rerender(<SessionPicker {...props} {...next} />),
  }
}
const box = () => screen.getByRole('textbox')
const type = (value: string) => fireEvent.change(box(), { target: { value } })
const key = (k: string) => fireEvent.keyDown(box(), { key: k })
const rows = () =>
  screen
    .getAllByTestId('match-score')
    .map((m) => m.closest('button')?.querySelector('[title]')?.textContent)
const linkTo = (target: { year: number; cm_id: number }) => ({
  action: 'link',
  year: 2027,
  cm_id: 9100016,
  target,
})

describe('SessionPicker', () => {
  it('asks what the session continues, in three sections', () => {
    setup({
      data: withSessions([
        ...PAYLOAD.sessions,
        session(2025, 9100060, { name: 'Session Z', order: 9, prev: [], state: 'new' }),
      ]),
    })
    expect(screen.getByRole('dialog', { name: 'Link Session F' })).toBeInTheDocument()
    expect(
      screen.getByText('2027, At Camp, 5 nights. Choose the 2026 session it continues.')
    ).toBeInTheDocument()
    expect(screen.getByText('Likely matches in 2026')).toBeInTheDocument()
    expect(screen.getByText('Everything else in 2026')).toBeInTheDocument()
    expect(screen.getByText('Skip a season: At Camp sessions from 2025')).toBeInTheDocument()
    expect(rows()[0]).toBe('Session F')
    expect(screen.getByText('Best match')).toBeInTheDocument()
    expect(screen.queryByText('Current link')).toBeNull()
  })

  it('only lets you pick, so its top is blue, with a link for its mark', () => {
    setup()
    expect(screen.getByTestId('dialog-head')).toHaveClass('from-sky-500/15')
    const mark = screen.getByTestId('dialog-head-icon')
    expect(mark).toHaveClass('bg-sky-500')
    expect(mark.querySelector('svg')).toHaveClass('lucide-link-2')
  })

  it('puts the cursor in the search field', async () => {
    setup()
    await waitFor(() => expect(box()).toHaveFocus())
  })

  it('links the row that is clicked, and closes first', () => {
    const { onEdit, onClose } = setup()
    fireEvent.click(screen.getByText('Session C'))
    expect(onEdit.mock.calls).toEqual([[linkTo({ year: 2026, cm_id: 9100003 })]])
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(
      onEdit.mock.invocationCallOrder[0] ?? 0
    )
  })

  it('moves with the arrow keys, stops at both ends, and links with Enter', () => {
    const { onEdit, data } = setup()
    const names = rows()
    key('ArrowUp')
    key('ArrowDown')
    key('ArrowDown')
    key('ArrowUp')
    key('Enter')
    const second = data.sessions.find((s) => s.season === 2026 && s.name === names[1])
    expect(onEdit).toHaveBeenLastCalledWith(linkTo({ year: 2026, cm_id: second?.cm_id ?? 0 }))
    for (let i = 0; i < names.length + 3; i++) key('ArrowDown')
    key('Enter')
    const last = data.sessions.find((s) => s.name === names[names.length - 1] && s.season < 2027)
    expect(onEdit).toHaveBeenLastCalledWith(
      linkTo({ year: last?.season ?? 0, cm_id: last?.cm_id ?? 0 })
    )
  })

  it('searches by name and by tab, and starts again at the first row', () => {
    const { onEdit } = setup()
    key('ArrowDown')
    type('trip')
    expect(rows()).toEqual(['Trip South'])
    type('TEEN')
    expect(rows()).toEqual(['Trip South'])
    key('Enter')
    expect(onEdit).toHaveBeenLastCalledWith(linkTo({ year: 2026, cm_id: 9100031 }))
    type('nothing like it')
    expect(screen.getByText('No 2026 session matches “nothing like it”.')).toBeInTheDocument()
    key('Enter')
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('is the same dialog for a linked session, and says which link it has now', () => {
    const { onEdit } = setup({ id: '2027:9100012' })
    const current = screen.getByText('Current link').closest('button')
    expect(current).toHaveTextContent('Session B')
    if (current) fireEvent.click(current)
    expect(onEdit).toHaveBeenCalledWith({
      action: 'link',
      year: 2027,
      cm_id: 9100012,
      target: { year: 2026, cm_id: 9100002 },
    })
  })

  it('marks it new from its foot, except when it already is', () => {
    const { onEdit, onClose, again } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'New this year' }))
    expect(onEdit).toHaveBeenCalledWith({ action: 'new', year: 2027, cm_id: 9100016 })
    expect(onClose).toHaveBeenCalledTimes(1)
    again({
      data: withSessions(
        PAYLOAD.sessions.map((s) => (s.id === F ? { ...s, state: 'new' as const } : s))
      ),
    })
    expect(screen.queryByRole('button', { name: 'New this year' })).toBeNull()
  })

  it('keeps Enter on the same session when the data changes under it', () => {
    const { onEdit, again } = setup()
    // A closer match arrives and takes the first place.
    const f = PAYLOAD.sessions.find((s) => s.id === '2026:9100006')
    const twin = session(2026, 9100070, { name: 'Session F', order: 0, prev: [], state: 'new' })
    again({
      data: withSessions([
        ...PAYLOAD.sessions.map((s) => (s === f ? { ...s, name: 'Session F old' } : s)),
        twin,
      ]),
    })
    expect(rows()[0]).toBe('Session F')
    key('Enter')
    expect(onEdit).toHaveBeenLastCalledWith(linkTo({ year: 2026, cm_id: 9100006 }))
  })

  it('links nothing on Enter when the highlighted session is gone', () => {
    const { onEdit, again } = setup()
    again({ data: withSessions(PAYLOAD.sessions.filter((s) => s.id !== '2026:9100006')) })
    key('Enter')
    expect(onEdit).not.toHaveBeenCalled()
    key('ArrowDown')
    key('Enter')
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('closes when its own session is gone', () => {
    const { onClose, again } = setup()
    expect(onClose).not.toHaveBeenCalled()
    again({ data: withSessions(PAYLOAD.sessions.filter((s) => s.id !== F)) })
    expect(onClose).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('switches off every edit while saving, Enter too', () => {
    const { onEdit } = setup({ saving: true })
    for (const m of screen.getAllByTestId('match-score')) expect(m.closest('button')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'New this year' })).toBeDisabled()
    key('Enter')
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('closes alone, by Escape or its scrim, when it is over another layer', () => {
    const under = vi.fn()
    function Two() {
      const [open, setOpen] = useState(false)
      return (
        <Modal isOpen onClose={under} title="Under">
          <button type="button" onClick={() => setOpen(true)}>
            Pick
          </button>
          {open && (
            <SessionPicker
              data={withSessions([unlinked(2027, 9100016), session(2026, 9100006)])}
              id={F}
              saving={false}
              onEdit={() => Promise.resolve()}
              onClose={() => setOpen(false)}
            />
          )}
        </Modal>
      )
    }
    render(<Two />)
    fireEvent.click(screen.getByText('Pick'))
    expect(screen.getByRole('textbox')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(under).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Pick'))
    const scrims = screen.getAllByTestId('modal-backdrop')
    fireEvent.click(scrims[scrims.length - 1]!)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(under).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(under).toHaveBeenCalledTimes(1)
  })
})
