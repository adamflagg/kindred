/**
 * The access map (Users › Permissions) names every page and says truly who can open it. This reads the
 * app's own routes, page gates, Camperships tabs and admin checks, so a page or gate that is added, moved
 * or changed fails here until its row in accessMap.ts says so.
 */
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join, relative, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { canOpenUserDrawer } from '../components/admin/users/usersPageModel'
import { Permission, type PermissionValue } from '../constants/permissions'
import { ADMIN_ROWS, EVERYBODY_ROWS, PERMISSION_PAGES } from './accessMap'
import { AID_SECTIONS, MONEY_OPEN_PERMISSIONS } from './aidNav'
import { LINEAGE_ROUTE } from './lineageRoute'
import { CAMPERSHIPS_OPEN_PERMISSIONS } from './programAccess'

const SRC = resolve(__dirname, '..')
const read = (file: string) => readFileSync(join(SRC, file), 'utf-8')
const APP = read('App.tsx').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

/** Read, not imported: the frontend image type-checks these tests without the rest of the repo. */
const facts = JSON.parse(read('../../scripts/guide/facts.json')) as {
  permissions: Record<PermissionValue, { area: string; screens: Array<{ path: string }> }>
}

const CODES = Object.values(Permission)
type Opener = 'everybody' | 'admins' | PermissionValue

interface Page {
  readonly path: string
  /** Any one of these opens it… */
  readonly openers: readonly Opener[]
  /** …once the page around it is open, which takes any one of these. */
  readonly inside: readonly Opener[]
}

/**
 * Every file that asks whether somebody is an admin, with the "Admins only" row that says what it shows them. Null:
 * it only passes the question on, or a permission's holders get the same.
 */
const ADMIN_CHECKS: Record<string, string | null> = {
  'components/AdminRoute.tsx': null,
  'components/CamperDetail.tsx': 'summer-debug',
  'components/ManageLayout.tsx': null,
  'components/ManageRedirects.tsx': null,
  'components/ViewAsSwitcher.tsx': 'view-as',
  'components/admin/users/PermissionsTab.tsx': 'roles',
  'components/admin/users/RoleDrawer.tsx': 'roles',
  'components/admin/users/RolesMatrix.tsx': 'roles',
  'components/admin/users/UserDrawer.tsx': 'roles',
  'components/admin/users/UsersTable.tsx': null,
  'config/manageTabs.ts': null,
  'hooks/index.ts': null,
  'hooks/useCanViewAs.ts': 'view-as',
  'hooks/useIsAdmin.ts': null,
  'hooks/usePermissions.ts': null,
  'layouts/AppLayout.tsx': 'summer-debug',
}

// ── Reading the app ───────────────────────────────────────────────────────────

/** Drawn around a page, never the page itself. */
const FRAMES =
  /^(ErrorBoundary|Suspense|PageSkeleton|RequirePermission|AdminRoute|SeasonGate|ViewAsPreviewNote)$/
/** Before signing in, or only a way to another page. */
const NOT_A_PAGE = /^(LoginPage|Navigate|\w*Redirect)$/
const LISTS: Record<string, readonly PermissionValue[]> = {
  CAMPERSHIPS_OPEN_PERMISSIONS,
  MONEY_OPEN_PERMISSIONS,
}

/** The people the first gate in a piece of source lets in; null without a gate. */
function gateIn(source: string): readonly Opener[] | null {
  const gate = /<(AdminRoute|RequirePermission)\b([^>]*)>/.exec(source)
  if (!gate) return null
  if (gate[1] === 'AdminRoute') return ['admins']
  const asks = (gate[2] ?? '').split('fallback=')[0] ?? ''
  const list = LISTS[/\.\.\.(\w+)/.exec(asks)?.[1] ?? '']
  const named = [...asks.matchAll(/Permission\.([A-Z_]+)/g)].map(
    (m) => Permission[m[1] as keyof typeof Permission]
  )
  const openers = list ?? named
  if (openers.length === 0) throw new Error(`Can't read who this gate lets in: ${gate[0]}`)
  return openers
}

/** The gate a page draws round itself, not in App.tsx (the Check Bunking window). */
function ownGate(page: string): readonly Opener[] | null {
  const file = new RegExp(`const ${page} = lazy\\(\\s*\\(\\) =>\\s*import\\('\\./([^']+)'\\)`).exec(
    APP
  )
  if (!file?.[1])
    throw new Error(`App.tsx doesn't load ${page} with lazy(), so its gate can't be read`)
  const at = [`${file[1]}.tsx`, `${file[1]}/index.tsx`].find((f) => existsSync(join(SRC, f)))
  if (!at) throw new Error(`No file for ${page}`)
  const source = read(at)
  // Returned whole, round the page: a gate further in holds back a part of it.
  const drawn = /return \(?\s*(<(?:AdminRoute|RequirePermission)\b[^>]*>)/.exec(source)?.[1]
  return drawn === undefined ? null : gateIn(drawn)
}

/** Every path App.tsx declares, with what it draws; null for one with routes inside. */
function declaredRoutes(): Array<{ path: string; element: string | null }> {
  const out: Array<{ path: string; element: string | null }> = []
  const above: string[] = []
  for (const tag of APP.matchAll(/<Route(?=[\s>])|<\/Route>/g)) {
    if (tag[0] === '</Route>') {
      above.pop()
      continue
    }
    // To the tag's own ">", past any inside its {…}.
    let end = tag.index
    for (let depth = 0; APP[end] !== '>' || depth > 0; end++) {
      if (APP[end] === '{') depth++
      else if (APP[end] === '}') depth--
    }
    const props = APP.slice(tag.index, end)
    const at = props.indexOf('element=')
    const own = (at < 0 ? props : props.slice(0, at)).replace(
      '{LINEAGE_ROUTE}',
      `"${LINEAGE_ROUTE}"`
    )
    if (own.includes('path={')) throw new Error(`Can't read this path: ${own}`)
    const named = /path="([^"]*)"/.exec(own)?.[1]
    const base = above.at(-1) ?? ''
    const path =
      named === undefined
        ? base
        : named.startsWith('/')
          ? named
          : `${base.replace(/\/$/, '')}/${named}`
    const leaf = props.endsWith('/')
    out.push({ path, element: leaf && at >= 0 ? props.slice(at) : null })
    if (!leaf) above.push(path)
  }
  return out
}

function appPages(): Page[] {
  return declaredRoutes().flatMap(({ path, element }): Page[] => {
    if (element === null) return []
    const drawn = [...element.matchAll(/<([A-Z]\w*)/g)].map((m) => m[1] ?? '')
    const pages = drawn.filter((name) => !FRAMES.test(name))
    if (pages.length !== 1)
      throw new Error(`One page expected at ${path}, found: ${pages.join(', ')}`)
    const page = pages[0] ?? ''
    if (NOT_A_PAGE.test(page)) return []
    const openers = gateIn(element) ?? ownGate(page) ?? ['everybody']
    // A Camperships section's tabs each have a gate of their own.
    const section = AID_SECTIONS.find((s) => path === `${s.path}/:tab?`)
    if (!section) return [{ path, openers, inside: openers }]
    return section.tabs.map((tab) => {
      const both = tab.access.anyOf.filter((p) => openers.includes(p))
      return {
        path: `${section.path}/${tab.slug}`,
        openers: both.length > 0 ? both : tab.access.anyOf,
        inside: openers,
      }
    })
  })
}

const PAGES = appPages()
const pageAt = (path: string) => PAGES.find((p) => p.path === path)

// ── The map ───────────────────────────────────────────────────────────────────

/** A permission's entry, or what to do about the missing one (vitest checks no types). */
function entryOf(code: PermissionValue) {
  const all: Partial<typeof PERMISSION_PAGES> = PERMISSION_PAGES
  const entry = all[code]
  if (!entry)
    throw new Error(
      `${code} is not on the map: add it to PERMISSION_PAGES in config/accessMap.ts with the pages it opens, ` +
        'and what it needs beside it if it is no use alone'
    )
  return entry
}

const MAP_ROWS: Array<{ who: Opener; row: string; pages: readonly string[] }> = [
  ...EVERYBODY_ROWS.map((r) => ({
    who: 'everybody' as const,
    row: `EVERYBODY_ROWS "${r.name}"`,
    pages: r.pages,
  })),
  ...CODES.map((code) => ({
    who: code,
    row: `PERMISSION_PAGES['${code}']`,
    pages: entryOf(code).pages,
  })),
  ...ADMIN_ROWS.map((r) => ({
    who: 'admins' as const,
    row: `ADMIN_ROWS "${r.name}"`,
    pages: r.pages,
  })),
]
const WHERE: Record<string, string> = {
  everybody: 'a row of EVERYBODY_ROWS',
  admins: 'a row of ADMIN_ROWS',
}

describe('reading the app', () => {
  it('reads who each kind of gate lets in', () => {
    const who = (path: string) => pageAt(path)?.openers
    expect(who('/summer/sessions')).toEqual(['everybody'])
    expect(who('/manage/lineage')).toEqual(['registration.manage'])
    expect(who('/summer/debug/pipeline/:traceId')).toEqual(['admins'])
    expect(who('/aid/today')).toEqual(['financial_aid.view', 'financial_aid.summary'])
    expect(who('/aid/requests')).toEqual(['financial_aid.view'])
    expect(who('/session/:sessionId/post-check')).toEqual(['bunking.manage'])
    // The link to it shows with this permission only (owner ruling 308).
    expect(who('/summer/session/:sessionId/compare')).toEqual(['bunking.manage'])
    expect(who('/aid/money/funders')).toEqual(['financial_aid.view', 'financial_aid.grantors'])
    expect(pageAt('/aid/season/scenarios')).toEqual({
      path: '/aid/season/scenarios',
      openers: ['financial_aid.rules'],
      inside: ['financial_aid.view'],
    })
    for (const path of ['/login', '/', '/summer/setup', '/aid/money/:tab?'])
      expect(pageAt(path), path).toBeUndefined()
  })
})

describe('what everybody can open', () => {
  it('says all that Users shows of a person: their email, when they were last active and their roles (ruling 311)', () => {
    expect(EVERYBODY_ROWS.find((r) => r.key === 'users')?.does).toBe(
      'See who can sign in, their email, when they were last active and which roles they hold. And your own account.'
    )
  })
})

describe('the map is complete', () => {
  it('names every page, for everybody who can open it', () => {
    const missing = PAGES.flatMap((page) =>
      page.openers
        .filter((who) => !MAP_ROWS.some((r) => r.who === who && r.pages.includes(page.path)))
        .map(
          (who) =>
            `${page.path} opens for ${who}: add it to the pages of ${WHERE[who] ?? `PERMISSION_PAGES['${who}']`} ` +
            'in config/accessMap.ts, and make its words say what people can do there'
        )
    )
    expect(missing).toEqual([])
  })

  it('claims no page that is gone, or that opens for others', () => {
    const wrong = MAP_ROWS.flatMap(({ who, row, pages }) =>
      pages
        .filter((path) => !pageAt(path)?.openers.includes(who))
        .map((path) => {
          const page = pageAt(path)
          return `${row} lists ${path}, which ${page ? `opens for ${page.openers.join(' or ')}` : 'is no page of the app'}: correct config/accessMap.ts`
        })
    )
    expect(wrong).toEqual([])
  })

  it('has a row for everything a page shows to admins only', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.') && !/^(kit|test|types)\//.test(f))
      .filter((f) => /\b(isAdmin|realIsAdmin|useIsAdmin|useCanViewAs)\b/.test(read(f)))
      .map((f) => relative(SRC, join(SRC, f)))
    const unknown = files
      .filter((f) => !(f in ADMIN_CHECKS))
      .map(
        (f) =>
          `${f} asks whether somebody is an admin: say what it shows them in a row of ADMIN_ROWS ` +
          "in config/accessMap.ts, then add the file and that row's key to ADMIN_CHECKS in this test"
      )
    expect(unknown).toEqual([])
    expect(Object.keys(ADMIN_CHECKS).filter((f) => !files.includes(f))).toEqual([])
    const keys = ADMIN_ROWS.map((r) => r.key)
    expect(Object.values(ADMIN_CHECKS).filter((k) => k !== null && !keys.includes(k))).toEqual([])
  })
})

describe('every line is true', () => {
  const matches = (page: string, path: string) =>
    new RegExp(
      `^${page
        .split('/')
        .filter(Boolean)
        .map((p) =>
          p === '*'
            ? '(/.*)?'
            : /^:.*\?$/.test(p)
              ? '(/[^/]+)?'
              : p.startsWith(':')
                ? '/[^/]+'
                : `/${p}`
        )
        .join('')}$`
    ).test(path)

  /** Whether any of `who` can open the page a link goes to; a section's own address goes to its first page. */
  const opens = (link: string, who: readonly Opener[]) => {
    const path = link.split('?')[0] ?? ''
    const exact = PAGES.filter((p) => matches(p.path, path))
    const pages = exact.length > 0 ? exact : PAGES.filter((p) => p.path.startsWith(`${path}/`))
    const declared = exact.length > 0 || declaredRoutes().some((r) => matches(r.path, path))
    return declared && pages.some((p) => p.openers.some((o) => who.includes(o)))
  }

  it('links only to pages its people can open', () => {
    const links = [
      ...EVERYBODY_ROWS.flatMap((r) =>
        r.screens.map((s) => [r.name, s.path, ['everybody']] as const)
      ),
      ...ADMIN_ROWS.flatMap((r) =>
        r.screens.map((s) => [r.name, s.path, ['everybody', 'admins']] as const)
      ),
      ...CODES.flatMap((code) =>
        facts.permissions[code].screens.map(
          (s) => [code, s.path, ['everybody', code, ...entryOf(code).needs]] as const
        )
      ),
    ]
    expect(links.filter(([, path, who]) => !opens(path, who))).toEqual([])
  })

  it("promises no change to an admin's roles, which no screen offers", () => {
    expect(canOpenUserDrawer({ id: 'other', is_admin: true }, 'me', true)).toBe(false)
    expect(ADMIN_ROWS.find((r) => r.key === 'roles')?.does).not.toMatch(/change an admin's roles/)
  })

  it("says whose the counselors' names on Bunk Analysis are: Staff retention's (owner ruling 281)", () => {
    const row = EVERYBODY_ROWS.find((r) => r.key === 'analytics')
    expect(row?.does).toContain("counselors' names on Bunk Analysis show with Staff retention")
    expect(row?.does).not.toContain('admins only')
  })

  it('says what a Camperships permission needs when it opens no menu alone', () => {
    const menu: readonly PermissionValue[] = CAMPERSHIPS_OPEN_PERMISSIONS
    for (const code of CODES) {
      const { needs } = entryOf(code)
      const alone = facts.permissions[code].area !== 'Camperships' || menu.includes(code)
      expect(needs.length === 0, code).toBe(alone)
      expect(needs.filter((n) => !menu.includes(n))).toEqual([])
    }
  })

  it('a permission for one tab needs what opens the page around it', () => {
    for (const page of PAGES)
      for (const who of page.openers)
        if (!page.inside.includes(who))
          expect(entryOf(who as PermissionValue).needs, page.path).toEqual(page.inside)
  })

  it('only a permission nothing checks has no screen ("Not checked anywhere")', () => {
    const asked = (readdirSync(SRC, { recursive: true }) as string[])
      .filter(
        (f) =>
          /\.tsx?$/.test(f) && !f.includes('.test.') && !/^(kit|test|config\/accessMap)/.test(f)
      )
      .map(read)
      .join('\n')
    for (const [name, code] of Object.entries(Permission))
      expect(asked.includes(`Permission.${name}`), code).toBe(
        facts.permissions[code].screens.length > 0
      )
  })
})
