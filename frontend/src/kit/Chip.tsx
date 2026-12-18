import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode, Ref } from 'react'
import { Link } from 'react-router'
import { Tooltip } from './Tooltip'
import { CHIP_SHAPES, CHIP_TONES, type ChipShape, type ChipTone } from './chipLooks'

/**
 * Chips, pills and badges. PROVISIONAL (kit capture 03): the looks are today's, captured exactly in
 * `chipLooks.ts`; C2 merges near-duplicates. A chip is a shape (every non-colour token), a tone (every
 * colour token) and, for the call site alone, placement.
 */

type ChipLook = {
  shape: ChipShape
  tone?: ChipTone | undefined
  /** Placement only (margin, shrink, self/align, w-fit, absolute/top/left/z/translate). Never a look. */
  className?: string | undefined
}

/** The non-empty parts of shape, tone and placement, joined by one space. */
function chipClasses({ shape, tone, className }: ChipLook): string {
  return [CHIP_SHAPES[shape], tone && CHIP_TONES[tone], className].filter(Boolean).join(' ')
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
    <button ref={ref} type="button" className={chipClasses({ shape, tone, className })} {...rest}>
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
    <Link to={to} title={title} className={chipClasses({ shape, tone, className })}>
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
