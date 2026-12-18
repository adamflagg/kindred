/** Pure helpers for the kit fingerprint report: how alike two specimens' class sets are. */

export const DEFAULT_THRESHOLD = 0.35

export interface FingerprintPair {
  a: string
  b: string
  distance: number
  onlyA: string[]
  onlyB: string[]
}

/** Every token of every class="…" in the markup. */
export function classSet(html: string): ReadonlySet<string> {
  const out = new Set<string>()
  for (const m of html.matchAll(/\bclass="([^"]*)"/g)) {
    for (const token of (m[1] ?? '').split(/\s+/)) {
      if (token) out.add(token)
    }
  }
  return out
}

/** 1 − |a∩b|/|a∪b|; 0 when both are empty. */
export function jaccardDistance(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let inter = 0
  for (const t of a) if (b.has(t)) inter++
  const union = a.size + b.size - inter
  return union === 0 ? 0 : 1 - inter / union
}

/** Every unordered pair (any family) within the threshold, nearest first, then by id. */
export function candidatePairs(
  sets: ReadonlyMap<string, ReadonlySet<string>>,
  threshold: number
): FingerprintPair[] {
  const ids = [...sets.keys()].sort()
  const pairs: FingerprintPair[] = []
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i]
      const b = ids[j]
      if (a === undefined || b === undefined || a === b) continue
      const sa = sets.get(a)
      const sb = sets.get(b)
      if (!sa || !sb) continue
      const distance = jaccardDistance(sa, sb)
      if (distance > threshold) continue
      pairs.push({
        a,
        b,
        distance,
        onlyA: [...sa].filter((t) => !sb.has(t)).sort(),
        onlyB: [...sb].filter((t) => !sa.has(t)).sort(),
      })
    }
  }
  return pairs.sort(
    (x, y) => x.distance - y.distance || x.a.localeCompare(y.a) || x.b.localeCompare(y.b)
  )
}
