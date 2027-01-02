/**
 * PocketBase for the Requests page's tests: made-up rows in memory, read through the page's own filters, so a wrong
 * filter brings the wrong rows. Use: `vi.mock('../lib/pocketbase', () => import('../test/requestsDb'))`.
 */
import { vi } from 'vitest'

export type Row = Record<string, unknown>

/** `a = 1 && (b = "x" || c.d = "")`, as a yes or no for one row. A relation's fields are read from its `expand`. */
function passes(filter: string, row: Row): boolean {
  const words = filter.match(/"[^"]*"|'[^']*'|[()]|&&|\|\||!=|=|>=|<=|[\w.-]+/g) ?? []
  let i = 0
  const read = (path: string): unknown => {
    const [head = '', ...rest] = path.split('.')
    if (rest.length === 0) return row[head]
    const related = (row['expand'] as Record<string, Row> | undefined)?.[head]
    return related?.[rest.join('.')]
  }
  const one = (): boolean => {
    if (words[i] === '(') {
      i += 1
      const yes = either()
      i += 1
      return yes
    }
    const [field = '', op, value = ''] = words.slice(i, i + 3)
    i += 3
    const has = String(read(field) ?? '')
    const wanted = value === 'null' ? '' : value.replace(/^["']|["']$/g, '')
    return op === '!=' ? has !== wanted : has === wanted
  }
  const both = (): boolean => {
    let yes = one()
    while (words[i] === '&&') {
      i += 1
      const next = one()
      yes = yes && next
    }
    return yes
  }
  const either = (): boolean => {
    let yes = both()
    while (words[i] === '||') {
      i += 1
      const next = both()
      yes = yes || next
    }
    return yes
  }
  return !filter || either()
}

export const db = {
  tables: {} as Record<string, Row[]>,
  /** A table's name, or a piece of a filter, whose read fails. */
  down: new Set<string>(),
  /** Every list read: which table, with which filter. */
  asked: [] as Array<{ table: string; filter: string }>,
  /** Saves in the table as the server does. A test may make it fail or wait. */
  update: vi.fn<(id: string, body: Row) => Promise<Row>>(),
  create: vi.fn<(body: Row) => Promise<Row>>(),
}

/** What is saved is there on the next read. */
export function save(id: string, body: Row): Promise<Row> {
  for (const rows of Object.values(db.tables)) {
    const at = rows.findIndex((r) => r['id'] === id)
    if (at < 0) continue
    const saved = { ...rows[at], ...body }
    rows[at] = { ...saved, requestee_id: saved['requestee_id'] ?? 0 }
    return Promise.resolve({ ...rows[at] })
  }
  return Promise.reject(new Error(`no row ${id}`))
}

export function resetDb(tables: Record<string, Row[]> = {}) {
  db.tables = tables
  db.down.clear()
  db.asked = []
  db.update.mockReset().mockImplementation(save)
  db.create.mockReset().mockResolvedValue({})
}

export const pb = {
  authStore: { token: '', isValid: true },
  collection: (table: string) => ({
    getFullList: ({ filter = '' }: { filter?: string } = {}) => {
      db.asked.push({ table, filter })
      if ([...db.down].some((d) => d === table || filter.includes(d))) {
        return Promise.reject(new Error('read timed out'))
      }
      return Promise.resolve(
        (db.tables[table] ?? []).filter((r) => passes(filter, r)).map((r) => ({ ...r }))
      )
    },
    getList: () => Promise.resolve({ items: [], totalItems: 0 }),
    getOne: (id: string) => {
      const row = (db.tables[table] ?? []).find((r) => r['id'] === id)
      return row ? Promise.resolve({ ...row }) : Promise.reject(new Error(`no row ${id}`))
    },
    update: db.update,
    create: db.create,
  }),
}
