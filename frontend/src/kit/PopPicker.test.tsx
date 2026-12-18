import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  PopPickerBox,
  PopPickerButton,
  PopPickerFieldRow,
  PopPickerPanel,
  PopPickerRow,
} from './PopPicker'
import { KIT_PICKER } from './tokens'

const sorted = (s: string | null) => (s ?? '').split(/\s+/).filter(Boolean).sort()
const toks = (s: string) => sorted(s)

const BOX = { kit: 'relative inline-flex flex-none', inline: 'relative' } as const
const PANEL = {
  choices:
    'bg-card text-foreground border-border absolute top-[calc(100%+4px)] left-0 z-[70] flex w-max min-w-full flex-col rounded-[10px] border p-1 shadow-lg',
  dates:
    'bg-card text-foreground border-border absolute top-[calc(100%+4px)] left-0 z-[70] flex w-max flex-col rounded-[10px] border p-1.5 shadow-lg',
  inline: 'bg-popover border-border absolute z-[60] mt-1 w-48 rounded-md border shadow-lg',
} as const
const CHOICE =
  'hover:bg-muted relative flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2.5 pl-[22px] text-left text-[12.5px] leading-[18px] whitespace-nowrap'
const ROW = {
  choice: CHOICE,
  clear:
    'text-muted-foreground hover:bg-muted border-border mt-1 cursor-pointer rounded-md border-t px-2 py-1 text-left text-[12.5px]',
  inline: 'hover:bg-muted w-full px-3 py-2 text-left text-sm transition-colors',
} as const
const INLINE_BUTTON =
  'inline-flex items-center gap-1 rounded px-2 py-1 text-sm transition-colors hover:bg-muted hover:border-border border border-transparent w-full max-w-full justify-between'

describe('PopPicker', () => {
  it.each(['kit', 'inline'] as const)(
    'box %s carries today’s classes and passes ref through',
    (look) => {
      const ref = createRef<HTMLDivElement>()
      render(
        <PopPickerBox ref={ref} look={look} data-testid="b">
          x
        </PopPickerBox>
      )
      const el = screen.getByTestId('b')
      expect(ref.current).toBe(el)
      expect(sorted(el.getAttribute('class'))).toEqual(toks(BOX[look]))
    }
  )

  it('kit button: KIT_PICKER, words in min-w-0 truncate, then an aria-hidden chevron h-3.5 w-3.5 flex-none', () => {
    render(<PopPickerButton look="kit">All requests</PopPickerButton>)
    const button = screen.getByRole('button')
    expect(sorted(button.getAttribute('class'))).toEqual(toks(KIT_PICKER))
    const words = button.querySelector('span') as HTMLElement
    expect(words.textContent).toBe('All requests')
    expect(sorted(words.getAttribute('class'))).toEqual(toks('min-w-0 truncate'))
    const chevron = button.querySelector('svg') as SVGElement
    expect(sorted(chevron.getAttribute('class')).filter((c) => !c.startsWith('lucide'))).toEqual(
      toks('text-muted-foreground h-3.5 w-3.5 flex-none')
    )
    expect(chevron.getAttribute('aria-hidden')).toBe('true')
  })

  it('inline button: today’s face; disabled appends cursor-not-allowed opacity-50; words whitespace-nowrap; chevron h-3 w-3', () => {
    const { rerender } = render(<PopPickerButton look="inline">Name</PopPickerButton>)
    const button = screen.getByRole('button')
    expect(sorted(button.getAttribute('class'))).toEqual(toks(INLINE_BUTTON))
    expect(sorted(button.querySelector('span')?.getAttribute('class') ?? null)).toEqual(
      toks('whitespace-nowrap')
    )
    const chevron = button.querySelector('svg') as SVGElement
    expect(sorted(chevron.getAttribute('class')).filter((c) => !c.startsWith('lucide'))).toEqual(
      toks('h-3 w-3')
    )
    rerender(
      <PopPickerButton look="inline" disabled>
        Name
      </PopPickerButton>
    )
    expect(sorted(screen.getByRole('button').getAttribute('class'))).toEqual(
      toks(`${INLINE_BUTTON} cursor-not-allowed opacity-50`)
    )
  })

  it('adds no type attribute of its own, and passes type, title, aria-label, aria-expanded and onClick through', () => {
    const onClick = vi.fn()
    const { rerender } = render(<PopPickerButton look="inline">x</PopPickerButton>)
    expect(screen.getByRole('button').hasAttribute('type')).toBe(false)
    rerender(
      <PopPickerButton
        look="kit"
        type="button"
        title="T"
        aria-label="L"
        aria-expanded={true}
        onClick={onClick}
      >
        x
      </PopPickerButton>
    )
    const button = screen.getByRole('button')
    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('title')).toBe('T')
    expect(button.getAttribute('aria-label')).toBe('L')
    expect(button.getAttribute('aria-expanded')).toBe('true')
    button.click()
    expect(onClick).toHaveBeenCalledOnce()
    render(<PopPickerRow look="choice">r</PopPickerRow>)
    expect(screen.getByText('r').hasAttribute('type')).toBe(false)
  })

  it.each(['choices', 'dates', 'inline'] as const)(
    'panel %s carries today’s classes and passes data-testid through',
    (look) => {
      render(
        <PopPickerPanel look={look} data-testid="p">
          <i>kid</i>
        </PopPickerPanel>
      )
      const el = screen.getByTestId('p')
      expect(sorted(el.getAttribute('class'))).toEqual(toks(PANEL[look]))
      if (look === 'inline') {
        const inner = el.firstElementChild as HTMLElement
        expect(inner.tagName).toBe('DIV')
        expect(inner.getAttribute('class')).toBe('py-1')
        expect(inner.textContent).toBe('kid')
      } else {
        expect(el.firstElementChild?.tagName).toBe('I')
      }
    }
  )

  it.each(['choice', 'clear', 'inline'] as const)('row %s carries today’s classes', (look) => {
    render(
      <PopPickerRow look={look} data-testid="r">
        Pick
      </PopPickerRow>
    )
    const el = screen.getByTestId('r')
    expect(el.tagName).toBe('BUTTON')
    expect(sorted(el.getAttribute('class'))).toEqual(toks(ROW[look]))
    if (look === 'inline') {
      const words = el.firstElementChild as HTMLElement
      expect(words.tagName).toBe('SPAN')
      expect(words.getAttribute('class')).toBe('whitespace-nowrap')
    } else {
      expect(el.firstElementChild).toBeNull()
    }
  })

  it('inline row: picked appends bg-muted font-medium', () => {
    render(
      <PopPickerRow look="inline" picked data-testid="r">
        Pick
      </PopPickerRow>
    )
    expect(sorted(screen.getByTestId('r').getAttribute('class'))).toEqual(
      toks(`${ROW.inline} bg-muted font-medium`)
    )
  })

  it('the field row is a label with the choice classes plus cursor-default', () => {
    render(<PopPickerFieldRow data-testid="f">Received through</PopPickerFieldRow>)
    const el = screen.getByTestId('f')
    expect(el.tagName).toBe('LABEL')
    expect(sorted(el.getAttribute('class'))).toEqual(toks(`${CHOICE} cursor-default`))
  })
})
