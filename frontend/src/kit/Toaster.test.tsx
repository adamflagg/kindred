import { act, render, screen, waitFor } from '@testing-library/react'
import hotToast from 'react-hot-toast'
import { afterEach, describe, expect, it } from 'vitest'

import { KitToaster } from './Toaster'
import kitDefault, { toast as kitNamed } from './toast'

describe('KitToaster', () => {
  afterEach(() => {
    act(() => {
      hotToast.remove()
    })
  })

  it('shows a success toast with toast-lodge toast-lodge-success and a Dismiss button', async () => {
    render(<KitToaster />)
    act(() => {
      hotToast.success('Saved Emma Johnson')
    })
    const message = await screen.findByText('Saved Emma Johnson')
    const bar = message.closest('.toast-lodge')
    expect(bar).not.toBeNull()
    expect(bar?.className).toContain('toast-lodge-success')
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
  })

  it('loading toasts have no Dismiss button', async () => {
    render(<KitToaster />)
    act(() => {
      hotToast.loading('Working')
    })
    await screen.findByText('Working')
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  it('Dismiss removes the toast', async () => {
    render(<KitToaster />)
    act(() => {
      hotToast.success('Gone soon')
    })
    const btn = await screen.findByRole('button', { name: 'Dismiss' })
    act(() => {
      btn.click()
    })
    await waitFor(() => expect(screen.queryByText('Gone soon')).toBeNull(), { timeout: 3000 })
  })
})

describe('kit/toast', () => {
  it("default and named are react-hot-toast's toast", () => {
    expect(kitDefault).toBe(hotToast)
    expect(kitNamed).toBe(hotToast)
  })
})
