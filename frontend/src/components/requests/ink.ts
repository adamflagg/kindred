import { isAge, isApart, isFirst, type Book, type Req } from './model'

export const RED_INK = 'text-red-700 dark:text-red-400'

/** Full ink for what counts first, softer for a note, grey once declined. */
export function inkOf(r: Req, book: Book): string {
  if (r.status === 'declined') return 'text-muted-foreground'
  if (isApart(r) && isFirst(r, book)) return `${RED_INK} font-medium`
  return isFirst(r, book) || isAge(r) ? 'text-foreground' : 'text-foreground/65'
}
