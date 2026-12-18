import type { ReactNode } from 'react'

import { KIT_NOTES, KIT_SUP } from './tokens'

import type { DefinitionNote } from './notesCap'

export type { DefinitionNote } from './notesCap'

/**
 * Definition notes (§4.8; D20): numbered notes at the bottom of any surface that shows money. The
 * text comes from one server-side registry shared with Reports › Development (PR 3's
 * `useAidDefinitions`). Never on hover.
 */
export function DefinitionNotes({
  notes,
  boldTerm = false,
  alsoBold = [],
}: {
  notes: readonly DefinitionNote[]
  /** Also bold a leading "Term:" on notes the server sends no matching term for (the Requests mock). */
  boldTerm?: boolean
  /** Second terms a page's mock bolds inside a note ("… Accepted sits inside Posted"): the first use after the lead. */
  alsoBold?: readonly string[]
}) {
  if (notes.length === 0) return null
  return (
    <ol className={`${KIT_NOTES} mt-2.5 ml-0.5 max-w-[1000px] space-y-0.5`}>
      {notes.map((note) => (
        <li key={note.n} className="flex gap-1.5">
          <span className="min-w-3 flex-none tabular-nums">{note.n}.</span>{' '}
          <span>
            <NoteWords note={note} boldTerm={boldTerm} alsoBold={alsoBold} />
          </span>
        </li>
      ))}
    </ol>
  )
}

/** The words after a note's lead term, with the first use of each `alsoBold` term in bold. */
function AlsoBold({ text, terms }: { text: string; terms: readonly string[] }) {
  const hits = terms
    .map((term) => ({ term, at: text.indexOf(term) }))
    .filter((hit) => hit.at >= 0)
    .sort((a, b) => a.at - b.at)
  if (hits.length === 0) return <>{text}</>
  const parts: ReactNode[] = []
  let from = 0
  for (const { term, at } of hits) {
    if (at < from) continue
    parts.push(
      text.slice(from, at),
      <b key={at} className="text-foreground font-semibold">
        {term}
      </b>
    )
    from = at + term.length
  }
  parts.push(text.slice(from))
  return <>{parts}</>
}

/** The note marks the kit captured from call sites that drew their own (kit capture C1, provisional). */
export type DefRefLook = 'kit' | 'em80' | 'chartTitle' | 'onPrimary' | 'onForestBand'

const DEF_REF_LOOK: Readonly<Record<Exclude<DefRefLook, 'kit'>, string>> = {
  em80: 'text-[0.8em]',
  chartTitle: 'ml-0.5 text-[0.6em]',
  onPrimary:
    'static ml-px align-super text-[0.72em] leading-[0] font-medium tabular-nums opacity-75',
  onForestBand: 'text-forest-200 ml-px align-[4px] text-[9px] leading-none font-bold',
}

/**
 * A figure's note number, beside its label: "Decided ¹" (§12: 0.72em, raised, 500). `title` carries
 * the note's words, so the mark explains itself without a trip to the notes.
 */
export function DefRef({
  n,
  title,
  look = 'kit',
}: {
  n: number
  title?: string | undefined
  look?: DefRefLook
}) {
  if (look !== 'kit') {
    return (
      <sup
        aria-hidden={look === 'chartTitle' ? true : undefined}
        className={DEF_REF_LOOK[look]}
        title={title}
      >
        {n}
      </sup>
    )
  }
  return (
    <sup className={title ? `${KIT_SUP} cursor-help` : KIT_SUP} title={title}>
      {n}
    </sup>
  )
}

/**
 * A note's words with its lead term in bold (design language §12): "Budget:" with its colon, or the term alone
 * where a comma or "=" follows it ("Small groups show as they are, …", "Remaining = …"). A note the server
 * sends no term for bolds its "Term:" only under `boldTerm` (Requests); plain otherwise.
 */
function NoteWords({
  note,
  boldTerm,
  alsoBold,
}: {
  note: DefinitionNote
  boldTerm: boolean
  alsoBold: readonly string[]
}) {
  const { term, text } = note
  // The page's terms (a mock's second terms) and the note's own (server `also_bold`), each bold at its first use.
  const more = [...alsoBold, ...(note.alsoBold ?? [])]
  if (term === undefined || !text.startsWith(term)) {
    return boldTerm ? <TermFirst text={text} /> : <AlsoBold text={text} terms={more} />
  }
  const next = text.charAt(term.length)
  if (next === ':') {
    return (
      <>
        <b className="text-foreground font-semibold">{`${term}:`}</b>
        <AlsoBold text={text.slice(term.length + 1)} terms={more} />
      </>
    )
  }
  // "Cancelled (⊘ before a name): …": the term alone is bold, its aside stays plain.
  if (next === ',' || text.startsWith(' =', term.length) || text.startsWith(' (', term.length)) {
    return (
      <>
        <b className="text-foreground font-semibold">{term}</b>
        <AlsoBold text={text.slice(term.length)} terms={more} />
      </>
    )
  }
  return boldTerm ? <TermFirst text={text} /> : <AlsoBold text={text} terms={more} />
}

/** "Term: the words" with the term in bold; a note with no colon stays plain. */
function TermFirst({ text }: { text: string }) {
  const at = text.indexOf(':')
  if (at <= 0) return <>{text}</>
  return (
    <>
      <b>{text.slice(0, at + 1)}</b>
      {text.slice(at + 1)}
    </>
  )
}
