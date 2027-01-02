/** Where a request's name stands in the words it was read from. */
import { bare, type Book, type Req } from './model'

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z]/g, '')

/** The same word, or one letter off. */
function near(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    a.slice(i) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i)
  )
}

const SHORT_PIECE = 34

/** From and to, in letters: the piece it was read from when that is short, else the name itself. */
export function spot(text: string, r: Req, book: Book): [number, number] | undefined {
  const piece = (r.source_fragment ?? '').trim()
  const at = piece ? text.indexOf(piece) : -1
  if (at >= 0 && piece.length <= SHORT_PIECE && piece.length < text.trim().length) {
    return [at, at + piece.length]
  }
  const p = book.people.get(r.requestee_id)
  const wanted = (p ? [p.first_name, p.last_name] : bare(r.requested_person_name).split(' '))
    .map(plain)
    .filter((w) => w.length > 2)
  const words = [...text.matchAll(/[\p{L}'’-]+/gu)].map((m) => ({
    from: m.index,
    to: m.index + m[0].length,
    word: plain(m[0]),
  }))
  const [first, last] = [wanted[0], wanted.at(-1)]
  // A text that is only the name needs no mark.
  if (first === undefined || last === undefined || words.length <= wanted.length) return undefined
  if (wanted.length > 1) {
    const i = words.findIndex((w, n) => near(w.word, first) && near(words[n + 1]?.word ?? '', last))
    const [start, end] = [words[i], words[i + 1]]
    if (start && end) return [start.from, end.to]
  }
  const alone = words.find((w) => near(w.word, last)) ?? words.find((w) => near(w.word, first))
  return alone && [alone.from, alone.to]
}

/** A long text cut down to what stands around the name, in whole sentences where it can. */
export function around(text: string, at: number, length: number): string {
  let from = Math.max(0, at - 130)
  let to = Math.min(text.length, at + length + 130)
  const sentence = text.slice(0, at).lastIndexOf('. ')
  if (sentence >= 0 && sentence > from - 60 && at - sentence < 260) from = sentence + 2
  else if (at < 200) from = 0
  else from = text.indexOf(' ', from) + 1
  const stop = text.slice(at + length).search(/[.!?](\s|$)/)
  if (stop >= 0 && stop < 220) to = at + length + stop + 1
  else if (to < text.length) to = text.lastIndexOf(' ', to)
  return `${from > 0 ? '… ' : ''}${text.slice(from, to)}${to < text.length ? ' …' : ''}`
}
