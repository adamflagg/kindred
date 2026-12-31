import { fireEvent, render } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { DialogFrame, type DialogFrameVariant } from './DialogFrame'
import { entries } from './registry/overlays'

const ONE_LAYER: Array<[DialogFrameVariant, string, string]> = [
  [
    'drilldown',
    'fixed inset-0 z-[1100] flex items-center justify-center bg-black/50',
    'bg-card border-border flex max-h-[85vh] w-full max-w-7xl flex-col rounded-lg border shadow-xl',
  ],
  [
    'upload',
    'animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm',
    'card-lodge animate-scale-in max-h-[90vh] w-full max-w-md overflow-y-auto p-6',
  ],
  [
    'clear',
    'animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm',
    'card-lodge shadow-lodge-lg animate-scale-in mx-4 w-full max-w-md p-6',
  ],
  [
    'conflict',
    'fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4',
    'bg-background w-full max-w-md rounded-xl p-6 shadow-lg',
  ],
  [
    'reprocess',
    'fixed inset-0 z-50 flex items-center justify-center bg-black/40',
    'bg-card shadow-lodge-lg mx-4 max-w-sm rounded-xl p-5',
  ],
  [
    'trace',
    'fixed inset-0 z-50 flex items-center justify-center bg-black/50',
    'card-lodge mx-4 flex max-h-[80vh] w-full max-w-2xl flex-col',
  ],
]

const LAYERED: Array<[DialogFrameVariant, string, string, string]> = [
  [
    'swap',
    'fixed inset-0 z-[70] flex items-center justify-center',
    'absolute inset-0 bg-black/40',
    'bg-card border-border shadow-lodge-xl relative w-full max-w-md rounded-2xl border p-5',
  ],
  [
    'bulk',
    'fixed inset-0 z-50 flex items-center justify-center',
    'absolute inset-0 bg-black/50',
    'bg-card border-border relative mx-4 w-full max-w-sm rounded-xl border p-6 shadow-xl',
  ],
  [
    'progress',
    'fixed inset-0 z-[9999] flex items-center justify-center',
    'animate-in fade-in absolute inset-0 bg-black/40 backdrop-blur-sm duration-200',
    'bg-card border-border animate-in fade-in slide-in-from-bottom-4 relative mx-4 w-full max-w-md overflow-hidden rounded-2xl border-2 shadow-2xl duration-300',
  ],
]

describe('DialogFrame', () => {
  it.each(ONE_LAYER)("%s: outer and card carry today's classes", (variant, outer, card) => {
    const { container } = render(
      <DialogFrame variant={variant}>
        <span>Body</span>
      </DialogFrame>
    )
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toBe(outer)
    expect(root.children).toHaveLength(1)
    expect((root.firstElementChild as HTMLElement).className).toBe(card)
    expect(root.textContent).toBe('Body')
  })

  it.each(LAYERED)(
    '%s: layered — outer, aria-hidden scrim, card',
    (variant, outer, scrim, card) => {
      const { container } = render(
        <DialogFrame variant={variant} onScrimClick={() => {}}>
          <span>Body</span>
        </DialogFrame>
      )
      const root = container.firstElementChild as HTMLElement
      expect(root.className).toBe(outer)
      expect(root.children).toHaveLength(2)
      const [s, c] = Array.from(root.children) as HTMLElement[]
      expect(s!.getAttribute('aria-hidden')).toBe('true')
      expect(s!.className).toBe(scrim)
      expect(c!.className).toBe(card)
      expect(c!.textContent).toBe('Body')
    }
  )

  it('swap passes role, aria-modal and aria-labelledby to the card', () => {
    const { container } = render(
      <DialogFrame variant="swap" role="dialog" aria-modal aria-labelledby="t">
        x
      </DialogFrame>
    )
    const card = container.firstElementChild!.children[1]!
    expect(card.getAttribute('role')).toBe('dialog')
    expect(card.getAttribute('aria-modal')).toBe('true')
    expect(card.getAttribute('aria-labelledby')).toBe('t')
  })

  it('bulk forwards cardRef to the card', () => {
    const ref = createRef<HTMLDivElement>()
    const { container } = render(
      <DialogFrame variant="bulk" cardRef={ref}>
        x
      </DialogFrame>
    )
    expect(ref.current).toBe(container.firstElementChild!.children[1])
  })

  it('a scrim click calls onScrimClick; progress with no handler does nothing', () => {
    const onScrimClick = vi.fn()
    const a = render(
      <DialogFrame variant="swap" onScrimClick={onScrimClick}>
        x
      </DialogFrame>
    )
    fireEvent.click(a.container.firstElementChild!.firstElementChild!)
    expect(onScrimClick).toHaveBeenCalledTimes(1)
    const b = render(<DialogFrame variant="progress">x</DialogFrame>)
    expect(() => fireEvent.click(b.container.firstElementChild!.firstElementChild!)).not.toThrow()
  })

  it('grown: a card on the page that opens into a window over a scrim, holding the same nodes', () => {
    const onScrimClick = vi.fn()
    const at = (open: boolean) => (
      <DialogFrame variant="grown" open={open} onScrimClick={onScrimClick}>
        <canvas />
      </DialogFrame>
    )
    const { container, rerender } = render(at(false))
    const root = () => container.firstElementChild as HTMLElement
    const drawing = container.querySelector('canvas')
    expect(root().className).toBe('contents')
    expect(root().children).toHaveLength(1)
    expect(root().firstElementChild).toHaveClass('card-lodge', 'isolate')

    rerender(at(true))
    expect(root()).toHaveClass('fixed', 'inset-0', 'z-50')
    expect(root().lastElementChild).not.toHaveClass('card-lodge')
    expect(container.querySelector('canvas')).toBe(drawing)
    fireEvent.click(root().firstElementChild as HTMLElement)
    expect(onScrimClick).toHaveBeenCalledTimes(1)

    rerender(at(false))
    expect(root().children).toHaveLength(1)
    expect(container.querySelector('canvas')).toBe(drawing)
  })

  it('social-graph: open shows the black scrim, closed the transparent one', () => {
    const open = render(
      <DialogFrame variant="social-graph" open>
        x
      </DialogFrame>
    )
    expect((open.container.firstElementChild!.children[0] as HTMLElement).className).toBe(
      'absolute inset-0 transition-all duration-300 pointer-events-auto bg-black/50'
    )
    expect(open.container.firstElementChild!.className).toBe(
      'fixed inset-0 z-50 flex items-center justify-start p-0 sm:p-4'
    )
    const closed = render(
      <DialogFrame variant="social-graph" open={false}>
        x
      </DialogFrame>
    )
    expect((closed.container.firstElementChild!.children[0] as HTMLElement).className).toBe(
      'absolute inset-0 transition-all duration-300 pointer-events-none bg-transparent opacity-0'
    )
  })

  it('social-graph: narrow picks the 20rem/26rem widths', () => {
    const wide = render(
      <DialogFrame variant="social-graph" open>
        x
      </DialogFrame>
    )
    expect((wide.container.firstElementChild!.children[1] as HTMLElement).className).toBe(
      'bg-card shadow-lodge-xl relative overflow-hidden rounded-none transition-all duration-300 sm:ml-4 sm:rounded-2xl h-full w-full sm:max-h-[95vh] sm:w-[95vw]'
    )
    const narrow = render(
      <DialogFrame variant="social-graph" open narrow>
        x
      </DialogFrame>
    )
    expect((narrow.container.firstElementChild!.children[1] as HTMLElement).className).toBe(
      'bg-card shadow-lodge-xl relative overflow-hidden rounded-none transition-all duration-300 sm:ml-4 sm:rounded-2xl h-full w-full sm:max-h-[95vh] sm:w-[calc(95vw-20rem)] md:w-[calc(95vw-26rem)]'
    )
  })

  it('social-graph renders after inside the Activity, after the card', () => {
    const { container } = render(
      <DialogFrame variant="social-graph" open after={<i data-testid="after" />}>
        <b />
      </DialogFrame>
    )
    const kids = Array.from(container.firstElementChild!.children)
    expect(kids).toHaveLength(3)
    expect(kids[2]!.getAttribute('data-testid')).toBe('after')
  })

  it('every DialogFrame variant has an overlays registry entry', () => {
    const variants = [...ONE_LAYER.map((v) => v[0]), ...LAYERED.map((v) => v[0]), 'social-graph']
    for (const v of variants) {
      const e = entries.find((x) => x.id === `dialog.frame-${v}`)
      expect(e, v).toBeDefined()
      expect(e).toMatchObject({ export: 'DialogFrame', variant: v, status: 'provisional' })
    }
  })
})

describe('DialogFrame marks itself for the buttons inside it (design-language §4)', () => {
  it.each([...ONE_LAYER.map(([v]) => v), 'swap', 'bulk', 'progress'] as DialogFrameVariant[])(
    '%s: its buttons grow to 32px',
    (variant) => {
      const { getByText } = render(
        <DialogFrame variant={variant}>
          <button>Save</button>
        </DialogFrame>
      )
      expect(getByText('Save').closest('[data-kit-dialog]')).not.toBeNull()
    }
  )

  it("social-graph: the card's do, and the camper panel beside it stays a page's 26px", () => {
    const { getByText } = render(
      <DialogFrame variant="social-graph" open after={<button>Close panel</button>}>
        <button>Fit</button>
      </DialogFrame>
    )
    expect(getByText('Fit').closest('[data-kit-dialog]')).not.toBeNull()
    expect(getByText('Close panel').closest('[data-kit-dialog]')).toBeNull()
  })
})
