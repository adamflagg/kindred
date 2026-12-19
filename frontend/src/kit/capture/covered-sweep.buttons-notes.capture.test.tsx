// Kit capture 12d2, commit A (notes): the button faces the subject-note editor and section draw with raw classes
// today, pinned on the UNMIGRATED code. Scope fixtures follow the components' own tests; fictional throughout.
import { render, screen } from '@testing-library/react'
import { describe, it } from 'vitest'

import type { EditorTarget } from '../../components/notes/subjectNotesContext'
import { SubjectNoteEditor } from '../../components/notes/SubjectNoteEditor'
import { SubjectNotesSection } from '../../components/notes/SubjectNotesSection'
import { useSubjectNoteEditor } from '../../components/notes/useSubjectNoteEditor'
import { HOUSEHOLD, NotesScopeFixture, noteRow, scopeValue } from '../../test/notesScope'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const target: EditorTarget = {
  subject: HOUSEHOLD,
  label: 'Johnson',
  surface: 'popover',
  anchorEl: null,
  scenarioId: 'scnA',
}

function Editor({ rows }: { rows: Array<ReturnType<typeof noteRow>> }) {
  const scope = scopeValue(rows, { scenarioName: 'Draft A', scenarioId: 'scnA' })
  return (
    <NotesScopeFixture value={scope}>
      <EditorBody scope={scope} />
    </NotesScopeFixture>
  )
}

function EditorBody({ scope }: { scope: ReturnType<typeof scopeValue> }) {
  const model = useSubjectNoteEditor(scope, target)
  return <SubjectNoteEditor model={model} framed />
}

function Section({ rows }: { rows: Array<ReturnType<typeof noteRow>> }) {
  return (
    <NotesScopeFixture value={scopeValue(rows, { scenarioId: 'scnA', scenarioName: 'Draft A' })}>
      <SubjectNotesSection subject={HOUSEHOLD} label="Johnson" look="family" />
    </NotesScopeFixture>
  )
}

describe('button faces, notes (12d2, unmigrated)', () => {
  it('subject-note-editor:106 renders as captured', () => {
    render(<Editor rows={[]} />)
    expectFixture(
      'button',
      'subject-note-editor-106',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Close note' }))
    )
  })

  it('subject-note-editor:136 renders as captured', () => {
    render(<Editor rows={[noteRow(HOUSEHOLD, 'Try Pine', 'scnA')]} />)
    expectFixture(
      'button',
      'subject-note-editor-136',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Move scenario note to CM' }))
    )
  })

  it('subject-note-editor:149 renders as captured', () => {
    render(<Editor rows={[]} />)
    expectFixture(
      'button',
      'subject-note-editor-149',
      normalisedOuterHtml(screen.getByRole('button', { name: '+ Note just for Draft A' }))
    )
  })

  it('subject-notes-section:177 renders as captured', () => {
    render(<Section rows={[noteRow(HOUSEHOLD, 'Try Pine', 'scnA')]} />)
    expectFixture(
      'button',
      'subject-notes-section-177',
      normalisedOuterHtml(screen.getByRole('button', { name: '+ Add note for all plans' }))
    )
  })

  it('subject-notes-section:188 renders as captured', () => {
    render(<Section rows={[noteRow(HOUSEHOLD, 'Standard')]} />)
    expectFixture(
      'button',
      'subject-notes-section-188',
      normalisedOuterHtml(screen.getByRole('button', { name: '+ Note just for Draft A' }))
    )
  })
})
