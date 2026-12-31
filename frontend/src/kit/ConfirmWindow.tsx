import { AlertTriangle } from 'lucide-react'
import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router'

import { cancelQuestions, currentQuestion, onQuestionChange, type AskedQuestion } from './confirm'
import { DialogHead } from './DialogHead'
import { Modal } from './Modal'
import { KIT_BTN, KIT_BTN2, KIT_BTN_DANGER } from './tokens'

/** The window `askConfirm` asks in. App mounts it once, inside the router. */
export function ConfirmWindow() {
  const question = useSyncExternalStore(onQuestionChange, currentQuestion)
  // The browser's own box held the page still. Behind this one Back still works, and what it asked about is gone then:
  // for the questions still waiting as well.
  const { key } = useLocation()
  useEffect(() => cancelQuestions, [key])
  return question === undefined ? null : <Question key={question.id} question={question} />
}

function Question({ question }: { question: AskedQuestion }) {
  const { title, message, confirmLabel, danger = false, answer } = question
  const titleId = useId()
  const yes = useRef<HTMLButtonElement>(null)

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
          <button
            type="button"
            className={KIT_BTN2}
            onClick={(e) => {
              if (e.detail <= 1) answer(false)
            }}
          >
            Cancel
          </button>
          <button
            ref={yes}
            type="button"
            className={danger ? KIT_BTN_DANGER : KIT_BTN}
            // What opened this can still be under way when it gets here, and is no answer: the second half of a double
            // click, or an Enter held down.
            onClick={(e) => {
              if (e.detail <= 1) answer(true)
            }}
            onKeyDown={(e) => {
              if (e.repeat) e.preventDefault()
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
