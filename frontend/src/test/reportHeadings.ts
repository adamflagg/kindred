import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Mock } from 'vitest'

/** Clicks every Copy, then every Download CSV, on the page: each table's name and the season line under it. */
export async function reportHeadings(
  writeText: Mock<(text: string) => Promise<void>>,
  downloadCsv: Mock<(content: string, name: string) => void>
): Promise<string[][]> {
  const heads: string[][] = []
  for (const [name, spy] of [
    ['Copy', writeText],
    ['Download CSV', downloadCsv],
  ] as const) {
    for (const button of screen.getAllByRole('button', { name })) {
      await userEvent.click(button)
      const lines = (spy.mock.calls.at(-1)?.[0] ?? '').split('\n').slice(0, 2)
      heads.push(lines.map((line) => line.replaceAll('"', '')))
    }
  }
  return heads
}
