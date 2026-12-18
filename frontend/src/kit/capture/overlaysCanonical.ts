// Plan 08 capture helper: inline-style declaration order never changes rendering, and a kit piece shared by
// several call sites cannot reproduce every caller's key order. `canonical` sorts the declarations inside every
// style attribute of a deep clone and returns a detached <div> holding it, so `normalisedHtml` serialises the
// root element itself. It throws when one style holds a shorthand and one of its longhands (`border` +
// `border-color`, `margin` + `margin-top`, ...): there the order changes rendering.

export const OVERLAY_DROP_ATTRIBUTES = [
  'data-headlessui-state',
  'data-open',
  'data-closed',
  'data-enter',
  'data-leave',
  'data-transition',
] as const

function sortStyle(el: Element): void {
  const style = el.getAttribute('style')
  if (style === null) return
  const decls = style
    .split(';')
    .map((d) => d.trim())
    .filter(Boolean)
  const props = decls.map((d) => d.slice(0, d.indexOf(':')).trim())
  for (const p of props) {
    if (props.some((q) => q !== p && q.startsWith(`${p}-`))) {
      throw new Error(
        `style holds the shorthand "${p}" and a longhand: its order changes rendering`
      )
    }
  }
  el.setAttribute('style', [...decls].sort().join('; '))
}

/** Sorts style declarations on `root` and every descendant, in place. */
export function sortStyles(root: Element): void {
  sortStyle(root)
  for (const el of Array.from(root.querySelectorAll('[style]'))) sortStyle(el)
}

export function canonical(root: Element): HTMLDivElement {
  const holder = document.createElement('div')
  const clone = root.cloneNode(true) as Element
  sortStyles(clone)
  holder.appendChild(clone)
  return holder
}
