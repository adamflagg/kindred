/** Summer › Setup has one address and one gate. Read from the source, so a frontend-only PR sees it. */
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import helpKeys from '../help/helpKeys.json'
import { ADMIN_ROWS } from './accessMap'
import { SUMMER_SETUP_ACCESS, SUMMER_SETUP_PATH, SUMMER_SETUP_TABS } from './summerSetup'

const SRC = resolve(__dirname, '..')
const read = (path: string) => readFileSync(resolve(SRC, path), 'utf-8')

/** Every source file under src that is no test, fixture or generated type, and names `words`. */
function naming(words: string): string[] {
  return (readdirSync(SRC, { recursive: true }) as string[])
    .filter((path) => /\.(ts|tsx|json|css)$/.test(path) && !/\.test\.tsx?$/.test(path))
    .filter((path) => !path.includes('api-generated'))
    .filter((path) => readFileSync(join(SRC, path), 'utf-8').includes(words))
    .sort()
}

describe('the Summer › Setup address', () => {
  it('is written in one place, besides the help list', () => {
    expect(naming(SUMMER_SETUP_PATH)).toEqual(['config/summerSetup.ts', 'help/helpKeys.json'])
  })

  it('has replaced the old address everywhere', () => {
    expect(naming('/manage/config')).toEqual([])
  })

  it('is the path of its help key, and Setup is on the list of admin-only areas', () => {
    expect(helpKeys.find((entry) => entry.key === 'summer.setup')?.path).toBe(
      `${SUMMER_SETUP_PATH}/*`
    )
    expect(helpKeys.some((entry) => entry.key === 'manage.config')).toBe(false)
    expect(ADMIN_ROWS.flatMap((row) => row.screens)).toContainEqual({
      name: 'Summer › Setup',
      path: SUMMER_SETUP_PATH,
    })
  })
})

describe('the Summer › Setup tabs', () => {
  it('are Bunk Optimizer and Request Processing, each with its settings', () => {
    expect(SUMMER_SETUP_TABS.map(({ id, label, category }) => [id, label, category])).toEqual([
      ['optimizer', 'Bunk Optimizer', 'solver'],
      ['requests', 'Request Processing', 'processing'],
    ])
  })

  it('are for administrators, as Configuration was', () => {
    expect(SUMMER_SETUP_ACCESS).toEqual({ kind: 'admin' })
  })
})

describe('the routes in App.tsx', () => {
  const app = read('App.tsx')
  const between = (from: string, to: string) => {
    const start = app.indexOf(from)
    const end = app.indexOf(to, start)
    expect(start, from).toBeGreaterThan(-1)
    expect(end, to).toBeGreaterThan(start)
    return app.slice(start, end)
  }

  it('guards the page with AdminRoute, as /manage/config was', () => {
    const summer = between('{/* Summer Camp routes', '{/* Camp Analytics routes')
    const route = summer.slice(summer.indexOf('path="setup/:tab"'))
    expect(route).toMatch(
      /^path="setup\/:tab"\s+element=\{\s+<AdminRoute>\s+<ErrorBoundary>[\s\S]*?<SummerSetupPage \/>/
    )
  })

  it('are declared once: not under Analytics or Weekend, whose own Setup has the same path', () => {
    expect(app.match(/<SummerSetupPage \/>/g)).toHaveLength(1)
    expect(app.match(/to=\{`\$\{SUMMER_SETUP_PATH\}/g)).toHaveLength(1)
    // Summer's pair and Weekend's pair, and nothing else.
    expect(app.match(/path="setup["/]/g)).toHaveLength(4)
  })

  it('sends the old address on, whatever category it names', () => {
    const manage = between('{/* Manage routes', '{/* Summer Camp routes')
    expect(manage).toMatch(/path="config\/:category\?"\s+element=\{<ConfigMovedRedirect \/>\}/)
  })
})
