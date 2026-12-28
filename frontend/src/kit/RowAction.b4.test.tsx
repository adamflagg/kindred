/**
 * B4 (owner 2026-12-08, "what is the call to action in each scenario"): a row's MAIN action is the fix, drawn as the
 * green row button; Mark Reviewed is the small quiet one under it ("looked, nothing to do"); a row with two fixes
 * stacks them, each tagged with its session. Design-language rule 29. Fictional rows.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { DataTable, type DataColumn } from './DataTable'
import { actionColumn, type RowActionSpec } from './RowAction'
import * as cs from './tokens'

interface Row {
  id: string
  specs: readonly RowActionSpec[]
}

function renderRows(rows: Row[]) {
  const columns: Array<DataColumn<Row>> = [
    { key: 'camper', header: 'Camper', width: 150, value: (r) => r.id },
    actionColumn<Row>({ width: 150, action: (r) => r.specs }),
  ]
  render(
    <MemoryRouter>
      <DataTable<Row> rows={rows} columns={columns} rowKey={(r) => r.id} csvFilename="x.csv" />
    </MemoryRouter>
  )
}
const rowOf = (key: string) => document.querySelector(`tr[data-row-key="${key}"]`) as HTMLElement

describe('the B4 row buttons (rule 29)', () => {
  it('the main button is the 20px row button dressed forest: filled, white ink', () => {
    for (const c of ['h-5', 'box-border', 'leading-4', 'text-xs', 'font-semibold'])
      expect(cs.KIT_ROW_BTN_MAIN).toContain(c)
    expect(cs.KIT_ROW_BTN_MAIN).toContain('bg-forest-700')
    expect(cs.KIT_ROW_BTN_MAIN).toContain('text-white')
    expect(cs.KIT_ROW_BTN_MAIN).not.toContain('bg-card')
  })

  it('the quiet button is smaller and grey: 11px muted ink on card white, never forest', () => {
    expect(cs.KIT_ROW_BTN_QUIET).toContain('text-[11px]')
    expect(cs.KIT_ROW_BTN_QUIET).toContain('bg-card')
    expect(cs.KIT_ROW_BTN_QUIET).toContain('text-muted-foreground')
    expect(cs.KIT_ROW_BTN_QUIET).not.toContain('forest')
  })
})

describe('actionColumn with tones', () => {
  it('draws the main action as the forest button and Mark Reviewed under it as the quiet one', () => {
    const fix = vi.fn()
    const look = vi.fn()
    renderRows([
      {
        id: 'a',
        specs: [
          { label: 'Check Request…', tone: 'main', onClick: fix },
          { label: 'Mark Reviewed', tone: 'quiet', onClick: look },
        ],
      },
    ])
    const main = within(rowOf('a')).getByRole('button', { name: 'Check Request…' })
    const quiet = within(rowOf('a')).getByRole('button', { name: 'Mark Reviewed' })
    expect(main.className).toBe(cs.KIT_ROW_BTN_MAIN)
    expect(quiet.className).toBe(cs.KIT_ROW_BTN_QUIET)
    // stacked: the quiet button is on a line of its own after the main one
    const lines = rowOf('a').querySelectorAll('[data-action-line]')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContainElement(main)
    expect(lines[1]).toContainElement(quiet)
    fireEvent.click(main)
    expect(fix).toHaveBeenCalledOnce()
    fireEvent.click(quiet)
    expect(look).toHaveBeenCalledOnce()
  })

  it('stacks two fixes on their own lines, each led by its session tag', () => {
    renderRows([
      {
        id: 'b',
        specs: [
          { label: 'Cancel Request…', tone: 'main', tag: 'S3', onClick: vi.fn() },
          { label: 'Give a Reason…', tone: 'main', tag: 'TWR', onClick: vi.fn() },
        ],
      },
    ])
    const lines = rowOf('b').querySelectorAll('[data-action-line]')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toHaveTextContent(/^S3Cancel Request…$/)
    expect(lines[1]).toHaveTextContent(/^TWRGive a Reason…$/)
    expect(within(lines[0] as HTMLElement).getByText('S3').className).toBe(cs.KIT_ROW_ACTION_TAG)
  })

  it('keeps untagged main buttons side by side on one line (Link… · Ignore…)', () => {
    renderRows([
      {
        id: 'c',
        specs: [
          { label: 'Link…', tone: 'main', onClick: vi.fn() },
          { label: 'Ignore…', onClick: vi.fn() },
          { label: 'Mark Reviewed', tone: 'quiet', onClick: vi.fn() },
        ],
      },
    ])
    const lines = rowOf('c').querySelectorAll('[data-action-line]')
    expect(lines).toHaveLength(2)
    expect(
      within(lines[0] as HTMLElement)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['Link…', 'Ignore…'])
    expect(screen.getByRole('button', { name: 'Ignore…' }).className).toBe(cs.KIT_ROW_BTN)
  })

  it('leaves a row with no tones exactly as before: one plain row button, no lines', () => {
    renderRows([{ id: 'd', specs: [{ label: 'Add a Request…', onClick: vi.fn() }] }])
    expect(rowOf('d').querySelectorAll('[data-action-line]')).toHaveLength(0)
    expect(within(rowOf('d')).getByRole('button').className).toBe(cs.KIT_ROW_BTN)
  })
})

describe('stacked lines in a narrow action column (B4 review, 2026-12-08)', () => {
  it('lets a long session tag wrap above its button instead of pushing the button out of the cell', () => {
    renderRows([
      {
        id: 'a',
        specs: [
          { label: 'Cancel Request…', tone: 'main', tag: 'Session 1', onClick: vi.fn() },
          { label: 'Check Request…', tone: 'main', tag: 'River `n` Ridge Quest', onClick: vi.fn() },
        ],
      },
    ])
    for (const line of rowOf('a').querySelectorAll('[data-action-line]'))
      expect(line.className).toContain('flex-wrap')
  })

  it('draws two fixes with the same words (two requests to settle) as two buttons, keyed apart', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderRows([
      {
        id: 'a',
        specs: [
          { label: 'Settle Session…', tone: 'main', onClick: vi.fn() },
          { label: 'Settle Session…', tone: 'main', onClick: vi.fn() },
        ],
      },
    ])
    expect(within(rowOf('a')).getAllByRole('button', { name: 'Settle Session…' })).toHaveLength(2)
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/)
    errors.mockRestore()
  })
})
