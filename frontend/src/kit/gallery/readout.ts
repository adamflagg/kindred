/** Computed-style readouts for the dev-only gallery: what a specimen actually renders. */

export interface StyleReadout {
  font: string
  padding: string
  radius: string
  border: string
  ink: string
  fill: string
}

const px = (v: string): string => v.replace(/px$/, '')

/** 'T R B L' collapsed to one value when all four are equal. */
function sides(a: string, b: string, c: string, d: string): string {
  return a === b && b === c && c === d ? a : `${a} ${b} ${c} ${d}`
}

export function readStyle(el: Element, view: Window = window): StyleReadout {
  const s = view.getComputedStyle(el)
  const width = px(s.borderTopWidth)
  const hasBorder = width !== '' && parseFloat(width) !== 0
  return {
    font: `${px(s.fontSize)}/${px(s.lineHeight)} ${s.fontWeight}`,
    padding: sides(px(s.paddingTop), px(s.paddingRight), px(s.paddingBottom), px(s.paddingLeft)),
    radius: sides(
      px(s.borderTopLeftRadius),
      px(s.borderTopRightRadius),
      px(s.borderBottomRightRadius),
      px(s.borderBottomLeftRadius)
    ),
    border: hasBorder ? `${width} ${s.borderTopStyle} ${s.borderTopColor}` : 'none',
    ink: s.color,
    fill: s.backgroundColor,
  }
}

/** Distinct 'size/line weight' of every element with its own non-blank text, in document order. */
export function typeRoles(root: Element, view: Window = window): string[] {
  const roles: string[] = []
  const all = [root, ...root.querySelectorAll('*')]
  for (const el of all) {
    const hasText = [...el.childNodes].some(
      (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== ''
    )
    if (!hasText) continue
    const s = view.getComputedStyle(el)
    const role = `${px(s.fontSize)}/${px(s.lineHeight)} ${s.fontWeight}`
    if (!roles.includes(role)) roles.push(role)
  }
  return roles
}
