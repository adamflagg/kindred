import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode, Ref } from 'react'
import { Link } from 'react-router'
import { Tooltip } from './Tooltip'
import { CHIP_SHAPES, CHIP_TONES, type ChipShape, type ChipTone } from './chipLooks'

/**
 * Chips, pills and badges: one pill, plus a tiny square (owner, 2026-12-23, #3802). A chip is a shape (every
 * non-colour token), a tone (every colour token), both from `chipLooks.ts`, and, for the call site alone,
 * placement. The dots and the Audit Log's `value` highlight are still provisional.
 */

/** What a chip you can click adds: the pointer, and a shade on hover that works for every tone. */
const PRESS =
  'cursor-pointer transition hover:brightness-95 disabled:cursor-default disabled:hover:brightness-100 dark:hover:brightness-110'

type ChipLook = {
  shape: ChipShape
  tone?: ChipTone | undefined
  /** Placement only (margin, width, self/align, absolute/top/left/z/translate), or a pulse. Never a look. */
  className?: string | undefined
}

/** The non-empty parts of shape, tone and placement, joined by one space. */
function chipClasses({ shape, tone, className }: ChipLook, press?: string): string {
  return [CHIP_SHAPES[shape], tone && CHIP_TONES[tone], press, className].filter(Boolean).join(' ')
}

/** A chip that only labels: a span by default, or a li / div where the markup needs one. */
export function Chip({
  shape,
  tone,
  className,
  as = 'span',
  children,
  ...rest
}: ChipLook & { as?: 'span' | 'li' | 'div'; children?: ReactNode } & Omit<
    HTMLAttributes<HTMLElement>,
    'className' | 'children'
  >): ReactNode {
  const Tag = as
  return (
    <Tag className={chipClasses({ shape, tone, className })} {...rest}>
      {children}
    </Tag>
  )
}

/** A chip you click (it opens or filters what it names). Always `type="button"`. */
export function ChipButton({
  shape,
  tone,
  className,
  children,
  ref,
  ...rest
}: ChipLook & { children?: ReactNode; ref?: Ref<HTMLButtonElement> } & Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'className' | 'children' | 'type'
  >): ReactNode {
  return (
    <button
      ref={ref}
      type="button"
      className={chipClasses({ shape, tone, className }, PRESS)}
      {...rest}
    >
      {children}
    </button>
  )
}

/** A chip that is a router link. */
export function ChipLink({
  shape,
  tone,
  className,
  to,
  title,
  children,
}: ChipLook & { to: string; title?: string | undefined; children: ReactNode }): ReactNode {
  return (
    <Link to={to} title={title} className={chipClasses({ shape, tone, className }, PRESS)}>
      {children}
    </Link>
  )
}

/** A chip that is the trigger of the kit Tooltip: it reveals detail on hover, focus or tap. */
export function ChipTip({
  shape,
  tone,
  className,
  content,
  children,
}: ChipLook & { content: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Tooltip content={content} className={chipClasses({ shape, tone, className })}>
      {children}
    </Tooltip>
  )
}
