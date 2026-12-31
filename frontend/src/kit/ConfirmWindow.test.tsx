/** `askConfirm`'s window: what it asks, every way to answer it, and what the browser's own box did by stopping the page. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useNavigate } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { askConfirm } from './confirm'
import { ConfirmWindow } from './ConfirmWindow'
import { SideSheet } from './SideSheet'
import { KIT_BTN, KIT_BTN_DANGER } from './tokens'

const DELETE = {
  title: 'Delete “Bug Squad”?',
  message: 'This will remove all 4 campers from the group.',
  confirmLabel: 'Delete Group',
  danger: true,
} as const
const SWITCH = {
  title: 'Switch prompts?',
  message: 'You have unsaved changes.',
  confirmLabel: 'Switch Prompt',
} as const

function Page({ onAnswer }: { onAnswer: (yes: boolean) => void }) {
  const navigate = useNavigate()
  return (
    <>
      <button type="button" onClick={() => void askConfirm(DELETE).then(onAnswer)}>
        Bin
      </button>
      <button type="button" onClick={() => void navigate('/elsewhere')}>
        Leave
      </button>
    </>
  )
}

function open() {
  const onAnswer = vi.fn()
  render(
    <MemoryRouter>
      <Page onAnswer={onAnswer} />
      <ConfirmWindow />
    </MemoryRouter>
  )
  const bin = screen.getByRole('button', { name: 'Bin' })
  bin.focus()
  fireEvent.click(bin)
  return { onAnswer, bin }
}

const button = (name: string) => screen.getByRole('button', { name })
const gone = () => expect(screen.queryByRole('dialog')).toBeNull()

describe('askConfirm', () => {
  it('asks in a window of its own, with everything the question says', () => {
    const native = vi.spyOn(window, 'confirm')
    open()
    expect(screen.getByRole('dialog', { name: DELETE.title })).toHaveTextContent(DELETE.message)
    expect(native).not.toHaveBeenCalled()
    fireEvent.click(button('Cancel'))
  })

  it('is yes on the button that says what it does', async () => {
    const { onAnswer } = open()
    fireEvent.click(button('Delete Group'))
    gone()
    await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(true))
  })

  it.each([
    ['Cancel', () => fireEvent.click(button('Cancel'))],
    ['the X', () => fireEvent.click(button('Close modal'))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['a click outside', () => fireEvent.click(screen.getByTestId('modal-backdrop'))],
  ])('is no on %s', async (_way, answer) => {
    const { onAnswer } = open()
    answer()
    gone()
    await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(false))
  })

  it('has the focus on its main button, and gives it back', async () => {
    const { bin } = open()
    await waitFor(() => expect(button('Delete Group')).toHaveFocus())
    fireEvent.click(button('Cancel'))
    expect(bin).toHaveFocus()
  })

  it('is red only for a question that deletes or clears', () => {
    open()
    expect(button('Delete Group').className).toBe(KIT_BTN_DANGER)
    fireEvent.click(button('Cancel'))
    act(() => void askConfirm(SWITCH))
    expect(button('Switch Prompt').className).toBe(KIT_BTN)
    fireEvent.click(button('Cancel'))
  })

  it('takes no answer from the second half of the double click that opened it', () => {
    const { onAnswer } = open()
    fireEvent.click(button('Delete Group'), { detail: 2 })
    fireEvent.click(screen.getByTestId('modal-backdrop'), { detail: 2 })
    fireEvent.click(button('Cancel'), { detail: 2 })
    fireEvent.click(button('Close modal'), { detail: 2 })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.click(button('Cancel'), { detail: 1 })
    gone()
  })

  it('takes no answer from an Enter still held down from opening it', () => {
    open()
    // False: the press was used up, so the browser clicks nothing.
    expect(fireEvent.keyDown(button('Delete Group'), { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(button('Delete Group'), { key: 'Enter' })).toBe(true)
    fireEvent.click(button('Cancel'))
  })

  it('asks one question at a time, in the order they came', async () => {
    const { onAnswer } = open()
    const second = vi.fn()
    act(() => void askConfirm(SWITCH).then(second))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    fireEvent.click(button('Delete Group'))
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true))
    expect(second).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: SWITCH.title })).toBeInTheDocument()
    await waitFor(() => expect(button('Switch Prompt')).toHaveFocus())
    fireEvent.click(button('Cancel'))
    await waitFor(() => expect(second).toHaveBeenCalledExactlyOnceWith(false))
  })

  it('is no when the page it asked about is left', async () => {
    const { onAnswer } = open()
    fireEvent.click(button('Leave'))
    gone()
    await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(false))
  })

  it('is no for a question still waiting behind it, too, when the page is left', async () => {
    const { onAnswer } = open()
    const second = vi.fn()
    act(() => void askConfirm(SWITCH).then(second))
    fireEvent.click(button('Leave'))
    gone()
    await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(false))
    await waitFor(() => expect(second).toHaveBeenCalledExactlyOnceWith(false))
  })

  it('stands over the solver window (z-9999), which is open while it asks', () => {
    open()
    expect(screen.getByRole('dialog').className).toContain('z-[10000]')
    fireEvent.click(button('Cancel'))
  })

  it('keeps the side sheet under it open on Escape', async () => {
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <SideSheet open onClose={onClose}>
          <button type="button" onClick={() => void askConfirm(DELETE)}>
            Bin
          </button>
        </SideSheet>
        <ConfirmWindow />
      </MemoryRouter>
    )
    const user = userEvent.setup()
    await user.click(button('Bin'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: DELETE.title })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
