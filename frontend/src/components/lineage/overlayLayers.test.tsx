/** What the page will stack on the drawer, over the real panel and dialogs: one Escape or one click takes one layer. */
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasOpenModal } from '../../kit/modalStack'
import { session } from '../../test/explorerSession'
import { forgetAsker } from './editAnchor'
import { EditConfirm } from './EditConfirm'
import type { EditWords } from './editWords'
import { HistoryDrawer } from './HistoryDrawer'
import type { EditRequest } from './lineageIndex'
import { MoreMenu } from './MoreMenu'
import { SessionPicker } from './SessionPicker'
import { PAYLOAD } from './testPayload'

const B = '2027:9100012'
const WINTER = '2027:9100070'
const data = {
  ...PAYLOAD,
  sessions: [
    ...PAYLOAD.sessions,
    session(2027, 9100070, { name: 'Winter Weekend', start_date: '2027-01-14', link: 'hand' }),
  ],
}
const words = (confirm: EditWords['confirm']): EditWords => ({
  change: 'Session B (2027) will no longer be linked.',
  toast: 'Unlinked.',
  title: 'Change how 2026 and 2027 link?',
  verb: 'Take it off',
  also: ['Another one moves.'],
  older: 'An older pair.',
  screens: [],
  confirm,
  nothing: false,
})

const onYes = vi.fn()
const onNo = vi.fn()
const sent = vi.fn()

function Page({ start = B, confirm = 'small' }: { start?: string; confirm?: 'small' | 'strong' }) {
  const [drawer, setDrawer] = useState<string | null>(start)
  const [pick, setPick] = useState<string | null>(null)
  const [more, setMore] = useState<{ id: string; anchor: HTMLElement } | null>(null)
  const [asks, setAsks] = useState<EditWords | null>(null)
  const onEdit = (request: EditRequest) => {
    sent(request)
    setAsks(words(confirm))
    return Promise.resolve()
  }
  return (
    <>
      {drawer && (
        <HistoryDrawer
          data={data}
          id={drawer}
          right={2027}
          tab="summer"
          saving={false}
          onEdit={onEdit}
          onPick={(s) => setPick(s.id)}
          onMore={(s, anchor) =>
            setMore((was) => (was?.anchor === anchor ? null : { id: s.id, anchor }))
          }
          onOpen={setDrawer}
          onShow={() => undefined}
          onClose={() => setDrawer(null)}
        />
      )}
      {pick && (
        <SessionPicker
          data={data}
          id={pick}
          saving={false}
          onEdit={onEdit}
          onClose={() => setPick(null)}
        />
      )}
      {more && (
        <MoreMenu
          data={data}
          id={more.id}
          anchor={more.anchor}
          saving={false}
          onEdit={onEdit}
          onClose={() => setMore(null)}
        />
      )}
      {asks && (
        <EditConfirm
          words={asks}
          onYes={() => {
            onYes()
            setAsks(null)
          }}
          onNo={() => {
            onNo()
            setAsks(null)
          }}
        />
      )}
    </>
  )
}

const press = (el: Element) => {
  fireEvent.mouseDown(el)
  fireEvent.mouseUp(el)
  fireEvent.click(el)
}
const escape = () => fireEvent.keyDown(document, { key: 'Escape' })
const drawer = () => screen.queryByRole('dialog', { name: 'Session history' })
const scrim = () => screen.getByTestId('history-scrim')
/** Closing starts the slide; the slide's end takes the drawer away. */
const leaving = () => drawer()?.className.includes('animate-slide-out-right')
const expectOpen = () => {
  expect(drawer()).toBeInTheDocument()
  expect(leaving()).toBe(false)
}
const expectClosing = () => {
  expect(leaving()).toBe(true)
  // jsdom has no AnimationEvent, so React listens for the prefixed name.
  fireEvent(drawer() as HTMLElement, new Event('webkitAnimationEnd', { bubbles: true }))
  expect(drawer()).toBeNull()
  expect(hasOpenModal()).toBe(false)
}

const LAYERS: ReadonlyArray<
  readonly [
    string,
    { start?: string; confirm?: 'small' | 'strong' },
    () => void,
    () => Element | null,
  ]
> = [
  [
    'the picker',
    {},
    () => press(screen.getByText('Change link')),
    () => screen.queryByRole('dialog', { name: 'Link Session B' }),
  ],
  [
    'a small confirm',
    {},
    () => press(screen.getByText('Unlink')),
    () => screen.queryByRole('dialog', { name: 'Session B (2027) will no longer be linked.' }),
  ],
  [
    'a strong confirm',
    { confirm: 'strong' },
    () => press(screen.getByText('Unlink')),
    () => screen.queryByRole('dialog', { name: 'Change how 2026 and 2027 link?' }),
  ],
  ['the More menu', {}, () => press(screen.getByText('More')), () => screen.queryByRole('menu')],
  [
    'the winter dialog',
    { start: WINTER },
    () => {
      press(screen.getByText('More'))
      press(screen.getByText('Filed a season late…'))
    },
    () => screen.queryByRole('dialog', { name: 'Which season does it count toward?' }),
  ],
]

beforeEach(() => {
  forgetAsker()
  vi.clearAllMocks()
})

describe.each(LAYERS)('%s over the drawer', (_, props, open, layer) => {
  it('takes the first Escape, and the drawer the second', () => {
    render(<Page {...props} />)
    open()
    expect(layer()).toBeInTheDocument()
    escape()
    expect(layer()).toBeNull()
    expectOpen()
    escape()
    expectClosing()
  })

  it('takes the first click on what is behind it, and the drawer the second', () => {
    render(<Page {...props} />)
    open()
    // A dialog lies over the drawer's scrim with its own; a menu and a small confirm have none.
    press(screen.queryByTestId('modal-backdrop') ?? scrim())
    expect(layer()).toBeNull()
    expectOpen()
    press(scrim())
    expectClosing()
  })
})

describe('over the drawer', () => {
  it('a click on a button behind a small confirm still counts', () => {
    render(<Page />)
    press(screen.getByText('Unlink'))
    press(screen.getByText('More'))
    expect(onNo).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('Escape answers no, once', () => {
    render(<Page confirm="strong" />)
    press(screen.getByText('Unlink'))
    escape()
    expect(onNo).toHaveBeenCalledTimes(1)
    expect(onYes).not.toHaveBeenCalled()
  })

  it('a small confirm for the winter dialog opens at the More button it came from', () => {
    render(<Page start={WINTER} />)
    const more = screen.getByText('More').closest('button') as HTMLElement
    more.getBoundingClientRect = () => ({ top: 50, left: 300, width: 20, height: 20 }) as DOMRect
    press(more)
    press(screen.getByText('Filed a season late…'))
    fireEvent.click(screen.getByText('2026, the winter before'))
    press(screen.getByRole('button', { name: 'Count it toward 2026' }))
    expect(sent).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('dialog', { name: 'Session B (2027) will no longer be linked.' })
    ).toHaveStyle({
      left: '310px',
    })
  })

  it.each([
    ['its own button', () => press(screen.getByText('Unlink'))],
    [
      'the button that opened the picker',
      () => {
        press(screen.getByText('Change link'))
        press(screen.getByText('Session C'))
      },
    ],
    [
      'the More button',
      () => {
        press(screen.getByText('More'))
        press(screen.getByText('Mark duplicate'))
      },
    ],
  ])('a small confirm opens at %s', (name, ask) => {
    render(<Page />)
    const at = { 'its own button': 100, 'the button that opened the picker': 200 }[name] ?? 300
    const place = (text: string, left: number) => {
      const el = screen.getByText(text).closest('button') as HTMLElement
      el.getBoundingClientRect = () => ({ top: 50, left, width: 20, height: 20 }) as DOMRect
    }
    place('Unlink', 100)
    place('Change link', 200)
    place('More', 300)
    ask()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('dialog', { name: 'Session B (2027) will no longer be linked.' })
    ).toHaveStyle({
      left: `${at + 10}px`,
    })
  })
})
