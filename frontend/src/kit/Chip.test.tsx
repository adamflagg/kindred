import { createRef } from 'react'
import { MemoryRouter } from 'react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Chip, ChipButton, ChipLink, ChipTip } from './Chip'
import { CHIP_SHAPES } from './chipLooks'

describe('Chip', () => {
  it('draws shape, tone and placement as one class list', () => {
    render(
      <Chip shape="full-2x0.5-xs-m" tone="muted.muted-foreground.nodark" className="ml-1.5">
        new
      </Chip>
    )
    const el = screen.getByText('new')
    expect(el.tagName).toBe('SPAN')
    expect(el.className).toBe(
      'rounded-full px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground ml-1.5'
    )
  })

  it('leaves no trailing space without tone or placement', () => {
    render(<Chip shape="r-1.5x0.5-xs">plain</Chip>)
    expect(screen.getByText('plain').className).toBe(CHIP_SHAPES['r-1.5x0.5-xs'])
  })

  it('renders as li or div when asked', () => {
    render(
      <>
        <Chip shape="r-1.5x0.5-xs" as="li">
          item
        </Chip>
        <Chip shape="r-1.5x0.5-xs" as="div">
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
        shape="r-1.5x0.5-xs"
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
      <ChipButton
        ref={ref}
        shape="full-2.5x0.5-xs-m+border"
        tone="muted.muted-foreground.nodark"
        onClick={onClick}
      >
        go
      </ChipButton>
    )
    const btn = screen.getByRole('button', { name: 'go' })
    expect(btn).toHaveAttribute('type', 'button')
    expect(ref.current).toBe(btn)
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
    rerender(
      <ChipButton shape="full-2.5x0.5-xs-m+border" disabled onClick={onClick}>
        go
      </ChipButton>
    )
    expect(screen.getByRole('button', { name: 'go' })).toBeDisabled()
  })

  it('ChipLink is an anchor to its route with the chip classes and title', () => {
    render(
      <MemoryRouter>
        <ChipLink
          shape="lg-3x1.5-sm-sb+f+border+duration-150+gap-1.5+hover-shadow-md+transition-all"
          tone="sky-50.sky-700.b-sky-200.d-sky-900_40.sky-300"
          to="/summer/session/x/board"
          title="Open the board"
        >
          Cabin 1
        </ChipLink>
      </MemoryRouter>
    )
    const a = screen.getByRole('link', { name: 'Cabin 1' })
    expect(a).toHaveAttribute('href', '/summer/session/x/board')
    expect(a).toHaveAttribute('title', 'Open the board')
    expect(a.className).toContain('rounded-lg')
    expect(a.className).toContain('text-sky-700')
  })
  it('ChipTip puts the chip classes on the Tooltip trigger', () => {
    render(
      <ChipTip content="Why" shape="full-2x0.5-xs-m" tone="muted.muted-foreground.nodark">
        Merged
      </ChipTip>
    )
    const trigger = screen.getByText('Merged')
    expect(trigger.className).toContain('rounded-full')
    expect(trigger.className).toContain('bg-muted')
  })

  it('draws the weekend need chip as a Tooltip trigger when it has a title', () => {
    render(
      <ChipTip
        content="Needs a bed"
        shape="full-1.5x0.5-xs-sb+f+nowrap"
        tone="red-100.red-800.d-red-950_50.red-300"
      >
        Need
      </ChipTip>
    )
    const trigger = screen.getByText('Need')
    expect(trigger.className).toContain('whitespace-nowrap')
    expect(trigger.className).toContain(
      'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300'
    )
  })

  it('draws the role chip as a button', () => {
    render(
      <ChipButton shape="md-2x0.5-12.5-m+leading-18+nowrap" tone="primary_12.primary.nodark.hov">
        Staff
      </ChipButton>
    )
    const btn = screen.getByRole('button', { name: 'Staff' })
    expect(btn.className).toBe(
      'rounded-md px-2 py-0.5 text-[12.5px] leading-[18px] font-medium whitespace-nowrap bg-primary/12 text-primary hover:bg-primary/20'
    )
  })
})
