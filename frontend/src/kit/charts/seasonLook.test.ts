import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  OPENING_COLOR,
  SEASON_AHEAD,
  SEASON_BEHIND,
  SEASON_CANCELLED,
  seasonColor,
} from './seasonLook'

const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf8')
const block = (selector: string) => {
  const from = css.indexOf(`\n  ${selector} {`)
  return css.slice(from, css.indexOf('\n  }', from))
}

describe('season colours', () => {
  it('go by how many seasons back a season is, so ticking another one moves none', () => {
    const five = [0, 1, 2, 3, 4, 5].map(seasonColor)
    expect(new Set(five).size).toBe(6)
    expect(seasonColor(9)).toBe(seasonColor(5))
  })

  it('are set for light and for dark', () => {
    const named = [0, 1, 2, 3, 4, 5]
      .map(seasonColor)
      .concat(Object.values(OPENING_COLOR), SEASON_CANCELLED, SEASON_AHEAD, SEASON_BEHIND)
    for (const color of named) {
      const name = /^var\((--[a-z0-9-]+)\)$/.exec(color)?.[1] ?? ''
      for (const theme of [':root', '.dark'])
        expect(block(theme), `${theme} ${name}`).toMatch(new RegExp(`\n    ${name}: #[0-9a-f]{6};`))
    }
  })
})
