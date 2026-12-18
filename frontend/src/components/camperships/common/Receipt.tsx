import { Fragment } from 'react'
import { Link } from 'react-router'

import { NEGATIVE_INK } from '../../../kit/moneyInk'
import { BINDING_TEXT } from './aidStyles'
import type { AidView } from './asOf'
import type { ReceiptLabelOut } from '../../../types/api-generated'
import {
  receiptLabel,
  receiptRulesHref,
  receiptRulesWords,
  receiptSentence,
  type AidTraceStep,
} from './receiptModel'

/** The receipt's sentence. It is also the editor row's one-line form (§6.5), so the two agree. */
export function ReceiptSentence({
  trace,
  className,
}: {
  trace: readonly AidTraceStep[]
  className?: string | undefined
}) {
  return (
    <p className={className ?? 'text-sm'}>
      {receiptSentence(trace).map((part, index) =>
        part.kind === 'figure' ? (
          <b
            key={index}
            className={part.negative ? `tabular-nums ${NEGATIVE_INK}` : 'tabular-nums'}
          >
            {part.text}
          </b>
        ) : part.kind === 'bound' ? (
          <span key={index} className={BINDING_TEXT}>
            {part.text}
          </span>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        )
      )}
    </p>
  )
}

/** The label, with its rules version linked to Season › Rules (D76). The household card draws it too. */
export function ReceiptLabelLine({
  label,
  view,
}: {
  label: ReceiptLabelOut
  view?: AidView | undefined
}) {
  const words = receiptRulesWords(label)
  const full = receiptLabel(label)
  const at = full.indexOf(words)
  return (
    <div className="text-muted-foreground text-[11.5px]">
      {full.slice(0, at)}
      <Link to={receiptRulesHref(label, view)} className="hover:underline">
        {words}
      </Link>
      {full.slice(at + words.length)}
    </div>
  )
}
