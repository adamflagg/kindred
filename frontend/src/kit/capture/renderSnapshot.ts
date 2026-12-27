// Render-identity proof for kit capture: a DOM-only normaliser. It erases only
// differences that cannot change pixels (class order, attribute order, runs of
// whitespace where whitespace collapses, generated ids, attributes a plan lists).
// No React, no module imports.

export interface NormaliseOptions {
  readonly dropAttributes?: readonly string[]
}

/** React 18 (`:r1:`), 19.1 (`«r1»`) and 19.2+ (`_r_1_`) useId shapes. */
export const GENERATED_ID = /:r[0-9a-z]+:|«r[0-9a-z]+»|_r_[0-9a-z]+_/g

/** HTML/CSS document whitespace only. JS `\s` also matches nbsp and other unicode
 *  spaces, which CSS never collapses, so it must not be used here. */
const DOC_WS = /[ \t\n\r\f]+/
const DOC_WS_G = /[ \t\n\r\f]+/g

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])

const PRE_TAGS = new Set(['pre', 'textarea'])
const PRE_CLASSES = new Set([
  'whitespace-pre',
  'whitespace-pre-wrap',
  'whitespace-pre-line',
  'whitespace-break-spaces',
])

interface Ctx {
  readonly drop: ReadonlySet<string>
  readonly ids: Map<string, number>
}

function escText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

function renumber(value: string, ctx: Ctx): string {
  return value.replace(GENERATED_ID, (m) => {
    let n = ctx.ids.get(m)
    if (n === undefined) {
      n = ctx.ids.size + 1
      ctx.ids.set(m, n)
    }
    return `id-${n}`
  })
}

function liveState(el: Element): Array<[string, string]> {
  const out: Array<[string, string]> = []
  if (el instanceof HTMLInputElement) {
    out.push([':checked', String(el.checked)])
    out.push([':indeterminate', String(el.indeterminate)])
    out.push([':value', el.value])
  } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    out.push([':value', el.value])
  } else if (el instanceof HTMLOptionElement) {
    out.push([':selected', String(el.selected)])
  }
  return out
}

function rendersWhitespace(el: Element, inherited: boolean): boolean {
  if (inherited || PRE_TAGS.has(el.localName)) return true
  const cls = el.getAttribute('class')
  return (cls?.split(DOC_WS) ?? []).some((t) => PRE_CLASSES.has(t))
}

function openTag(el: Element, ctx: Ctx): string {
  const attrs: Array<[string, string]> = []
  for (const a of Array.from(el.attributes)) {
    if (ctx.drop.has(a.name)) continue
    let value = a.value
    if (a.name === 'class') {
      const tokens = Array.from(new Set(value.split(DOC_WS).filter(Boolean))).sort()
      if (tokens.length === 0) continue
      value = tokens.join(' ')
    } else if (a.name === 'style') {
      value = value.replace(DOC_WS_G, ' ').replace(/^ | $/g, '')
    }
    attrs.push([a.name, value])
  }
  attrs.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
  // Ids are numbered in sorted-attribute order, so renumber after sorting.
  const parts = attrs.map(([n, v]) => ` ${n}="${escAttr(renumber(v, ctx))}"`)
  for (const [n, v] of liveState(el)) parts.push(` ${n}="${escAttr(v)}"`)
  return `<${el.localName}${parts.join('')}>`
}

function serialiseChildren(node: Node, ctx: Ctx, pre: boolean): string {
  let out = ''
  for (const child of Array.from(node.childNodes)) out += serialiseNode(child, ctx, pre)
  return out
}

function serialiseNode(node: Node, ctx: Ctx, pre: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? ''
    return escText(pre ? text : text.replace(DOC_WS_G, ' '))
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return ''
  return serialiseElement(node as Element, ctx, pre)
}

function serialiseElement(el: Element, ctx: Ctx, inheritedPre: boolean): string {
  const open = openTag(el, ctx)
  if (VOID.has(el.localName)) return open
  const pre = rendersWhitespace(el, inheritedPre)
  return `${open}${serialiseChildren(el, ctx, pre)}</${el.localName}>`
}

function ctxFor(options: NormaliseOptions | undefined): Ctx {
  return { drop: new Set(options?.dropAttributes ?? []), ids: new Map() }
}

/** Serialises the container's child nodes, not the container. For portalled content pass `document.body`. */
export function normalisedHtml(container: Element, options?: NormaliseOptions): string {
  return serialiseChildren(container, ctxFor(options), rendersWhitespace(container, false))
}

/** The same walk, but serialising `el` itself (tag and attributes) then its children. */
export function normalisedOuterHtml(el: Element, options?: NormaliseOptions): string {
  let inherited = false
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (rendersWhitespace(p, false)) {
      inherited = true
      break
    }
  }
  return serialiseElement(el, ctxFor(options), inherited)
}

/** The whole loading, empty or failed panel around `el`; `el` itself where the state is a line (#3801). */
export function stateOuterHtml(el: Element): string {
  return normalisedOuterHtml(el.closest('[data-kit-state]') ?? el)
}
