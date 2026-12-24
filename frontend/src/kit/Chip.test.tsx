import { createRef } from 'react'
import { MemoryRouter } from 'react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Chip, ChipButton, ChipLink, ChipTip } from './Chip'
import { CHIP_SHAPES, CHIP_TONES } from './chipLooks'

describe('Chip', () => {
  it('draws shape, tone and placement as one class list', () => {
    render(
      <Chip shape="pill" tone="stone" className="ml-1.5">
        new
      </Chip>
    )
    const el = screen.getByText('new')
    expect(el.tagName).toBe('SPAN')
    expect(el.className).toBe(`${CHIP_SHAPES.pill} ${CHIP_TONES.stone} ml-1.5`)
  })

  it('leaves no trailing space without tone or placement', () => {
    render(<Chip shape="pill">plain</Chip>)
    expect(screen.getByText('plain').className).toBe(CHIP_SHAPES.pill)
  })

  it('renders as li or div when asked', () => {
    render(
      <>
        <Chip shape="pill" as="li">
          item
        </Chip>
        <Chip shape="pill" as="div">
          block
        </Chip>
      </>
    )
    expect(screen.getByText('item').tagName).toBe('LI')
    expect(screen.getByText('block').tagName).toBe('DIV')
  })

  it('passes title, style, aria-label and data-testid through', () => {
    render(
      <Chip
        shape="pill"
        title="Why"
        style={{ color: 'red' }}
        aria-label="label"
        data-testid="chip-x"
      >
        x
      </Chip>
    )
    const el = screen.getByTestId('chip-x')
    expect(el).toHaveAttribute('title', 'Why')
    expect(el).toHaveAttribute('aria-label', 'label')
    expect(el.style.color).toBe('red')
  })

  it('ChipButton is a type=button that fires onClick, honours disabled and forwards ref', () => {
    const onClick = vi.fn()
    const ref = createRef<HTMLButtonElement>()
    const { rerender } = render(
      <ChipButton ref={ref} shape="pill" tone="stone" onClick={onClick}>
        go
      </ChipButton>
    )
    const btn = screen.getByRole('button', { name: 'go' })
    expect(btn).toHaveAttribute('type', 'button')
    expect(ref.current).toBe(btn)
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
    rerender(
      <ChipButton shape="pill" disabled onClick={onClick}>
        go
      </ChipButton>
    )
    expect(screen.getByRole('button', { name: 'go' })).toBeDisabled()
  })

  it('ChipLink is an anchor to its route with the chip classes and title', () => {
    render(
      <MemoryRouter>
        <ChipLink shape="list" tone="sky" to="/summer/session/x/board" title="Open the board">
          Cabin 1
        </ChipLink>
      </MemoryRouter>
    )
    const a = screen.getByRole('link', { name: 'Cabin 1' })
    expect(a).toHaveAttribute('href', '/summer/session/x/board')
    expect(a).toHaveAttribute('title', 'Open the board')
    expect(a.className).toContain('rounded-full')
    expect(a.className).toContain('text-sky-700')
  })
  it('ChipTip puts the chip classes on the Tooltip trigger', () => {
    render(
      <ChipTip content="Why" shape="pill" tone="stone">
        Merged
      </ChipTip>
    )
    const trigger = screen.getByText('Merged')
    expect(trigger.className).toContain('rounded-full')
    expect(trigger.className).toContain('bg-stone-200')
  })

  it('draws the weekend need chip as a Tooltip trigger when it has a title', () => {
    render(
      <ChipTip content="Needs a bed" shape="pill" tone="red">
        Need
      </ChipTip>
    )
    const trigger = screen.getByText('Need')
    expect(trigger.className).toContain('truncate')
    expect(trigger.className).toContain(CHIP_TONES.red)
  })

  it('draws the role chip as a button', () => {
    render(
      <ChipButton shape="role" tone="ok">
        Staff
      </ChipButton>
    )
    const btn = screen.getByRole('button', { name: 'Staff' })
    expect(btn.className).toContain(`${CHIP_SHAPES.role} ${CHIP_TONES.ok}`)
  })

  it('answers the pointer only where it can be clicked', () => {
    render(
      <MemoryRouter>
        <Chip shape="pill" tone="stone">
          label
        </Chip>
        <ChipButton shape="pill" tone="stone">
          opens
        </ChipButton>
        <ChipLink shape="pill" tone="stone" to="/">
          goes
        </ChipLink>
      </MemoryRouter>
    )
    expect(screen.getByText('label').className).not.toContain('hover:')
    for (const word of ['opens', 'goes'])
      expect(screen.getByText(word)).toHaveClass('cursor-pointer', 'hover:brightness-95')
  })

  it('is one row when it holds an icon, with the icon at one size', () => {
    render(
      <Chip shape="pill" tone="ok">
        <svg data-testid="icon" className="h-3.5 w-3.5" />
        Cabin
      </Chip>
    )
    expect(screen.getByText('Cabin')).toHaveClass(
      'has-[>*]:inline-flex',
      'has-[>*]:items-center',
      'has-[>*]:gap-1',
      '[&_svg]:size-3'
    )
  })
})
