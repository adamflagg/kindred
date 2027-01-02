import { describe, it, expect } from 'vitest'
import {
  hasReviewableDiagnostics,
  nameBrokenKeepAparts,
  nameCampersInCabins,
  resolveYields,
} from './solverDiagnostics'
import type { ParentNbwYieldRaw, SolverDiagnostics } from '../services/solver'

describe('SessionView diagnostics helpers (#1638)', () => {
  it('resolveYields maps cm_ids to names, falling back to the id', () => {
    const nameById = new Map<number, string>([
      [1000001, 'Emma Johnson'],
      [1000002, 'Liam Garcia'],
    ])
    const raw: ParentNbwYieldRaw[] = [
      {
        nbw_request_id: 'n1',
        subject_cm: 1000001,
        target_cm: 1000002,
        protected_parent_request_id: 'p1',
        protected_camper_cm: 1000002,
      },
      {
        nbw_request_id: 'n2',
        subject_cm: 1000001,
        target_cm: 999999,
        protected_parent_request_id: 'p2',
        protected_camper_cm: 999999,
      },
    ]
    expect(resolveYields(raw, nameById)).toEqual([
      {
        subjectName: 'Emma Johnson',
        targetName: 'Liam Garcia',
        protectedCamperName: 'Liam Garcia',
      },
      { subjectName: 'Emma Johnson', targetName: '999999', protectedCamperName: '999999' },
    ])
  })

  it('hasReviewableDiagnostics is true when any field has content', () => {
    const empty: SolverDiagnostics = {
      infeasibilityCause: null,
      localization: null,
      impossibilityReport: null,
    }
    expect(hasReviewableDiagnostics(undefined)).toBe(false)
    expect(hasReviewableDiagnostics(empty)).toBe(false)
    expect(hasReviewableDiagnostics({ ...empty, infeasibilityCause: 'x' })).toBe(true)
  })
})

describe('naming what a run set aside', () => {
  const CAMPERS = [
    { person_cm_id: 1, first_name: 'Pilar', last_name: 'Birdsong' },
    { person_cm_id: 2, first_name: 'Odette', last_name: 'Fairweather' },
    { person_cm_id: 3, first_name: 'Tariq', last_name: 'Castellanos' },
    { person_cm_id: 4, first_name: 'Bruno', last_name: 'Rook' },
  ]

  it('names each pair, in cabin order, and who a keep-apart gave way for', () => {
    const raw = [
      { subject_cm: 1, target_cm: 2, bunk_name: 'G-10', protected_camper_cm: null },
      { subject_cm: 3, target_cm: 4, bunk_name: 'G-2', protected_camper_cm: 4 },
    ]
    expect(nameBrokenKeepAparts(raw, CAMPERS)).toEqual([
      { names: ['Tariq Castellanos', 'Bruno Rook'], cabin: 'G-2', gaveWayFor: 'Bruno' },
      { names: ['Pilar Birdsong', 'Odette Fairweather'], cabin: 'G-10' },
    ])
  })

  it('says when a family asked for it, not staff', () => {
    const pair = { subject_cm: 1, target_cm: 5, bunk_name: 'G-2', protected_camper_cm: null }
    const named = nameBrokenKeepAparts([{ ...pair, asked_by_family: true }, pair], CAMPERS)
    expect(named.map((p) => p.askedByFamily)).toEqual([true, undefined])
  })

  it('gives the full name of who it gave way for when both have the same first name', () => {
    const raw = [{ subject_cm: 1, target_cm: 5, bunk_name: 'G-2', protected_camper_cm: 5 }]
    const board = [...CAMPERS, { person_cm_id: 5, first_name: 'Pilar', last_name: 'Rook' }]
    expect(nameBrokenKeepAparts(raw, board)).toEqual([
      { names: ['Pilar Birdsong', 'Pilar Rook'], cabin: 'G-2', gaveWayFor: 'Pilar Rook' },
    ])
  })

  it('gives the last name of who it gave way for when no first name is on file', () => {
    const raw = [{ subject_cm: 1, target_cm: 6, bunk_name: 'G-2', protected_camper_cm: 6 }]
    const board = [...CAMPERS, { person_cm_id: 6, first_name: '', last_name: 'Rook' }]
    expect(nameBrokenKeepAparts(raw, board)).toEqual([
      { names: ['Pilar Birdsong', 'Rook'], cabin: 'G-2', gaveWayFor: 'Rook' },
    ])
  })

  it('names each camper in cabin order, then by name', () => {
    const raw = [
      { person_cm: 1, bunk_name: 'G-10' },
      { person_cm: 3, bunk_name: 'G-2' },
      { person_cm: 4, bunk_name: 'G-2' },
    ]
    expect(nameCampersInCabins(raw, CAMPERS)).toEqual([
      { name: 'Bruno Rook', cabin: 'G-2' },
      { name: 'Tariq Castellanos', cabin: 'G-2' },
      { name: 'Pilar Birdsong', cabin: 'G-10' },
    ])
  })

  it('shows the number of a camper the board has not loaded', () => {
    expect(nameCampersInCabins([{ person_cm: 99, bunk_name: 'G-2' }], CAMPERS)).toEqual([
      { name: 'Camper 99', cabin: 'G-2' },
    ])
  })

  it('is empty when the run did not report any', () => {
    expect(nameBrokenKeepAparts(undefined, CAMPERS)).toEqual([])
    expect(nameCampersInCabins(undefined, CAMPERS)).toEqual([])
  })
})
