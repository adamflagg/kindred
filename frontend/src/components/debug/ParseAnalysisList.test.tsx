import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ParseAnalysisList } from './ParseAnalysisList'

const request = {
  id: 'req-1',
  requester_name: 'Emma Johnson',
  requester_cm_id: 1001,
  source_field: 'bunk_request_form',
  original_text: 'Please bunk with Sofia',
  year: 2026,
  has_debug_result: false,
  has_production_result: true,
}

describe('ParseAnalysisList', () => {
  // The busy button is filled green (#3803), so a green spinner on it can't be seen.
  it('draws the busy spinner in the filled button’s own ink', () => {
    render(
      <ParseAnalysisList
        items={[request]}
        selectedId={null}
        onSelect={vi.fn()}
        onReparse={vi.fn()}
        reparsingIds={new Set(['req-1'])}
      />
    )

    const button = screen.getByTitle('Reparse this request')
    expect(button.className).toContain('text-primary-foreground')
    const spinner = button.querySelector('.animate-spin')
    expect(spinner).not.toBeNull()
    expect(spinner!.getAttribute('class')).not.toMatch(/\btext-/)
  })
})
