import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import OptimizeBunksButton from './OptimizeBunksButton'

function makeProps(overrides: Partial<Parameters<typeof OptimizeBunksButton>[0]> = {}) {
  return {
    isSolving: false,
    isApplyingResults: false,
    onRunSolver: vi.fn(),
    respectLocks: false,
    onRespectLocksChange: vi.fn(),
    lockedCount: 0,
    unlockedCount: 0,
    ...overrides,
  }
}

describe('OptimizeBunksButton — partial re-solve controls (Stream C)', () => {
  // Stream C removed the "Allow up to 13 per cabin" checkbox entirely.
  // The smart orchestrator auto-uses overflow only when strict 12-cap is
  // infeasible, minimally — no staff opt-in required.

  // A. lockedCount=0 → main button text is "Optimize"
  it('A: shows "Optimize" when lockedCount=0', () => {
    render(<OptimizeBunksButton {...makeProps({ lockedCount: 0, unlockedCount: 0 })} />)
    expect(screen.getByText('Optimize')).toBeInTheDocument()
  })

  // B. Locked cabins → "Solve" (partial re-solve), whatever the friend-group box says: a cabin lock
  // holds in every run (#1609, tests/unit/api/test_solver_runner_cabin_locks.py).
  it.each([true, false])('B: shows "Solve" when cabins are locked (box %s)', (respectLocks) => {
    render(
      <OptimizeBunksButton {...makeProps({ respectLocks, lockedCount: 3, unlockedCount: 5 })} />
    )
    expect(screen.getByText('Solve')).toBeInTheDocument()
    expect(screen.queryByText('Optimize')).not.toBeInTheDocument()
    expect(screen.queryByText(/re-solve unlocked/i)).not.toBeInTheDocument()
  })

  // C. The open menu then says how many cabins stay and how many are solved again.
  it.each([true, false])('C: shows the locked-scope footer (box %s)', (respectLocks) => {
    render(
      <OptimizeBunksButton {...makeProps({ respectLocks, lockedCount: 3, unlockedCount: 5 })} />
    )
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    expect(screen.getByText(/Locked 3 · Re-solving 5/)).toBeInTheDocument()
  })

  it('D: shows no scope footer when no cabin is locked', () => {
    render(<OptimizeBunksButton {...makeProps({ respectLocks: true, unlockedCount: 8 })} />)
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    expect(screen.queryByText(/Re-solving/)).not.toBeInTheDocument()
  })

  // E. The box only decides about friend groups, so it says so.
  it('E: names the box after the friend groups it keeps together', async () => {
    const onRespectLocksChange = vi.fn()
    render(<OptimizeBunksButton {...makeProps({ respectLocks: true, onRespectLocksChange })} />)
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    const box = screen.getByRole('checkbox', { name: 'Keep friend groups together' })
    expect(box).toBeChecked()
    await userEvent.click(box)
    expect(onRespectLocksChange).toHaveBeenCalledWith(false)
  })

  it('closes the time menu on a second press of its arrow', async () => {
    // A real press: the mousedown must not close the menu for the click to open it again.
    render(<OptimizeBunksButton {...makeProps({})} />)
    const arrow = screen.getByLabelText('Select optimization level')
    await userEvent.click(arrow)
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.click(arrow)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('closes the time menu when Optimize is pressed, so it does not lie over the progress window', async () => {
    const props = makeProps({})
    render(<OptimizeBunksButton {...props} />)
    await userEvent.click(screen.getByLabelText('Select optimization level'))
    await userEvent.click(screen.getByRole('button', { name: /optimize bunks/i }))
    expect(props.onRunSolver).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })
})

describe('OptimizeBunksButton in a low window', () => {
  it('keeps its levels in the window, scrolling inside', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(700)
    const { container } = render(<OptimizeBunksButton {...makeProps()} />)
    for (const button of container.querySelectorAll('button'))
      button.getBoundingClientRect = () => new DOMRect(400, 160, 100, 30)
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    // 768 - 190 - 4 - 8
    expect(screen.getByLabelText('Optimization levels').style.maxHeight).toBe('566px')
    height.mockRestore()
  })
})
