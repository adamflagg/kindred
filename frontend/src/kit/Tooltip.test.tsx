/**
 * The accessible-tooltip primitive (kindred#2177).
 *
 * These tests are the specification for the four reaches a bare `title`
 * attribute does not have: keyboard focus, touch, Escape, and the pointer
 * travelling onto the bubble to read it.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Modal } from './Modal'
import { hasOpenModal } from './modalStack'
import { Tooltip } from './Tooltip'

afterEach(() => {
  vi.useRealTimers()
})

function trigger(): HTMLElement {
  return screen.getByRole('button', { name: /answers disagree/i })
}

function renderChip(props: Partial<React.ComponentProps<typeof Tooltip>> = {}) {
  return render(
    <Tooltip content="The registration form and the Family Camp form disagree." {...props}>
      Answers disagree
    </Tooltip>
  )
}

describe('Tooltip — the trigger', () => {
  it('is a real button, so it is in the tab order', () => {
    renderChip()
    const button = trigger()
    expect(button.tagName).toBe('BUTTON')
    expect(button).toHaveAttribute('type', 'button')
  })

  it('renders no text at all while closed, so Cmd+F cannot find an invisible bubble (kindred#2348)', () => {
    // Regression for kindred#2348: a closed-state `sr-only` span used to
    // mirror `content` into the DOM so `aria-describedby` always resolved.
    // `sr-only` clips visually but leaves the text rendered, so browser
    // find-in-page matched every closed tooltip's sentence and "found"
    // nothing on screen. No assistive tech reads this app (kindred#2249) —
    // the bubble itself, shown on hover/focus, is the only place the text
    // belongs.
    renderChip()
    expect(
      screen.queryByText('The registration form and the Family Camp form disagree.')
    ).not.toBeInTheDocument()
  })

  it('carries the focus ring the weekend roster row uses', () => {
    renderChip()
    expect(trigger()).toHaveClass('focus-visible:ring-ring')
    expect(trigger()).toHaveClass('focus-visible:ring-2')
  })

  it('guarantees a 24px tap target without drawing anything', () => {
    // WCAG 2.5.8. A transparent pseudo-element, NOT a visible box: a dashed
    // outline would collide with the empty-room dashed border already in
    // `LodgingUnitCard`'s vocabulary.
    renderChip()
    const button = trigger()
    expect(button.className).toContain("after:content-['']")
    expect(button.className).toContain('after:h-[max(100%,24px)]')
    expect(button.className).toContain('after:w-[max(100%,24px)]')
  })

  it('keeps the caller`s classes and test id on the trigger', () => {
    renderChip({ className: 'bg-red-100', 'data-testid': 'conflict-chip' })
    const button = screen.getByTestId('conflict-chip')
    expect(button).toHaveClass('bg-red-100')
  })

  it('shows no bubble until something asks for one', () => {
    renderChip()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
})

describe('Tooltip — a trigger drawn inside a button (inButton)', () => {
  function renderInButton(onPick = vi.fn()) {
    const view = render(
      <button type="button" onClick={onPick}>
        <Tooltip content="Has a request" aria-label="Request" inButton>
          R
        </Tooltip>
      </button>
    )
    return { ...view, onPick, mark: screen.getByLabelText('Request') }
  }

  it('is not a second button, and wears the same classes as one', () => {
    const { container, mark } = renderInButton()
    expect(container.querySelectorAll('button button')).toHaveLength(0)
    const { container: plain } = render(<Tooltip content="Has a request">R</Tooltip>)
    expect(mark.className).toBe(plain.querySelector('button')!.className)
  })

  it('opens on hover, and a click pins it and still reaches the button around it', () => {
    const { mark, onPick } = renderInButton()
    fireEvent.pointerEnter(mark)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Has a request')
    fireEvent.click(mark)
    fireEvent.pointerLeave(mark)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  // The span never holds focus itself: the button around it does.
  it('a pinned bubble closes when focus moves on from the button around it', () => {
    const { mark } = renderInButton()
    const host = mark.closest('button')!
    act(() => {
      host.focus()
    })
    fireEvent.click(mark)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    act(() => {
      host.blur()
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('Escape closes it', () => {
    const { mark } = renderInButton()
    fireEvent.click(mark)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})

describe('Tooltip — hover', () => {
  /**
   * `fireEvent.pointerOut`, not `fireEvent.pointerLeave`: React synthesises
   * `onPointerLeave` from the native `pointerout`/`pointerover` pair, and only
   * that path carries a real `relatedTarget`. A directly dispatched
   * `pointerleave` reaches the handler but arrives with `relatedTarget` set to
   * the window, which silently makes every "did the pointer move onto the
   * bubble" assertion vacuous.
   */
  it('opens on pointer enter and closes on pointer leave', () => {
    renderChip()
    fireEvent.pointerEnter(trigger())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'The registration form and the Family Camp form disagree.'
    )
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('stays readable while the pointer travels onto the bubble (WCAG 1.4.13)', () => {
    renderChip()
    fireEvent.pointerEnter(trigger())
    const bubble = screen.getByRole('tooltip')
    fireEvent.pointerOut(trigger(), { relatedTarget: bubble })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.pointerEnter(bubble)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.pointerOut(bubble, { relatedTarget: document.body })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('a pointer returning from the bubble to the trigger does not close it', () => {
    renderChip()
    fireEvent.pointerEnter(trigger())
    const bubble = screen.getByRole('tooltip')
    fireEvent.pointerEnter(bubble)
    fireEvent.pointerOut(bubble, { relatedTarget: trigger() })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })
})

describe('Tooltip — at the right edge', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('stays clear of the strip the page keeps for its scrollbar', () => {
    vi.stubGlobal('innerWidth', 800)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 790, 3000)
    )
    renderChip()
    trigger().getBoundingClientRect = () => new DOMRect(760, 300, 20, 20)
    fireEvent.pointerEnter(trigger())
    // 790 - 200 - 6
    expect(screen.getByRole('tooltip').style.left).toBe('584px')
  })

  it('is measured at its full width, not squeezed where it last stood, once the window got narrower', () => {
    vi.stubGlobal('innerWidth', 1400)
    // As a browser lays out a fixed box: as wide as its words, or what is left of the window beside it.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return Math.min(288, Math.max(60, window.innerWidth - Number.parseFloat(this.style.left)))
    })
    renderChip()
    trigger().getBoundingClientRect = () => new DOMRect(window.innerWidth - 40, 300, 20, 20)
    fireEvent.pointerEnter(trigger())
    expect(screen.getByRole('tooltip').style.left).toBe('1106px')
    fireEvent.pointerLeave(trigger())
    vi.stubGlobal('innerWidth', 1000)
    fireEvent.pointerEnter(trigger())
    // 1000 - 288 - 6
    expect(screen.getByRole('tooltip').style.left).toBe('706px')
    vi.stubGlobal('innerWidth', 800)
    fireEvent(window, new Event('resize'))
    expect(screen.getByRole('tooltip').style.left).toBe('506px')
    // Placed where it already stands, it stays there.
    fireEvent(window, new Event('resize'))
    expect(screen.getByRole('tooltip').style.left).toBe('506px')
  })
})

describe('Tooltip — keyboard', () => {
  it('opens on focus and closes on blur', () => {
    renderChip()
    fireEvent.focus(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.blur(trigger())
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('Escape dismisses the bubble while focus stays on the trigger', () => {
    renderChip()
    fireEvent.focus(trigger())
    fireEvent.keyDown(trigger(), { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('re-opens after Escape once the trigger is interacted with again', () => {
    renderChip()
    fireEvent.focus(trigger())
    fireEvent.keyDown(trigger(), { key: 'Escape' })
    fireEvent.pointerEnter(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })
})

describe('Tooltip — touch', () => {
  it('a tap opens the bubble and it STAYS open — no auto-dismiss timer', () => {
    // Ruled 2026-08-09: WCAG 1.4.13 requires hover/focus content to be
    // persistent. A timed dismissal would fail it while looking finished.
    vi.useFakeTimers()
    renderChip()
    fireEvent.click(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(30_000)
    })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('a second tap on the trigger closes it', () => {
    renderChip()
    fireEvent.click(trigger())
    fireEvent.click(trigger())
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('a tap elsewhere closes it', () => {
    renderChip()
    fireEvent.click(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('survives a pointer leave once it has been pinned by a tap', () => {
    renderChip()
    fireEvent.pointerEnter(trigger())
    fireEvent.click(trigger())
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })
})

describe('Tooltip — a purely informational trigger (pinOnClick={false})', () => {
  /**
   * kindred#2332's provenance affordance on the family history modal. The
   * bubble only restates what staff typed that season; there is nothing to
   * act on and nothing to keep open while you work beside it. Pinning made
   * it stick after a click and read as a stuck popover, so this trigger opts
   * out of the tap-pins default while staying a focusable button — hover and
   * Tab must both still reach it.
   */
  it('does not stay open after a click once the pointer leaves', () => {
    renderChip({ pinOnClick: false })
    fireEvent.pointerEnter(trigger())
    fireEvent.click(trigger())
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('still opens on hover and on keyboard focus', () => {
    renderChip({ pinOnClick: false })
    fireEvent.pointerEnter(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    fireEvent.focus(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('does not stay open after a REAL pointer click — the one a browser focuses', () => {
    /*
     * THE REGRESSION THIS FILE MISSED FIRST TIME.
     *
     * `open` is `hovering || focused || pinned`, and a browser FOCUSES a
     * <button> on pointer-down. So suppressing `pinned` alone left the bubble
     * held open by `focused` after the pointer left — the exact symptom
     * pinOnClick={false} exists to prevent, reported on the family history
     * modal after the first fix shipped.
     *
     * The first version of this test used `fireEvent.click` alone. jsdom does
     * not synthesise focus from a click, so it passed against behaviour that
     * had not changed. This fires the sequence a browser really produces.
     */
    renderChip({ pinOnClick: false })
    fireEvent.pointerEnter(trigger())
    fireEvent.pointerDown(trigger())
    fireEvent.focus(trigger())
    fireEvent.click(trigger())
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('still opens on a KEYBOARD focus, which arrives with no pointer press', () => {
    // The other half: suppressing pointer-driven focus must not make the
    // trigger unreachable by Tab. No pointerdown precedes this focus.
    renderChip({ pinOnClick: false })
    fireEvent.focus(trigger())

    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('re-opens on a Tab return after an earlier pointer click', () => {
    // The pointer flag must not latch. Click it, leave, then Tab back.
    renderChip({ pinOnClick: false })
    fireEvent.pointerEnter(trigger())
    fireEvent.pointerDown(trigger())
    fireEvent.focus(trigger())
    fireEvent.click(trigger())
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })
    fireEvent.blur(trigger())

    fireEvent.focus(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('leaves the tap-pins default alone for every other trigger', () => {
    renderChip()
    fireEvent.pointerEnter(trigger())
    fireEvent.click(trigger())
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })
})

describe('Tooltip — a trigger that already has its own action', () => {
  it('runs the action on click instead of pinning', () => {
    const onActivate = vi.fn()
    renderChip({ onActivate })
    fireEvent.click(trigger())
    expect(onActivate).toHaveBeenCalledTimes(1)
    // Not pinned: leaving with the pointer closes it like any hover tooltip.
    fireEvent.pointerEnter(trigger())
    fireEvent.pointerOut(trigger(), { relatedTarget: document.body })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
})

describe('Tooltip — Escape does not reach the host', () => {
  /**
   * The live coordination problem `ui/modalStack` exists for, solved the other
   * way round: this tooltip deliberately does NOT listen on `document`, so its
   * Escape handler can stop the event by propagation before a host that does
   * (`weekend/FamilyDetailsPanel`, `ui/Modal`) ever sees it.
   */
  function Host({ onEscape }: { onEscape: () => void }) {
    useEffect(() => {
      const handler = (event: KeyboardEvent) => {
        if (event.key === 'Escape') onEscape()
      }
      document.addEventListener('keydown', handler)
      return () => {
        document.removeEventListener('keydown', handler)
      }
    }, [onEscape])
    return (
      <Tooltip content="The registration form and the Family Camp form disagree.">
        Answers disagree
      </Tooltip>
    )
  }

  it('closes only the tooltip when the bubble is showing', () => {
    const onEscape = vi.fn()
    render(<Host onEscape={onEscape} />)
    fireEvent.click(trigger())
    fireEvent.keyDown(trigger(), { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('lets Escape through to the host when no bubble is showing', () => {
    const onEscape = vi.fn()
    render(<Host onEscape={onEscape} />)
    fireEvent.keyDown(trigger(), { key: 'Escape' })
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  it('dismisses a HOVER-opened bubble, which no handler on the trigger can see', () => {
    // WCAG 1.4.13 "Dismissible" asks for a way to dismiss hover content
    // WITHOUT moving the pointer. When the pointer opened the bubble the
    // keyboard focus is somewhere else entirely, so the trigger's own
    // `onKeyDown` never runs and Escape did nothing at all.
    const onEscape = vi.fn()
    render(<Host onEscape={onEscape} />)
    fireEvent.pointerEnter(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.keyDown(document.body, { key: 'Escape' })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    // ...and it still must not take the host down with it. A `document`
    // listener cannot stop another `document` listener in the same phase, so
    // this one runs in CAPTURE — see the file header.
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('leaves every other key alone while a hover bubble is showing', () => {
    const onKey = vi.fn()
    function KeyHost() {
      useEffect(() => {
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('keydown', onKey)
        }
      }, [])
      return <Tooltip content="A sentence.">Answers disagree</Tooltip>
    }
    render(<KeyHost />)
    fireEvent.pointerEnter(trigger())
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(onKey).toHaveBeenCalledTimes(1)
  })
})

describe('Tooltip — inside a real ui/Modal', () => {
  /**
   * The other host composition kindred#2177 has to survive. `ui/Modal` closes
   * itself from a `document` keydown listener, so a tooltip inside a dialog is
   * the case where a hand-rolled second Escape owner would dismiss the dialog
   * out from under the bubble.
   */
  function ModalHost({ onClose }: { onClose: () => void }) {
    return (
      <Modal isOpen onClose={onClose} title="Weekend lodging">
        <Tooltip content="The registration form and the Family Camp form disagree.">
          Answers disagree
        </Tooltip>
      </Modal>
    )
  }

  it('closes only the bubble on Escape, never the dialog around it', () => {
    const onClose = vi.fn()
    render(<ModalHost onClose={onClose} />)
    fireEvent.click(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.keyDown(trigger(), { key: 'Escape' })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes only the bubble when the POINTER opened it, dialog still open', () => {
    const onClose = vi.fn()
    render(<ModalHost onClose={onClose} />)
    fireEvent.pointerEnter(trigger())

    fireEvent.keyDown(document.body, { key: 'Escape' })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('hands Escape back to the dialog once no bubble is showing', () => {
    const onClose = vi.fn()
    render(<ModalHost onClose={onClose} />)
    fireEvent.keyDown(trigger(), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('Tooltip — a stale hover bubble does not outrank a modal opened on top of it (kindred#2205)', () => {
  /**
   * The capture-phase listener runs before ANY bubble-phase overlay,
   * regardless of which one opened more recently — that's what makes it able
   * to beat `ui/Modal`'s own bubble listener when the tooltip is INSIDE the
   * dialog (the describe block above). It is exactly as able to beat a
   * dialog that opens OUTSIDE and AFTER it, which is a fresh instance of the
   * bug this file's stack exists to fix, not the one it was built for.
   *
   * The repro: the pointer rests on a background tooltip trigger (hover
   * opens the bubble) without moving away — plausible when the modal is
   * opened by a click or Tab elsewhere while the mouse stays put. Escape is
   * then pressed to dismiss the freshly-opened, topmost modal, not the
   * incidental hover state underneath it.
   */
  function Scene({ onCloseModal }: { onCloseModal: () => void }) {
    const [modalOpen, setModalOpen] = useState(false)
    return (
      <>
        <Tooltip content="Background hint, incidentally hovered.">Answers disagree</Tooltip>
        <button onClick={() => setModalOpen(true)}>Open modal</button>
        <Modal isOpen={modalOpen} onClose={onCloseModal} title="Weekend lodging">
          <p>Dialog content</p>
        </Modal>
      </>
    )
  }

  it('lets Escape close the modal that opened on top of it, not the stale bubble', () => {
    const onCloseModal = vi.fn()
    render(<Scene onCloseModal={onCloseModal} />)

    fireEvent.pointerEnter(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open modal' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    fireEvent.keyDown(document.body, { key: 'Escape' })

    expect(onCloseModal).toHaveBeenCalledTimes(1)
  })

  it('releases its overlay token once the bubble closes, so the stack does not leak', () => {
    const { unmount } = renderChip()
    fireEvent.pointerEnter(trigger())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    unmount()

    // The direct assertion — see Modal.test.tsx's equivalent leak test for
    // why the "fresh overlay is still topmost" check below cannot catch a
    // leak on its own (a newly-acquired token is always last in the stack).
    expect(hasOpenModal()).toBe(false)

    // A fresh modal opening afterward must be topmost immediately — a
    // leaked tooltip token would silently swallow its Escape instead.
    const onClose = vi.fn()
    render(
      <Modal isOpen onClose={onClose} title="Fresh">
        <p>Content</p>
      </Modal>
    )
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('Tooltip — a trigger the sentence already names', () => {
  const SENTENCE = 'Cedar 2 — Emma Johnson, sharing not consented'

  /**
   * `MapUnitPopover`'s room cell needs the whole sentence as its accessible
   * NAME, because the family name it shows is repeated by a second control in
   * the same popover. `aria-describedby` is now absent from every trigger
   * unconditionally (kindred#2348 deleted the wiring, not just this call
   * site's branch of it) — kept here because this IS the case that wiring
   * was originally built to protect: describing it with the identical
   * string too would have made a screen reader read the sentence twice.
   */
  it('is not also DESCRIBED by its own accessible name', () => {
    render(
      <Tooltip content={SENTENCE} aria-label={SENTENCE}>
        Emma Johnson
      </Tooltip>
    )
    const button = screen.getByRole('button', { name: SENTENCE })
    expect(button).not.toHaveAttribute('aria-describedby')
    expect(button).toHaveAccessibleDescription('')
  })

  it('still shows the bubble, which is what a sighted touch user came for', () => {
    render(
      <Tooltip content={SENTENCE} aria-label={SENTENCE}>
        Emma Johnson
      </Tooltip>
    )
    fireEvent.focus(screen.getByRole('button', { name: SENTENCE }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(SENTENCE)
  })
})

describe('Tooltip — onOpenChange, the lazy-content affordance', () => {
  /*
   * The need-glyph tooltips fetch their explain text ONLY once a staff member
   * actually opens the bubble — never on card render, because every card
   * eagerly fetching a permission-gated medical payload is exactly the
   * speculative read `useHouseholdMedical`'s `enabled` flag exists to prevent.
   * So the primitive reports open/close TRANSITIONS, and a caller mounts its
   * fetch on the first `true` it hears.
   */
  it('says nothing at mount — a closed bubble is not a transition', () => {
    const onOpenChange = vi.fn()
    renderChip({ onOpenChange })
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('reports the bubble opening on focus and closing on blur', () => {
    const onOpenChange = vi.fn()
    renderChip({ onOpenChange })
    fireEvent.focus(trigger())
    expect(onOpenChange).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenLastCalledWith(true)
    fireEvent.blur(trigger())
    expect(onOpenChange).toHaveBeenCalledTimes(2)
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('reports a pointer-opened bubble the same way', () => {
    const onOpenChange = vi.fn()
    renderChip({ onOpenChange })
    fireEvent.pointerEnter(trigger())
    expect(onOpenChange).toHaveBeenLastCalledWith(true)
    fireEvent.pointerLeave(trigger())
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('reports each open once, not once per render of an open bubble', () => {
    // The consumer mounts a fetch on `true`; a repeat `true` for the same
    // open would remount it. Hover + focus together are ONE open.
    const onOpenChange = vi.fn()
    renderChip({ onOpenChange })
    fireEvent.pointerEnter(trigger())
    fireEvent.focus(trigger())
    expect(onOpenChange).toHaveBeenCalledTimes(1)
  })
})
