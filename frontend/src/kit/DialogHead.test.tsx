import { render, screen } from '@testing-library/react'
import { AlertTriangle } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { unpairedLight } from '../test/unpairedLight'
import { weakInk } from '../test/weakInk'
import { DialogHead } from './DialogHead'

describe('DialogHead', () => {
  it('is a sans heading with its words, and names its dialog', () => {
    render(
      <DialogHead titleId="t1" title="Change how they link?">
        Staff have read these numbers.
      </DialogHead>
    )
    const heading = screen.getByRole('heading', { name: 'Change how they link?' })
    expect(heading).toHaveAttribute('id', 't1')
    expect(heading).toHaveClass('font-sans')
    expect(screen.getByText('Staff have read these numbers.')).toBeInTheDocument()
    expect(screen.queryByTestId('dialog-head-icon')).toBeNull()
  })

  it('tints its icon by what it is about', () => {
    const tint = (tone: 'warn' | 'note') => {
      const { unmount } = render(
        <DialogHead titleId="t" title="T" icon={AlertTriangle} tone={tone} />
      )
      const { className } = screen.getByTestId('dialog-head-icon')
      unmount()
      return className
    }
    expect(tint('warn')).toMatch(/amber/)
    expect(tint('note')).toMatch(/sky/)
  })

  // The owner, Dec 27, on Check Bunking: "why did we make the headers less cool or w/e with the serif font and color bg?"
  describe('look="fade": a serif title on its tone\'s colour, which fades across the head', () => {
    const TONES = [
      ['stop', 'red'],
      ['warn', 'amber'],
      ['ok', 'forest'],
      ['note', 'sky'],
    ] as const
    const fade = (tone: (typeof TONES)[number][0]) => {
      render(
        <DialogHead
          titleId="t"
          title="Needs attention"
          icon={AlertTriangle}
          tone={tone}
          look="fade"
        >
          2 cabins to review <span className="ml-1">(Draft)</span>
        </DialogHead>
      )
      return screen.getByTestId('dialog-head')
    }

    it.each(TONES)(
      '%s: the head fades from %s, and dark mode has its own dark one',
      (tone, colour) => {
        const head = fade(tone)
        expect(head).toHaveClass('bg-gradient-to-r')
        for (const stop of ['from', 'to']) {
          expect(head.className).toMatch(new RegExp(`(^|\\s)${stop}-${colour}-`))
          expect(head.className).toMatch(new RegExp(`dark:${stop}-\\S*${colour}-\\d`))
        }
      }
    )

    it.each(TONES)('%s: the icon is white in a solid %s square that glows', (tone, colour) => {
      fade(tone)
      const icon = screen.getByTestId('dialog-head-icon')
      expect(icon).toHaveClass('text-white', 'shadow-lg', `bg-${colour}-500`)
      expect(icon.className).toMatch(new RegExp(`shadow-${colour}-500/`))
      expect(icon).not.toHaveClass('border')
    })

    it.each(TONES)('%s: the title is the serif, and every word is in strong ink', (tone) => {
      const head = fade(tone)
      const title = screen.getByRole('heading', { name: 'Needs attention' })
      expect(title).toHaveClass('font-display', 'text-foreground')
      expect(title).not.toHaveClass('font-sans')
      expect(head.querySelector('.text-muted-foreground')).toBeNull()
      expect(weakInk(head)).toEqual([])
      expect(unpairedLight(head)).toEqual([])
    })

    it('takes a second button beside its words, left of the close button', () => {
      render(
        <DialogHead
          titleId="t"
          title="T"
          look="fade"
          action={<button type="button">Pop out</button>}
        >
          Words
        </DialogHead>
      )
      const head = screen.getByTestId('dialog-head')
      expect(head).toContainElement(screen.getByRole('button', { name: 'Pop out' }))
      expect(head).toHaveClass('pr-14')
    })

    it('never covers a close button that floats on the window itself', () => {
      // A `Modal` with no `header` draws its X first, so a positioned head would paint over it.
      expect(fade('stop').className).not.toMatch(/(^|\s)(relative|absolute|sticky|z-)/)
    })
  })
})
