import { AlertTriangle } from 'lucide-react'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router'

import { currentQuestion, onQuestionChange, type AskedQuestion } from './confirm'
import { DialogHead } from './DialogHead'
import { Modal } from './Modal'
import { KIT_BTN, KIT_BTN2, KIT_BTN_DANGER } from './tokens'

/** The window `askConfirm` asks in. App mounts it once, inside the router. */
export function ConfirmWindow() {
  const question = useSyncExternalStore(onQuestionChange, currentQuestion)
  return question === undefined ? null : <Question key={question.id} question={question} />
}

function Question({ question }: { question: AskedQuestion }) {
  const { title, message, confirmLabel, danger = false, answer } = question
  const titleId = useId()
  const yes = useRef<HTMLButtonElement>(null)

  // The browser's own box held the page still. Behind this one Back still works, and what it asked about is gone then.
  const { key } = useLocation()
  const [askedOn] = useState(key)
  useEffect(() => {
    if (key !== askedOn) answer(false)
  }, [key, askedOn, answer])

  return (
    <Modal
      isOpen
      onTop
      onClose={() => answer(false)}
      noPadding
      size="sm"
      closeAlign="top"
      ariaLabelledBy={titleId}
      initialFocusRef={yes}
      header={
        <DialogHead titleId={titleId} title={title} icon={AlertTriangle} tone="warn">
          {message}
        </DialogHead>
      }
      footer={
        <div className="flex justify-end gap-2 px-5 py-4">
          <button type="button" className={KIT_BTN2} onClick={() => answer(false)}>
            Cancel
          </button>
          <button
            ref={yes}
            type="button"
            className={danger ? KIT_BTN_DANGER : KIT_BTN}
            // The second half of a double click on what opened this can land here: it is no answer.
            onClick={(e) => {
              if (e.detail <= 1) answer(true)
            }}
          >
            {confirmLabel}
          </button>
        </div>
      }
    >
      {null}
    </Modal>
  )
}
