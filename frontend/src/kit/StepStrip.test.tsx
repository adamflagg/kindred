import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ClipboardCheck, Wand2 } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'

import { Step, StepButton, StepStrip } from './StepStrip'

/** The joined arrow of buttons (owner, 2026-12-28, question 287: "2 without numbers"). */
describe('StepStrip', () => {
  it('joins its steps in one shape, each with its colour and its icon and no number', () => {
    const { container } = render(
      <StepStrip>
        <Step tone="gold">
          <StepButton icon={<ClipboardCheck />}>Pre-Check</StepButton>
        </Step>
        <Step tone="white">
          <StepButton icon={<Wand2 />}>Optimize</StepButton>
        </Step>
      </StepStrip>
    )
    const strip = container.firstElementChild!
    expect(strip.children).toHaveLength(2)
    expect(strip.children[0]).toHaveClass('bg-accent', 'text-accent-foreground')
    expect(strip.children[1]).toHaveClass('bg-white', 'text-forest-800')
    expect(strip.querySelectorAll('svg')).toHaveLength(2)
    expect(strip.textContent).toBe('Pre-CheckOptimize')
  })

  it('presses each button on its own, also two in one step, and dims a step that is busy', async () => {
    const run = vi.fn()
    const pick = vi.fn()
    render(
      <StepStrip>
        <Step tone="white" busy>
          <StepButton part="main" onClick={run}>
            Optimize
          </StepButton>
          <StepButton part="more" onClick={pick}>
            1m
          </StepButton>
        </Step>
      </StepStrip>
    )
    await userEvent.click(screen.getByRole('button', { name: '1m' }))
    expect(pick).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '1m' }).parentElement).toHaveClass('opacity-70')
    expect(screen.getByRole('button', { name: 'Optimize' })).toHaveAttribute('type', 'button')
  })
})
