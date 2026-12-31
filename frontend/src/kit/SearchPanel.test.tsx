import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import {
  SearchDrop,
  SearchDropRow,
  SearchPanel,
  SearchPanelEmpty,
  SearchPanelInput,
  SearchPanelList,
  SearchPanelRow,
  SearchPickList,
  SearchPickRow,
  SearchResults,
  SearchResultsEmpty,
  SearchResultsRow,
} from './SearchPanel'

const sorted = (s: string | null) => (s ?? '').split(/\s+/).filter(Boolean).sort()
const toks = (s: string) => sorted(s)

describe('SearchPanel', () => {
  it('draws the drop panel, and lift adds -translate-y-full', () => {
    const { rerender } = render(<SearchPanel data-testid="p">x</SearchPanel>)
    expect(sorted(screen.getByTestId('p').getAttribute('class'))).toEqual(
      toks('bg-background fixed z-50 flex w-[260px] flex-col rounded-lg border shadow-lg')
    )
    rerender(
      <SearchPanel data-testid="p" look="lift">
        x
      </SearchPanel>
    )
    expect(sorted(screen.getByTestId('p').getAttribute('class'))).toEqual(
      toks('bg-background fixed z-50 w-[260px] -translate-y-full rounded-lg border shadow-lg')
    )
  })

  it('passes ref, style and data-panel through to the panel', () => {
    const ref = createRef<HTMLDivElement>()
    render(
      <SearchPanel ref={ref} data-panel="x-picker" style={{ top: 4, left: 8 }}>
        x
      </SearchPanel>
    )
    const el = document.querySelector('[data-panel="x-picker"]') as HTMLElement
    expect(ref.current).toBe(el)
    expect(el.style.top).toBe('4px')
    expect(el.style.left).toBe('8px')
  })

  it('the input carries today’s classes and passes autoFocus, placeholder, value, onChange', () => {
    render(
      <SearchPanelInput autoFocus placeholder="Filter campers…" value="Em" onChange={() => {}} />
    )
    const input = screen.getByPlaceholderText('Filter campers…')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('Em')
    expect(sorted(input.getAttribute('class'))).toEqual(
      toks('w-full rounded-t-lg border-b px-3 py-2 text-sm outline-none')
    )
  })

  it('the list is a listbox with max-h-48 overflow-y-auto and keeps its aria-label', () => {
    render(<SearchPanelList aria-label="Choose">x</SearchPanelList>)
    const list = screen.getByRole('listbox', { name: 'Choose' })
    expect(sorted(list.getAttribute('class'))).toEqual(toks('max-h-48 overflow-y-auto'))
  })

  it('a row is a type=button role=option aria-selected=false button', () => {
    render(<SearchPanelRow>Emma Johnson</SearchPanelRow>)
    const row = screen.getByRole('option', { name: 'Emma Johnson' })
    expect(row.tagName).toBe('BUTTON')
    expect(row).toHaveAttribute('type', 'button')
    expect(row).toHaveAttribute('aria-selected', 'false')
    expect(sorted(row.getAttribute('class'))).toEqual(
      toks('hover:bg-muted w-full px-3 py-1.5 text-left text-sm')
    )
  })

  it('a swatch row draws the coloured dot first and lays out in a row', () => {
    render(<SearchPanelRow swatch="#ff0000">Group</SearchPanelRow>)
    const row = screen.getByRole('option')
    expect(sorted(row.getAttribute('class'))).toEqual(
      toks('hover:bg-muted flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm')
    )
    const dot = row.firstElementChild as HTMLElement
    expect(dot.tagName).toBe('SPAN')
    expect(dot).toHaveAttribute('aria-hidden', 'true')
    expect(sorted(dot.getAttribute('class'))).toEqual(
      toks('h-2.5 w-2.5 flex-shrink-0 rounded-full')
    )
    expect(dot.style.backgroundColor).toBe('rgb(255, 0, 0)')
  })

  it('the empty line is a muted paragraph', () => {
    render(<SearchPanelEmpty>None</SearchPanelEmpty>)
    const p = screen.getByText('None')
    expect(p.tagName).toBe('P')
    expect(sorted(p.getAttribute('class'))).toEqual(toks('text-muted-foreground px-3 py-2 text-sm'))
  })

  it('search results: the card list, the muted empty div, and a row with no type attribute that takes bg-primary/10 text-primary when picked', () => {
    render(
      <SearchResults>
        <SearchResultsEmpty>No campers found</SearchResultsEmpty>
        <SearchResultsRow>Plain</SearchResultsRow>
        <SearchResultsRow picked>Picked</SearchResultsRow>
      </SearchResults>
    )
    const empty = screen.getByText('No campers found')
    expect(empty.tagName).toBe('DIV')
    expect(sorted(empty.getAttribute('class'))).toEqual(toks('text-muted-foreground p-3 text-sm'))
    expect(sorted(empty.parentElement?.getAttribute('class') ?? null)).toEqual(
      toks('border-border bg-card shadow-lodge mt-2 max-h-40 overflow-y-auto rounded-xl border')
    )
    const base =
      'hover:bg-muted/50 w-full px-4 py-2.5 text-left text-sm transition-colors first:rounded-t-xl last:rounded-b-xl'
    const plain = screen.getByText('Plain')
    expect(plain).not.toHaveAttribute('type')
    expect(sorted(plain.getAttribute('class'))).toEqual(toks(base))
    expect(sorted(screen.getByText('Picked').getAttribute('class'))).toEqual(
      toks(`${base} bg-primary/10 text-primary`)
    )
  })

  it('search drop: a ul card whose rows are li > button type=button, bg-muted/60 only on the active row', () => {
    render(
      <SearchDrop>
        <SearchDropRow>Idle</SearchDropRow>
        <SearchDropRow active>Active</SearchDropRow>
      </SearchDrop>
    )
    const list = screen.getByRole('list')
    expect(list.tagName).toBe('UL')
    expect(sorted(list.getAttribute('class'))).toEqual(
      toks('card-lodge shadow-lodge-lg absolute right-0 z-50 mt-1 w-80 p-1')
    )
    const idle = screen.getByText('Idle')
    expect(idle.tagName).toBe('BUTTON')
    expect(idle.parentElement?.tagName).toBe('LI')
    expect(idle).toHaveAttribute('type', 'button')
    const base = 'w-full rounded-md px-2 py-1.5 text-left text-sm'
    expect(sorted(idle.getAttribute('class'))).toEqual(toks(base))
    expect(sorted(screen.getByText('Active').getAttribute('class'))).toEqual(
      toks(`${base} bg-muted/60`)
    )
  })

  it('search pick list: the max-h-48 list, and a row with no type attribute that takes the forest ring when picked and hover:bg-muted/50 when not', () => {
    render(
      <SearchPickList>
        <SearchPickRow>Idle</SearchPickRow>
        <SearchPickRow picked>Picked</SearchPickRow>
      </SearchPickList>
    )
    const idle = screen.getByText('Idle')
    expect(sorted(idle.parentElement?.getAttribute('class') ?? null)).toEqual(
      toks('max-h-48 space-y-1 overflow-y-auto')
    )
    expect(idle).not.toHaveAttribute('type')
    const base =
      'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors'
    expect(sorted(idle.getAttribute('class'))).toEqual(toks(`${base} hover:bg-muted/50`))
    expect(sorted(screen.getByText('Picked').getAttribute('class'))).toEqual(
      toks(`${base} bg-forest-100 dark:bg-forest-800/40 ring-forest-500 ring-2`)
    )
  })
})
