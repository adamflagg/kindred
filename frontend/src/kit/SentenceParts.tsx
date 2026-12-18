import { Fragment } from 'react'

import { BINDING_TEXT } from './kitStyles'
import { NEGATIVE_INK } from './moneyInk'

export interface SentencePart {
  readonly text: string
  readonly kind: 'plain' | 'figure' | 'bound'
  readonly negative?: boolean | undefined
}

/**
 * A sentence's parts, as a fragment (no wrapper): a figure is bold and tabular (red when negative), the words naming the
 * binding limit are amber, the rest plain. The receipt's sentence and the editor row's one-line form draw it.
 */
export function SentenceParts({ parts }: { readonly parts: readonly SentencePart[] }) {
  return (
    <>
      {parts.map((part, index) =>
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
    </>
  )
}
