/**
 * The two-page season pair's rules (design-language: Season pair). Seasons run oldest to newest and
 * two are on show, `left` being the older. The owner-approved year-click rule: a year on screen swaps
 * sides; an earlier year not on screen lands on the LEFT page; a later one on the RIGHT page. The
 * pair is always two seasons in a row; at either end the answer is an edge, never a turn.
 */
export type SeasonPairMove =
  | { readonly kind: 'turn'; readonly left: number }
  | { readonly kind: 'edge'; readonly side: 'left' | 'right' }

const turn = (left: number): SeasonPairMove => ({ kind: 'turn', left })

/** The season before `year` in the list (or `year` itself when it is first). */
function before(seasons: readonly number[], year: number): number {
  const i = seasons.indexOf(year)
  return i > 0 ? (seasons[i - 1] as number) : year
}

/** The season after `year` in the list (or `year` itself when it is last). */
function after(seasons: readonly number[], year: number): number {
  const i = seasons.indexOf(year)
  return i >= 0 && i < seasons.length - 1 ? (seasons[i + 1] as number) : year
}

export function pairAfterClick(
  given: readonly number[],
  left: number,
  clicked: number
): SeasonPairMove {
  const seasons = [...given].sort((a, b) => a - b)
  const first = seasons[0]
  const last = seasons[seasons.length - 1]
  const right = after(seasons, left)
  if (clicked === left) {
    return left === first ? { kind: 'edge', side: 'left' } : turn(before(seasons, left))
  }
  if (clicked === right) {
    return right === last ? { kind: 'edge', side: 'right' } : turn(right)
  }
  if (clicked < left) return turn(clicked)
  return turn(before(seasons, clicked))
}

export function pairAfterStep(
  given: readonly number[],
  left: number,
  step: -1 | 1
): SeasonPairMove {
  const seasons = [...given].sort((a, b) => a - b)
  const first = seasons[0]
  const last = seasons[seasons.length - 1]
  if (step === -1) {
    return left === first ? { kind: 'edge', side: 'left' } : turn(before(seasons, left))
  }
  const right = after(seasons, left)
  return right === last ? { kind: 'edge', side: 'right' } : turn(right)
}
