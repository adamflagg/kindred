/**
 * `typescript` (6.x, for typescript-eslint and openapi-ts) and `@typescript/native`
 * (7.x, for type-checking) both ship a `tsc` bin, and npm links only one of them at
 * `node_modules/.bin/tsc`. A bare `tsc` in a script would run whichever won, with
 * nothing going red, so the scripts name the native compiler by path (#3386).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const FRONTEND = resolve(import.meta.dirname, '../..')
const NATIVE_TSC = 'node_modules/@typescript/native/bin/tsc'

const pkg = JSON.parse(readFileSync(resolve(FRONTEND, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
  devDependencies: Record<string, string>
}

/** The commands of one npm script that run a TypeScript compiler. */
const tscCommands = (script: string) =>
  (pkg.scripts[script] ?? '')
    .split('&&')
    .map((command) => command.trim())
    .filter((command) => /\btsc\b/.test(command))

describe('type-checking runs on native TypeScript', () => {
  it('type-check covers the app and the node config, both by explicit path', () => {
    expect(tscCommands('type-check')).toEqual([
      `node ${NATIVE_TSC} --noEmit`,
      `node ${NATIVE_TSC} --noEmit -p tsconfig.node.json`,
    ])
  })

  it('build type-checks by explicit path', () => {
    expect(tscCommands('build')).toEqual([`node ${NATIVE_TSC}`])
  })

  it('that path is the exact pinned version', () => {
    const pinned = /^npm:typescript@(7\.\d+\.\d+)$/.exec(
      pkg.devDependencies['@typescript/native'] ?? ''
    )?.[1]
    expect(pinned).toBeDefined()
    const version = execFileSync(process.execPath, [NATIVE_TSC, '-v'], {
      cwd: FRONTEND,
      encoding: 'utf8',
    })
    expect(version.trim()).toBe(`Version ${pinned}`)
  })
})
