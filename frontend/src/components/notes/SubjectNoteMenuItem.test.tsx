import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { menuItemClass } from '../../kit/menuStyles'
import { NotesScopeFixture, PERSON, noteRow, scopeValue } from '../../test/notesScope'
import { SubjectNoteMenuItem } from './SubjectNoteMenuItem'
import source from './SubjectNoteMenuItem.tsx?raw'
import { subjectKey } from './subjectNoteModel'

describe('SubjectNoteMenuItem', () => {
  it('says "Add note…" with no note and "Edit note…" with one', () => {
    const { rerender } = render(
      <NotesScopeFixture value={scopeValue()}>
        <SubjectNoteMenuItem subject={PERSON} label="Emma Johnson" />
      </NotesScopeFixture>
    )
    expect(screen.getByRole('button', { name: 'Add note…' })).toBeInTheDocument()
    rerender(
      <NotesScopeFixture value={scopeValue([noteRow(PERSON, 'Lower bunk please.')])}>
        <SubjectNoteMenuItem subject={PERSON} label="Emma Johnson" />
      </NotesScopeFixture>
    )
    expect(screen.getByRole('button', { name: 'Edit note…' })).toBeInTheDocument()
  })

  it('closes the menu and opens the popover on the card’s own corner', () => {
    const value = scopeValue()
    const corner = document.createElement('span')
    corner.setAttribute('data-note-corner-for', subjectKey(PERSON))
    document.body.appendChild(corner)
    const closeAll = vi.fn()
    window.addEventListener('closeAllContextMenus', closeAll)
    try {
      render(
        <NotesScopeFixture value={value}>
          <SubjectNoteMenuItem subject={PERSON} label="Emma Johnson" />
        </NotesScopeFixture>
      )
      fireEvent.click(screen.getByRole('button', { name: 'Add note…' }))
      expect(closeAll).toHaveBeenCalled()
      expect(value.openEditor).toHaveBeenCalledWith({
        subject: PERSON,
        label: 'Emma Johnson',
        surface: 'popover',
        anchorEl: corner,
      })
    } finally {
      window.removeEventListener('closeAllContextMenus', closeAll)
      corner.remove()
    }
  })

  it('renders nothing without bunking.manage', () => {
    const { container } = render(
      <NotesScopeFixture value={null}>
        <SubjectNoteMenuItem subject={PERSON} label="Emma Johnson" />
      </NotesScopeFixture>
    )
    expect(container).toBeEmptyDOMElement()
  })

  it("draws the camper card's context-menu row from the kit, with today's class string", () => {
    render(
      <NotesScopeFixture value={scopeValue()}>
        <SubjectNoteMenuItem subject={PERSON} label="Emma Johnson" />
      </NotesScopeFixture>
    )
    // Render-identical capture (R4 identifier swap): the kit row equals the literal this file held.
    expect(screen.getByRole('button', { name: 'Add note…' }).className).toBe(
      'hover:bg-muted/50 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors'
    )
    // Bound to the kit, so a C2 edit to the context row moves this row with its siblings.
    expect(source).toContain("menuItemClass('context')")
    expect(menuItemClass('context')).toBe(
      screen.getByRole('button', { name: 'Add note…' }).className
    )
  })
})
