/**
 * The short chip text for an award type on the Requests row, derived from the type's label (which is data from the
 * season's rules, never a literal here): the initials of its words, at most four; a one-word label gives its first
 * three letters.
 */
export function awardTypeChip(label: string): string {
  const words = label.split(/[\s-]+/).filter((w) => w !== '')
  if (words.length <= 1) return (words[0] ?? '').slice(0, 3).toUpperCase()
  return words
    .slice(0, 4)
    .map((w) => w.charAt(0).toUpperCase())
    .join('')
}
