import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect } from 'vitest'

import type { KitFamily } from '../registry/families'

export const FIXTURE_ROOT: string = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__')

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Compares `html` with `<root>/<family>/<callSite>.html`. With CAPTURE_WRITE=1 it writes the
 * fixture instead (refused in CI); that is only for commit A, on the unmigrated code.
 */
export function expectFixture(
  family: KitFamily,
  callSite: string,
  html: string,
  root: string = FIXTURE_ROOT
): void {
  if (!KEBAB.test(callSite)) {
    throw new Error(`fixture call-site "${callSite}" must be kebab-case`)
  }
  const path = join(root, family, `${callSite}.html`)
  if (process.env['CAPTURE_WRITE'] === '1') {
    if (process.env['CI']) throw new Error('CAPTURE_WRITE is refused in CI')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${html}\n`)
    return
  }
  if (!existsSync(path)) {
    throw new Error(
      `no fixture ${path}: generate it on the UNMIGRATED code with CAPTURE_WRITE=1 npx vitest run <test> (commit A only)`
    )
  }
  expect(`${html}\n`).toBe(readFileSync(path, 'utf8'))
}
