/**
 * Asks before an edit is saved, as hard as the words say: not at all, beside the button that asked, or in a dialog for
 * an older pair of seasons. One `words` object is one question and takes one answer, so keep the same object while it
 * is asked, and unmount this once it is answered.
 */
import { AlertTriangle, LineChart, Tag, Tent } from 'lucide-react'
import { useCallback, useId, useLayoutEffect, useMemo, useRef } from 'react'
import { Card } from '../../kit/CardSurface'
import { ConfirmPopover } from '../../kit/ConfirmPopover'
import { DialogHead } from '../../kit/DialogHead'
import { Modal } from '../../kit/Modal'
import { KIT_BTN, KIT_BTN2, KIT_SMALL } from '../../kit/tokens'
import { askedAt } from './editAnchor'
import type { EditWords } from './editWords'
import { useLightLayer } from './lightLayer'

export interface EditConfirmProps {
  readonly words: EditWords
  readonly onYes: () => void
  readonly onNo: () => void
}

const ALSO = 'This also changes:'

export function EditConfirm({ words, onYes, onNo }: EditConfirmProps) {
  // Stable handlers: the popover takes the focus again whenever its `onCancel` changes.
  const latest = useRef({ words, onYes, onNo })
  useLayoutEffect(() => {
    latest.current = { words, onYes, onNo }
  })
  const answered = useRef<EditWords | null>(null)
  const answer = useCallback((say: 'onYes' | 'onNo') => {
    const now = latest.current
    if (answered.current === now.words) return
    answered.current = now.words
    now[say]()
  }, [])
  const yes = useCallback(() => answer('onYes'), [answer])
  const no = useCallback(() => answer('onNo'), [answer])

  if (words.confirm === 'none') return null
  const Ask = words.confirm === 'small' ? SmallConfirm : StrongConfirm
  return <Ask words={words} onYes={yes} onNo={no} />
}

function SmallConfirm({ words, onYes, onNo }: EditConfirmProps) {
  useLightLayer()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new question opens at the button that asked it
  const at = useMemo(() => askedAt(), [words])
  return (
    <ConfirmPopover
      isOpen
      anchorRect={at}
      message={words.also.length > 0 ? ALSO : words.change}
      items={words.also}
      confirmLabel={words.verb}
      tone="approve"
      onConfirm={onYes}
      onCancel={onNo}
    />
  )
}

/** In the order `editWords` names the screens. */
const SCREEN_ICONS = [LineChart, Tent, Tag]

function StrongConfirm({ words, onYes, onNo }: EditConfirmProps) {
  const titleId = useId()
  const yes = useRef<HTMLButtonElement>(null)
  return (
    <Modal
      isOpen
      onClose={onNo}
      noPadding
      maxWidthClassName="max-w-[500px]"
      closeAlign="top"
      ariaLabelledBy={titleId}
      initialFocusRef={yes}
      header={
        <DialogHead titleId={titleId} title={words.title} icon={AlertTriangle} tone="warn">
          {words.older ?? undefined}
        </DialogHead>
      }
      footer={
        <div className="border-border mx-5 mt-[18px] flex items-center gap-2 border-t pt-3 pb-[18px]">
          <span className={`${KIT_SMALL} mr-auto`}>You can Undo for 5 seconds.</span>
          <button type="button" className={KIT_BTN2} onClick={onNo}>
            Cancel
          </button>
          <button ref={yes} type="button" className={KIT_BTN} onClick={onYes}>
            {`${words.verb} anyway`}
          </button>
        </div>
      }
    >
      <div className="max-h-[calc(100vh-230px)] overflow-y-auto px-5 pt-3.5 text-[13px] leading-[1.45] [overflow-wrap:anywhere]">
        <Card surface="paper" pad="3">
          {words.change}
          {words.also.length > 0 && (
            <div className="text-muted-foreground mt-[5px] text-[12.5px]">
              {ALSO}
              <ul className="mt-0.5 list-disc space-y-0.5 pl-[17px]">
                {words.also.map((line, i) => (
                  <li key={`${String(i)}:${line}`}>{line}</li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        {words.screens.length > 0 && (
          <>
            <p className="text-muted-foreground mt-3.5 mb-1.5 text-xs font-bold">
              Numbers that may move
            </p>
            <ul className="flex flex-col gap-1.5">
              {words.screens.map((line, i) => {
                const Icon = SCREEN_ICONS[i] ?? LineChart
                const [screen = '', ...what] = line.split(': ')
                return (
                  <li key={line} className="flex items-start gap-[9px]">
                    <Icon className="text-forest-500 dark:text-forest-300 mt-0.5 h-[15px] w-[15px] flex-none" />
                    <span>
                      <span>{screen}</span>
                      <span className={`${KIT_SMALL} block`}>{what.join(': ')}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  )
}
