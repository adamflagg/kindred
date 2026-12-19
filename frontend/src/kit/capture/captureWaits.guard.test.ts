import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { CAPTURE_WAIT } from './wait'

const FILES = import.meta.glob<string>('./*.capture.test.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** The name a call is made through: `waitFor`, `vi.waitFor`, `screen.findByText`, `within(x).findAllByRole`. */
function calleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text
  return null
}

function namesTimeout(arg: ts.Expression | undefined): boolean {
  if (!arg) return false
  if (ts.isIdentifier(arg)) return arg.text === 'CAPTURE_WAIT'
  if (ts.isObjectLiteralExpression(arg)) {
    return arg.properties.some(
      (p) =>
        (ts.isPropertyAssignment(p) && p.name.getText() === 'timeout') ||
        (ts.isShorthandPropertyAssignment(p) && p.name.text === 'timeout') ||
        (ts.isSpreadAssignment(p) &&
          ts.isIdentifier(p.expression) &&
          p.expression.text === 'CAPTURE_WAIT')
    )
  }
  return false
}

function scan() {
  const seen: string[] = []
  const offenders: string[] = []
  for (const [path, source] of Object.entries(FILES)) {
    const file = path.replace('./', '')
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const name = calleeName(node.expression)
        const isWaitFor = name === 'waitFor'
        const isFind = name !== null && /^find(All)?By[A-Z]/.test(name)
        if (isWaitFor || isFind) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
          const label = `${file}:${line} ${name}`
          seen.push(label)
          if (!namesTimeout(node.arguments[isWaitFor ? 1 : 2])) offenders.push(label)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return { seen, offenders }
}

describe('capture waits', () => {
  it('every capture wait names its timeout', () => {
    expect(scan().offenders).toEqual([])
  })

  it('finds the waits (the scan is not empty)', () => {
    expect(scan().seen.length).toBeGreaterThan(300)
  })

  it('CAPTURE_WAIT waits 4 seconds', () => {
    expect(CAPTURE_WAIT).toEqual({ timeout: 4000 })
  })
})
