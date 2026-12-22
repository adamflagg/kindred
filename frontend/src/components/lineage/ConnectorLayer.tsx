import { GitFork, GitMerge, Pencil } from 'lucide-react'
import gsap from 'gsap'
import { useLayoutEffect, useRef } from 'react'
import { PairTag, type PairTagTone } from '../../kit/PairedCards'
import { prefersReducedMotion } from '../../utils/prefersReducedMotion'
import type { BookLink } from './bookModel'
import { needsCheck } from './lineageIndex'
import { LINE } from './lineLooks'
import type { LineShape } from './useBookLayout'

type State = 'rest' | 'lit' | 'dim'

const keyOf = (l: BookLink) => `${l.from}>${l.to}`

/** A likely match that is now linked is another line, though it joins the same two cards. */
const lineOf = (l: BookLink) => `${keyOf(l)}${l.kind === 'likely' ? '?' : ''}`

function drawIn({
  solid,
  dashed,
  ends,
  tags,
}: Readonly<Record<'solid' | 'dashed' | 'ends' | 'tags', readonly Element[]>>): void {
  if (solid.length) {
    gsap.fromTo(
      solid,
      { strokeDasharray: 1, strokeDashoffset: 1 },
      {
        strokeDashoffset: 0,
        duration: 0.32,
        stagger: 0.014,
        ease: 'power2.out',
        clearProps: 'strokeDasharray,strokeDashoffset',
      }
    )
  }
  if (dashed.length) gsap.from(dashed, { opacity: 0, duration: 0.3, stagger: 0.015 })
  if (ends.length) gsap.from(ends, { opacity: 0, duration: 0.2, delay: 0.1 })
  if (tags.length) {
    gsap.from(tags, {
      opacity: 0,
      scale: 0.7,
      duration: 0.22,
      delay: 0.18,
      stagger: 0.015,
      ease: 'back.out(2)',
    })
  }
}

/** On the lit lineage, or a suggestion for the very card under the pointer. */
function isLit(link: BookLink, lit: ReadonlySet<string>, over: string | null): boolean {
  if (link.kind === 'likely') return link.child.id === over || link.parent.id === over
  return lit.has(link.child.id) && lit.has(link.parent.id)
}

function Tag({ link, dim }: { readonly link: BookLink; readonly dim: boolean }) {
  // A skip into another tab is drawn dashed, and is still a hand link.
  const hand = link.kind !== 'likely' && link.child.link === 'hand'
  if (!link.badge && !hand) return null
  // The gutter is narrower on a small screen, and there the row it crosses says the year.
  const [word, year] = link.badge?.split(' ') ?? []
  const grouped = link.badge === 'split' || link.badge === 'merged'
  let tone: PairTagTone = 'neutral'
  if (link.kind === 'likely' || (link.badge === 'renamed' && needsCheck(link.child))) {
    tone = 'likely'
  } else if (grouped) tone = 'group'
  else if (link.badge && link.kind === 'skip') tone = 'skip'
  // `kept` is a saved link, not proof that someone set or checked it.
  const title = hand ? (link.child.kept ? 'The link is saved' : 'Set by hand') : undefined
  return (
    <PairTag tone={tone} title={title} dim={dim}>
      {link.badge === 'split' && <GitFork />}
      {link.badge === 'merged' && <GitMerge />}
      {word}
      {year && (
        <>
          {' '}
          <span className="max-[1380px]:hidden">{year}</span>
        </>
      )}
      {hand && <Pencil />}
    </PairTag>
  )
}

/**
 * The lines over the gutter and the word on each. It mounts once the book is still, and draws itself in: solid lines
 * run from the newer card to the older one, dashed ones fade. It never takes the pointer.
 */
export function ConnectorLayer({
  shapes,
  lit,
  over,
}: {
  readonly shapes: readonly LineShape[]
  readonly lit: ReadonlySet<string>
  /** The session under the pointer. */
  readonly over: string | null
}) {
  const root = useRef<HTMLDivElement>(null)
  const drawing = useRef<gsap.Context | null>(null)
  const drawn = useRef<ReadonlySet<string>>(new Set())

  useLayoutEffect(() => {
    drawing.current = gsap.context(() => undefined)
    return () => {
      drawing.current?.revert()
      drawn.current = new Set()
    }
  }, [])

  // All of them when it comes up. After that only what an edit joined: a line that moved stays as it is.
  useLayoutEffect(() => {
    const before = drawn.current
    drawn.current = new Set(shapes.map((s) => lineOf(s.link)))
    const box = root.current
    if (!box || prefersReducedMotion()) return
    const fresh = (selector: string) =>
      [...box.querySelectorAll<HTMLElement | SVGElement>(selector)].filter(
        (el) => !before.has(el.dataset['line'] ?? '')
      )
    drawing.current?.add(() => {
      drawIn({
        solid: fresh('path[data-solid]'),
        dashed: fresh('path:not([data-solid])'),
        ends: fresh('circle'),
        tags: fresh('[data-line-tag]'),
      })
    })
  }, [shapes])

  const states = shapes.map((s) => isLit(s.link, lit, over))
  const any = states.includes(true)
  const stateOf = (i: number): State => (any ? (states[i] ? 'lit' : 'dim') : 'rest')

  return (
    <div ref={root} data-testid="lineage-lines" className="pointer-events-none absolute inset-0">
      <svg className="absolute inset-0 h-full w-full overflow-visible" fill="none">
        {shapes.map(({ link, d }, i) => {
          const look = LINE[link.kind]
          return (
            <path
              key={keyOf(link)}
              data-testid="lineage-line"
              data-line={lineOf(link)}
              data-from={link.from}
              data-to={link.to}
              data-kind={link.kind}
              data-state={stateOf(i)}
              d={d}
              className={`transition-[stroke,stroke-opacity,stroke-width] duration-200 ${look[stateOf(i)]}`}
              // A solid line is measured as 1 long, so drawing it in needs no measuring; a dash would stretch.
              {...(look.dash
                ? { strokeDasharray: look.dash }
                : { pathLength: 1, 'data-solid': '' })}
            />
          )
        })}
        {shapes.flatMap(({ link, from, to }, i) =>
          [from, to].map((end, j) => (
            <circle
              key={`${keyOf(link)}:${j}`}
              data-line={lineOf(link)}
              cx={end.x}
              cy={end.y}
              r={link.kind === 'rule' ? 2 : 3}
              strokeWidth={1.5}
              className={`fill-parchment-100 dark:fill-bark-900 ${LINE[link.kind][stateOf(i) === 'lit' ? 'lit' : 'rest']}`}
              style={{ strokeWidth: 1.5 }}
            />
          ))
        )}
      </svg>
      {shapes.map(({ link, middle }, i) => (
        <div
          key={keyOf(link)}
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: middle.x, top: middle.y }}
        >
          <div data-line-tag="" data-line={lineOf(link)} className="pointer-events-auto flex">
            <Tag link={link} dim={stateOf(i) === 'dim'} />
          </div>
        </div>
      ))}
    </div>
  )
}
