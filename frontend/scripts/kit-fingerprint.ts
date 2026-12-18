/**
 * Kit fingerprint report: lists kit entries whose rendered class sets are near each other,
 * as consolidation candidates. A report only; nothing gates on it.
 *
 *   npx tsx scripts/kit-fingerprint.ts [--threshold <0..1>] [--json]
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { KIT_REGISTRY } from '../src/kit/registry'
import {
  DEFAULT_THRESHOLD,
  candidatePairs,
  classSet,
} from '../src/kit/registry/fingerprint'

function parseArgs(argv: string[]): { threshold: number; json: boolean } | null {
  let threshold = DEFAULT_THRESHOLD
  let json = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') {
      json = true
    } else if (arg === '--threshold') {
      const value = argv[++i]
      const n = value === undefined || value.trim() === '' ? NaN : Number(value)
      if (!Number.isFinite(n) || n < 0 || n > 1) return null
      threshold = n
    } else {
      return null
    }
  }
  return { threshold, json }
}

const args = parseArgs(process.argv.slice(2))
if (!args) {
  console.error('usage: kit-fingerprint.ts [--threshold <0..1>] [--json]')
  process.exit(2)
}

const sets = new Map<string, ReadonlySet<string>>()
const skipped: string[] = []
for (const entry of KIT_REGISTRY) {
  try {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, entry.specimen()))
    sets.set(entry.id, classSet(html))
  } catch (err) {
    skipped.push(`skipped ${entry.id}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

const info = new Map(KIT_REGISTRY.map((e) => [e.id, e]))
const pairs = candidatePairs(sets, args.threshold)
const label = (id: string): string => {
  const e = info.get(id)
  return `${id} (${e?.family ?? '?'}, ${e?.status ?? '?'})`
}

if (args.json) {
  console.log(
    JSON.stringify(
      pairs.map((p) => ({
        ...p,
        statusA: info.get(p.a)?.status,
        statusB: info.get(p.b)?.status,
      })),
      null,
      2
    )
  )
} else {
  console.log(
    `kit fingerprint: ${sets.size + skipped.length} entries, ${skipped.length} skipped, threshold ${args.threshold}`
  )
  for (const line of skipped) console.log(line)
  for (const p of pairs) {
    console.log(
      `${p.distance.toFixed(2)}  ${label(p.a)} ~ ${label(p.b)}  only ${p.a}: ${p.onlyA.join(' ')}  only ${p.b}: ${p.onlyB.join(' ')}`
    )
  }
}
