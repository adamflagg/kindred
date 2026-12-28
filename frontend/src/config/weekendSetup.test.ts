/** Weekend › Setup has one address and one gate. Read from the source, so a frontend-only PR sees it. */
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import helpKeys from '../help/helpKeys.json'
import { WEEKEND_SETUP_PATH, cabinsToMeasure, setupUnitsPath } from './weekendSetup'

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

describe('the Weekend › Setup address', () => {
  it('is written in one place, besides the help list', () => {
    expect(naming(WEEKEND_SETUP_PATH)).toEqual(['config/weekendSetup.ts', 'help/helpKeys.json'])
  })

  it('has replaced the old address everywhere', () => {
    expect(naming('/manage/lodging')).toEqual([])
  })

  it('is the path of its help key and of the permission screen', () => {
    expect(helpKeys.find((entry) => entry.key === 'weekend.setup')?.path).toBe(
      `${WEEKEND_SETUP_PATH}/*`
    )
    expect(read('../../bunking/rbac/permissions.py')).toContain(
      `Screen("Weekend › Setup", "${WEEKEND_SETUP_PATH}")`
    )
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

  it('guards the page with bunking.manage, as /manage/lodging was', () => {
    const weekend = between('path="/weekend"', 'Popout routes')
    const route = weekend.slice(weekend.indexOf('path="setup/:section"'))
    expect(route).toMatch(
      /^path="setup\/:section"\s+element=\{\s+<RequirePermission permission=\{Permission\.BUNKING_MANAGE\}>\s+<ErrorBoundary>[\s\S]*?<WeekendSetupPage \/>/
    )
  })

  it('sends the old address on, whatever section it names', () => {
    const manage = between('{/* Manage routes', '{/* Summer Camp routes')
    expect(manage).toMatch(/path="lodging\/:section\?"\s+element=\{<LodgingMovedRedirect \/>\}/)
  })
})

describe('the cabins a link to Units points at', () => {
  it('are in its address, and read back from it', () => {
    const path = setupUnitsPath(['maple-front', 'lodge & annex'])
    expect(path.startsWith(`${WEEKEND_SETUP_PATH}/units?`)).toBe(true)
    expect(cabinsToMeasure(`${path.slice(path.indexOf('?'))}&year=2027`)).toEqual([
      'maple-front',
      'lodge & annex',
    ])
  })

  it('leave the address alone when there are none', () => {
    expect(setupUnitsPath([])).toBe(`${WEEKEND_SETUP_PATH}/units`)
    expect(cabinsToMeasure('?year=2027')).toEqual([])
  })
})
