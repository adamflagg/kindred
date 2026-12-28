import { KIT_CUT, KIT_CUT_LAST, KIT_CUT_LAST_DRAWN } from './tokens'

/** A last word that is a letter, a number or both ("A", "12", "5a"): it tells a series apart. */
const LAST_MARK = /^(.*\S)\s+(\p{L}|\d+\p{L}?)$/u

/**
 * Text its column may cut (design-language §13; kit CF.cut): one line, an ellipsis, and always a
 * native title with the full words. `title` overrides when the visible words are a short form
 * ("FC2" titled "Family Camp 2"). `title={null}` only where a box around it carries a fuller title.
 *
 * `keepLast` is for names in a series. When the last word is one letter, a number or a number plus
 * a letter ("5a"), a name that does not fit is cut before it: "Maple Downst… A" and
 * "Maple Downst… B". Any other text is cut at its end. How the two forms swap without measuring:
 * `KIT_CUT_LAST`.
 */
export function Cut({
  text,
  title,
  className,
  keepLast = false,
  as: Tag = 'span',
}: {
  text: string
  title?: string | null
  className?: string
  keepLast?: boolean
  as?: 'span' | 'h3'
}) {
  const mark = keepLast ? LAST_MARK.exec(text) : null
  const look = mark ? KIT_CUT_LAST : KIT_CUT
  return (
    <Tag
      className={className ? `${look} ${className}` : look}
      title={title === null ? undefined : (title ?? text)}
    >
      {mark && (
        <span
          className={KIT_CUT_LAST_DRAWN}
          data-cut-head={mark[1]}
          data-cut-tail={`… ${mark[2]}`}
        />
      )}
      {text}
    </Tag>
  )
}
