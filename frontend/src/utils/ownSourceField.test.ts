import { describe, expect, it } from 'vitest'
import { ownSourceField } from './ownSourceField'

const form = { source_field: 'bunk_request_form', source_fields: null }
const note = { source_field: 'bunking_notes', source_fields: null }
/** A note, after a merge gave it the form's source. */
const kept = {
  source_field: 'bunk_request_form',
  source_fields: ['bunking_notes', 'bunk_request_form'],
}

describe('ownSourceField', () => {
  it('is the one no merged-in request brought', () => {
    expect(ownSourceField(kept, [form], undefined)).toBe('bunking_notes')
  })

  it('believes the list over the link', () => {
    expect(ownSourceField(kept, [form], 'bunk_request_form')).toBe('bunking_notes')
  })

  it('is the link when the merged-in requests brought them all', () => {
    expect(ownSourceField(kept, [form, note], 'bunking_notes')).toBe('bunking_notes')
  })

  it('counts what was merged into a merged-in request before', () => {
    const formWithNote = { ...form, source_fields: ['bunk_request_form', 'internal_notes'] }
    const all = { ...kept, source_fields: ['bunking_notes', 'bunk_request_form', 'internal_notes'] }
    expect(ownSourceField(all, [formWithNote], undefined)).toBe('bunking_notes')
  })

  it('is the source it has when that is one of several no merged-in request brought', () => {
    // The form's request was deleted while merged in, and its source stayed. A split keeps counting it.
    const byHand = { source_field: 'manual', source_fields: null }
    const all = { ...kept, source_fields: ['bunking_notes', 'bunk_request_form', 'manual'] }
    expect(ownSourceField(all, [byHand], 'bunking_notes')).toBe('bunk_request_form')
  })

  it('is the source it has when nothing tells', () => {
    expect(ownSourceField(kept, [form, note], undefined)).toBe('bunk_request_form')
  })

  it('is the source it has when nothing was merged in', () => {
    expect(ownSourceField(form, [], undefined)).toBe('bunk_request_form')
  })
})
