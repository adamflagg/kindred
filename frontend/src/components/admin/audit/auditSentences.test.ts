/**
 * Every type and action the audit log writes has a sentence (spec §7), and the
 * Before/After cells read the changed fields. Fictional people only.
 *
 * Controller ruling (2026-09-26): `user_roles` grants/removals/updates are
 * type `access`, not `roles` — `roles` is reserved for role *definitions*
 * (the `roles` collection). The role-assignment cases below sit under Access.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { AuditEntry } from '../../../types/auditLog'
import { RETIRED_JOB_NAMES, SYNC_PHASES, SYNC_TYPES } from '../syncTypes'
import {
  TYPE_LABEL,
  describeEntry,
  fieldChanges,
  formatValue,
  sentenceText,
  whenLabel,
  whenTitle,
  type SentencePart,
} from './auditSentences'

function entry(overrides: Partial<AuditEntry>): AuditEntry {
  return {
    id: 'r000000000000001',
    created: '2026-09-25T16:20:07Z',
    type: 'settings',
    action: 'update',
    actor_kind: 'user',
    actor_email: 'alex.rivera@example.com',
    actor_name: 'Alex Rivera',
    fields: [],
    ...overrides,
  }
}

/** A sentence as plain text, with parts marked: *strong*, [chip], `mono`. */
function said(e: AuditEntry): string {
  return describeEntry(e)
    .map((p: SentencePart) =>
      p.kind === 'strong'
        ? `*${p.text}*`
        : p.kind === 'chip'
          ? `[${p.text}]`
          : p.kind === 'mono'
            ? `\`${p.text}\``
            : p.text
    )
    .join('')
}

type Side = Record<string, unknown>

/** A session's fee save as the server logs it: a blank fee is null. */
function feeSave(before: Side, after: Side, target = 'Session 2'): AuditEntry {
  return entry({
    action: 'session_fee',
    collection: 'camp_sessions',
    record_id: 'sessiontwo00001',
    target_label: target,
    fields: Object.keys(after),
    before,
    after,
    detail: { year: 2027 },
  })
}

function deadlineSave(before: string | null, after: string | null): AuditEntry {
  return entry({
    action: 'aid_deadline',
    collection: 'config',
    record_id: 'cfgdeadline0001',
    target_label: 'registration.2027.aid_application_deadline',
    fields: ['value'],
    before: { value: before },
    after: { value: after },
    detail: { year: 2027 },
  })
}

const rates = (standard: number | null, infant: number | null): Side => ({
  family_rate_infant: infant,
  family_rate_standard: standard,
})

/** An undone choice about a name as pocketbase/geonames logs it. */
function geoUndo(kind: string, category: string, extra: Side = {}): AuditEntry {
  const before = { becomes: 'Oakwood Day School', ...extra }
  return entry({
    action: 'geo_undo',
    collection: 'geo_overrides',
    record_id: 'geooverride0001',
    target_label: 'Oakwood Academy',
    fields: Object.keys(before),
    before,
    after: Object.fromEntries(Object.keys(before).map((key) => [key, null])),
    detail: { kind, category, year: 2026 },
  })
}

describe('an undone name on Geo Data', () => {
  it.each([
    [
      'merge',
      'school',
      'undid the school merge of *Oakwood Academy* into *Oakwood Day School* (2026)',
    ],
    [
      'mapping',
      'city',
      'undid the city mapping of *Oakwood Academy* to *Oakwood Day School* (2026)',
    ],
    [
      'rename',
      'congregation',
      'undid the congregation rename of *Oakwood Academy* to *Oakwood Day School* (2026)',
    ],
  ])('says which %s and what it had become', (kind, category, sentence) => {
    expect(said(geoUndo(kind, category))).toBe(sentence)
  })

  it('shows all the row held, now gone', () => {
    expect(fieldChanges(geoUndo('rename', 'school', { city: 'Riverbank', lat: 37.5 }))).toEqual([
      { field: 'becomes', before: 'Oakwood Day School', after: null },
      { field: 'city', before: 'Riverbank', after: null },
      { field: 'lat', before: '37.5', after: null },
    ])
  })

  it('an approval kept its name, so there is no value to show', () => {
    const undone = geoUndo('approval', 'school', { becomes: 'Oakwood Academy', city: 'Riverbank' })
    expect(fieldChanges(undone)).toEqual([{ field: 'city', before: 'Riverbank', after: null }])
  })
})

describe('describeEntry', () => {
  it.each<[string, AuditEntry, string]>([
    [
      'a fee changed',
      feeSave({ price: 3000 }, { price: 3200 }),
      "changed *Session 2*'s fee from $3,000 to $3,200 (2027)",
    ],
    [
      'an old fee with cents',
      feeSave({ price: 900.5 }, { price: 901 }),
      "changed *Session 2*'s fee from $900.50 to $901 (2027)",
    ],
    [
      'a first fee',
      feeSave({ price: null }, { price: 2800 }),
      "set *Session 2*'s fee to $2,800 (2027)",
    ],
    [
      'a fee cleared',
      feeSave({ price: 3000 }, { price: null }),
      "cleared *Session 2*'s fee, which was $3,000 (2027)",
    ],
    [
      'both Family Camp fees changed',
      feeSave(rates(500, 100), rates(550, 120), 'Family Camp 1'),
      "changed *Family Camp 1*'s fee from $500 to $550 and infant fee from $100 to $120 (2027)",
    ],
    [
      'only the infant fee changed',
      feeSave({ family_rate_infant: 100 }, { family_rate_infant: 120 }, 'Family Camp 1'),
      "changed *Family Camp 1*'s infant fee from $100 to $120 (2027)",
    ],
    [
      'first Family Camp fees',
      feeSave(rates(null, null), rates(500, 100), 'Family Camp 1'),
      "set *Family Camp 1*'s fee to $500 and infant fee to $100 (2027)",
    ],
    [
      'both Family Camp fees cleared',
      feeSave(rates(500, 100), rates(null, null), 'Family Camp 1'),
      "cleared *Family Camp 1*'s fee, which was $500, and infant fee, which was $100 (2027)",
    ],
    [
      'the deadline moved',
      deadlineSave('2027-03-01', '2027-03-15'),
      'moved the *2027* aid deadline from Mar 1 to Mar 15',
    ],
    [
      'a deadline outside its season names the year',
      deadlineSave('2026-12-15', '2027-01-05'),
      'moved the *2027* aid deadline from Dec 15, 2026 to Jan 5',
    ],
    ['a first deadline', deadlineSave(null, '2027-03-01'), 'set the *2027* aid deadline to Mar 1'],
    [
      'the deadline cleared',
      deadlineSave('2027-03-01', null),
      'cleared the *2027* aid deadline, which was Mar 1',
    ],
  ])('%s', (_name, saved, want) => {
    expect(said(saved)).toBe(want)
  })

  it.each<[string, Partial<AuditEntry>, string]>([
    // Access
    [
      'first sign-in',
      { type: 'access', action: 'create', collection: 'users', detail: { via: 'first_sign_in' } },
      'account created at first sign-in',
    ],
    [
      'account created by a superuser',
      { type: 'access', action: 'create', collection: 'users', target_label: 'Sam Patel' },
      'created the account *Sam Patel*',
    ],
    [
      'admin granted by a superuser',
      {
        type: 'access',
        action: 'update',
        collection: 'users',
        target_label: 'Sam Patel',
        after: { is_admin: true },
      },
      'made *Sam Patel* an admin',
    ],
    [
      'admin removed by a superuser',
      {
        type: 'access',
        action: 'update',
        collection: 'users',
        target_label: 'Sam Patel',
        after: { is_admin: false },
      },
      'removed admin access from *Sam Patel*',
    ],
    [
      'account edited',
      {
        type: 'access',
        action: 'update',
        collection: 'users',
        target_label: 'Sam Patel',
        after: { name: 'Sam P.' },
      },
      'edited the account *Sam Patel*',
    ],
    [
      'account removed',
      { type: 'access', action: 'delete', collection: 'users', target_label: 'Riley Sam' },
      'removed user *Riley Sam*',
    ],
    [
      'superuser added',
      {
        type: 'access',
        action: 'create',
        collection: '_superusers',
        target_label: 'second.admin@example.com',
      },
      'added the superuser *second.admin@example.com*',
    ],
    [
      'superuser removed',
      {
        type: 'access',
        action: 'delete',
        collection: '_superusers',
        target_label: 'second.admin@example.com',
      },
      'removed the superuser *second.admin@example.com*',
    ],
    [
      'group grant',
      { type: 'access', action: 'admin_granted', actor_kind: 'system' },
      'became an admin through the Pocket ID admin group',
    ],
    [
      'group removal',
      { type: 'access', action: 'admin_removed', actor_kind: 'system' },
      'lost admin through the Pocket ID admin group',
    ],
    [
      'role given',
      {
        type: 'access',
        action: 'create',
        collection: 'user_roles',
        target_label: 'Sam Patel',
        detail: { role: 'Registrar' },
      },
      'gave *Sam Patel* a role',
    ],
    [
      'role taken',
      {
        type: 'access',
        action: 'delete',
        collection: 'user_roles',
        target_label: 'Taylor Brooks',
        detail: { role: 'Finance' },
      },
      'removed a role from *Taylor Brooks*',
    ],
    [
      'role changed',
      {
        type: 'access',
        action: 'update',
        collection: 'user_roles',
        target_label: 'Sam Patel',
      },
      'changed a role of *Sam Patel*',
    ],
    // Roles (role DEFINITIONS only — see controller ruling above)
    [
      'role created',
      { type: 'roles', action: 'create', collection: 'roles', target_label: 'Development' },
      'created the [Development] role',
    ],
    [
      'role edited',
      { type: 'roles', action: 'update', collection: 'roles', target_label: 'Finance' },
      'edited the [Finance] role',
    ],
    [
      'role deleted',
      { type: 'roles', action: 'delete', collection: 'roles', target_label: 'Finance' },
      'deleted the [Finance] role',
    ],
    // Permission description overrides share the Roles type but are not roles
    [
      'a description reworded (create)',
      {
        type: 'roles',
        action: 'create',
        collection: 'permission_descriptions',
        target_label: 'financial_aid.view',
      },
      'reworded the description of [financial_aid.view]',
    ],
    [
      'a description reworded (update)',
      {
        type: 'roles',
        action: 'update',
        collection: 'permission_descriptions',
        target_label: 'financial_aid.view',
      },
      'reworded the description of [financial_aid.view]',
    ],
    [
      'a description reset',
      {
        type: 'roles',
        action: 'delete',
        collection: 'permission_descriptions',
        target_label: 'financial_aid.view',
      },
      'reset the description of [financial_aid.view]',
    ],
    [
      'a permission renamed, by the names it had and got',
      {
        type: 'roles',
        action: 'create',
        collection: 'permission_descriptions',
        target_label: 'financial_aid.view',
        detail: { called: 'Family detail', name: 'renamed', renamed_to: 'Aid details' },
      },
      'renamed [Family detail] to [Aid details]',
    ],
    // View as
    [
      'a whole preview',
      {
        type: 'view_as',
        action: 'view_as_start',
        detail: { persona: 'Registrar' },
        ended: '2026-09-25T16:34:07Z',
      },
      'previewed as [Registrar] for 14 min',
    ],
    [
      'a short preview',
      {
        type: 'view_as',
        action: 'view_as_start',
        detail: { persona: 'Finance' },
        ended: '2026-09-25T16:20:30Z',
      },
      'previewed as [Finance] for under a minute',
    ],
    // Settings
    [
      'config edited',
      {
        type: 'settings',
        action: 'update',
        collection: 'config',
        target_label: 'registration.summer_open',
      },
      'changed the setting `registration.summer_open`',
    ],
    [
      'config added',
      {
        type: 'settings',
        action: 'create',
        collection: 'config',
        target_label: 'solver.max_cabin_size',
      },
      'added the setting `solver.max_cabin_size`',
    ],
    [
      'unit edited',
      { type: 'settings', action: 'update', collection: 'lodging_units', target_label: 'Cabin 14' },
      'edited lodging unit *Cabin 14*',
    ],
    [
      'area added',
      {
        type: 'settings',
        action: 'create',
        collection: 'lodging_areas',
        target_label: 'North Meadow',
      },
      'added lodging area *North Meadow*',
    ],
    [
      'alias removed',
      {
        type: 'settings',
        action: 'delete',
        collection: 'lodging_unit_aliases',
        target_label: 'C14',
      },
      'removed cabin alias *C14*',
    ],
    [
      'import issue',
      {
        type: 'settings',
        action: 'update',
        collection: 'lodging_ingest_issues',
        target_label: 'Cabn 14',
      },
      'edited import issue *Cabn 14*',
    ],
    [
      'weekend status',
      {
        type: 'settings',
        action: 'update',
        collection: 'lodging_session_status',
        target_label: 'Spring Weekend',
      },
      'set the weekend status of *Spring Weekend*',
    ],
    [
      'full sync',
      {
        type: 'settings',
        action: 'sync_run',
        detail: { route: 'run', service: 'all', year: 2026, include_custom_values: true },
      },
      'ran a full sync for *2026* (with custom values)',
    ],
    [
      'one service',
      {
        type: 'settings',
        action: 'sync_run',
        detail: { route: 'run', service: 'bunk_assignments', year: 2026 },
      },
      'ran the *Assignments* sync for *2026*',
    ],
    [
      'a phase',
      {
        type: 'settings',
        action: 'sync_run',
        detail: { route: 'run-phase', phase: 'source', year: 2026 },
      },
      'ran the *CampMinder* phase for *2026*',
    ],
    [
      'an individual job',
      { type: 'settings', action: 'sync_run', detail: { route: 'custom-values', dry_run: true } },
      'ran the *custom values* sync (dry run)',
    ],
    ...(
      [
        ['link', 'linked *Session B (2027)*'],
        ['unlink', 'unlinked *Session B (2027)*'],
        ['new', 'marked *Session B (2027)* as new'],
        ['undo_new', 'took the “new” mark off *Session B (2027)*'],
        ['keep', 'kept the link of *Session B (2027)*'],
        ['mark_placeholder', 'marked *Session B (2027)* as a placeholder'],
        ['mark_duplicate', 'marked *Session B (2027)* as a duplicate'],
        ['clear_marker', 'cleared the marker on *Session B (2027)*'],
        ['set_season', 'changed the season *Session B (2027)* counts toward'],
        ['something later', 'changed the session link of *Session B (2027)*'],
      ] as const
    ).flatMap(([edit, want]): Array<[string, Partial<AuditEntry>, string]> => {
      const of = (undo: boolean): Partial<AuditEntry> => ({
        type: 'settings',
        action: 'session_lineage',
        target_label: 'Session B (2027)',
        detail: { edit, undo, subject: { year: 2027, cm_id: 9100002 } },
      })
      return [
        [`session link: ${edit}`, of(false), want],
        [`session link: ${edit}, undone`, of(true), `undid the change that ${want}`],
      ]
    }),
    [
      'a session link whose session is gone',
      {
        type: 'settings',
        action: 'session_lineage',
        detail: { edit: 'link', undo: false, subject: { year: 2027, cm_id: 9100002 } },
      },
      'linked *session 9100002 (2027)*',
    ],
    [
      'roll-forward',
      {
        type: 'settings',
        action: 'roll_forward',
        detail: { from_year: 2026, to_year: 2027, units_created: 42 },
      },
      'rolled the lodging registry forward from *2026* to *2027* (42 units)',
    ],
    // PB Admin
    [
      'record edited',
      {
        type: 'pb_admin',
        action: 'update',
        collection: 'config',
        target_label: 'solver.max_cabin_size',
      },
      'edited *config* · `solver.max_cabin_size`',
    ],
    [
      'record deleted, no label',
      {
        type: 'pb_admin',
        action: 'delete',
        collection: 'bunk_requests',
        record_id: 'p0q9w8e7r6t5y4u',
      },
      'deleted *bunk_requests* · `p0q9w8e7r6t5y4u`',
    ],
    [
      'collection created',
      {
        type: 'pb_admin',
        action: 'schema_change',
        collection: 'probe',
        detail: { operation: 'create' },
      },
      'created the collection *probe*',
    ],
    [
      'collection changed',
      {
        type: 'pb_admin',
        action: 'schema_change',
        collection: 'lodging_units',
        detail: { operation: 'update' },
      },
      'changed the schema of *lodging_units*',
    ],
    [
      'collection deleted',
      {
        type: 'pb_admin',
        action: 'schema_change',
        collection: 'probe',
        detail: { operation: 'delete' },
      },
      'deleted the collection *probe*',
    ],
    [
      'import',
      {
        type: 'pb_admin',
        action: 'schema_change',
        detail: { operation: 'import', collections: ['a', 'b'] },
      },
      'imported collections (2)',
    ],
    [
      'settings',
      { type: 'pb_admin', action: 'settings_change' },
      'changed the PocketBase settings',
    ],
    [
      'impersonation',
      { type: 'pb_admin', action: 'impersonate', collection: 'users', target_label: 'Sam Patel' },
      'impersonated *Sam Patel*',
    ],
    // Sign-ins
    [
      'Pocket ID',
      { type: 'sign_in', action: 'sign_in', detail: { method: 'oauth2', collection: 'users' } },
      'signed in',
    ],
    [
      'PocketBase admin',
      {
        type: 'sign_in',
        action: 'sign_in',
        detail: { method: 'password', collection: '_superusers' },
      },
      'signed in to PocketBase admin',
    ],
  ])('%s', (_name, overrides, want) => {
    expect(said(entry(overrides))).toBe(want)
  })

  it('an open preview says when it started and that no end was recorded', () => {
    const got = said(
      entry({
        type: 'view_as',
        action: 'view_as_start',
        detail: { persona: 'Registrar' },
        ended: null,
      })
    )
    expect(got).toMatch(/^previewed as \[Registrar\], from \d{1,2}:\d\d [AP]M \(no end recorded\)$/)
  })
})

describe('a permission’s own name and words in Before and After', () => {
  const row = (over: Partial<AuditEntry>) =>
    fieldChanges(entry({ type: 'roles', collection: 'permission_descriptions', ...over }))

  it('leads with what the admin wrote, and leaves out a part blank on both sides', () => {
    expect(
      row({
        action: 'delete',
        fields: ['base_description', 'base_name', 'codename', 'description', 'name'],
        before: {
          base_description: '',
          base_name: 'Family detail',
          codename: 'financial_aid.view',
          description: '',
          name: 'Aid details',
        },
      })
    ).toEqual([
      { field: 'name', before: 'Aid details', after: null },
      { field: 'default name', before: 'Family detail', after: null },
      { field: 'codename', before: 'financial_aid.view', after: null },
    ])
  })
})

// The server's search looks for these same sentences (api/services/admin_audit_log_words.py).
describe('the lines the search is held to', () => {
  interface Line {
    name: string
    row: Partial<Omit<AuditEntry, 'fields'>> & { fields?: string }
    session_name?: string
    called?: string
    ended?: string
    sentence: string
  }
  const shared = JSON.parse(
    readFileSync(resolve(__dirname, '../../../../../tests/fixtures/audit_log_lines.json'), 'utf-8')
  ) as {
    type_labels: Record<string, string>
    sync_names: Record<string, string>
    sync_phases: Record<string, string>
    field_words: Record<string, string>
    lodging_field_words: Record<string, string>
    base: Partial<AuditEntry>
    lines: Line[]
  }

  it.each(shared.lines.map((line) => [line.name, line] as const))('%s', (_name, line) => {
    const { fields, ...row } = line.row
    const named = line.session_name ? { target_label: `${line.session_name} (2027)` } : {}
    const shown = entry({
      ...shared.base,
      ...row,
      ...named,
      ...(line.called ? { detail: { ...row.detail, called: line.called } } : {}),
      fields: fields?.split(' ') ?? [],
      ended: line.ended ?? null,
    })
    expect(sentenceText(describeEntry(shown))).toBe(line.sentence)
  })

  it('the type labels', () => {
    expect(TYPE_LABEL).toEqual(shared.type_labels)
  })

  it('the sync cards’ names', () => {
    const names = (list: ReadonlyArray<{ id: string; name: string }>) =>
      Object.fromEntries(list.map(({ id, name }) => [id, name]))
    expect({ ...names(SYNC_TYPES), ...RETIRED_JOB_NAMES }).toEqual(shared.sync_names)
    expect(names(SYNC_PHASES)).toEqual(shared.sync_phases)
  })

  it.each(Object.entries(shared.field_words))('the field %s reads "%s"', (field, words) => {
    const line = entry({
      type: 'roles',
      collection: 'permission_descriptions',
      fields: [field],
      before: { [field]: 'Family detail' },
      after: {},
    })
    expect(fieldChanges(line).map((change) => change.field)).toEqual([words])
  })

  it.each(Object.entries(shared.lodging_field_words))(
    'the lodging field %s reads "%s", in the sentence and beside the values',
    (field, words) => {
      const line = entry({
        collection: 'lodging_units',
        target_label: 'Ridge A',
        fields: [field],
        before: { [field]: 'one' },
        after: { [field]: 'two' },
      })
      expect(sentenceText(describeEntry(line))).toBe(`edited lodging unit Ridge A: ${words}`)
      expect(fieldChanges(line).map((change) => change.field)).toEqual([words])
      // Behind the app it keeps the table's own name.
      const behind = { ...line, type: 'pb_admin' as const }
      expect(fieldChanges(behind).map((change) => change.field)).toEqual([field])
    }
  )
})

describe('fieldChanges', () => {
  it('shows fees as money, under the names Manage > Registration gives them', () => {
    expect(fieldChanges(feeSave(rates(500, null), rates(550, 1120), 'Family Camp 1'))).toEqual([
      { field: 'fee', before: '$500', after: '$550' },
      { field: 'infant fee', before: null, after: '$1,120' },
    ])
  })

  it("leaves the cells of a cancelled mark empty: its date is the line's own, and the sentence says the rest", () => {
    expect(
      fieldChanges(
        entry({
          action: 'update',
          collection: 'camp_sessions',
          target_label: 'Family Camp 3',
          fields: ['cancelled_at'],
          before: { cancelled_at: null },
          after: { cancelled_at: '2027-03-05 18:30:00.000Z' },
          detail: { year: 2027 },
        })
      )
    ).toEqual([])
  })

  it('shows the names given to a session, and the CampMinder name they were kept for', () => {
    const save = (before: Side, after: Side) =>
      entry({
        action: 'session_names',
        collection: 'camp_sessions',
        target_label: 'Session 2',
        fields: Object.keys(after),
        before,
        after,
        detail: { year: 2028 },
      })
    expect(
      fieldChanges(
        save({ tiny_name: null, short_name: 'Two' }, { tiny_name: 'S2', short_name: 'Second' })
      )
    ).toEqual([
      { field: 'short name', before: 'Two', after: 'Second' },
      { field: 'tiny name', before: null, after: 'S2' },
    ])
    expect(
      fieldChanges(save({ names_given_for: 'Session 2a' }, { names_given_for: 'Session 2' }))
    ).toEqual([{ field: 'CampMinder’s name', before: 'Session 2a', after: 'Session 2' }])
  })

  it('shows the aid deadline as a date', () => {
    expect(fieldChanges(deadlineSave('2027-03-01', null))).toEqual([
      { field: 'aid deadline', before: 'Mar 1, 2027', after: null },
    ])
  })

  /** A row of Manage > Registration's own table, as PocketBase's hooks log it. */
  const configSave = (code: string, before: unknown, after: unknown, called?: string) =>
    entry({
      collection: 'config',
      target_label: code,
      fields: ['value'],
      before: { value: before },
      after: { value: after },
      ...(called ? { detail: { called } } : {}),
    })

  it('shows a goal, grades, a Max and “Limited at” under their own words, and only what changed', () => {
    const goal = 'budget.2027.session_9100011'
    expect(
      fieldChanges(configSave(goal, { participant_goal: 12 }, { participant_goal: 11 }))
    ).toEqual([{ field: 'goal', before: '12', after: '11' }])
    const grades = configSave(
      'session_availability.2027.9100011',
      { min_grade: 3, max_grade: 0, capacity_override: null },
      { min_grade: 3, max_grade: 5, capacity_override: 0 },
      'Session 2'
    )
    expect(fieldChanges(grades)).toEqual([
      { field: 'highest grade', before: null, after: '5th' },
      { field: 'Max', before: null, after: '0' },
    ])
    expect(said(grades)).toBe("set *Session 2*'s highest grade to 5th and Max to 0 (2027)")
    expect(fieldChanges(configSave('session_availability.2027.limited_threshold', 80, 85))).toEqual(
      [{ field: '“Limited at”', before: '80%', after: '85%' }]
    )
    expect(
      fieldChanges(configSave('registration.2027.early_reg_date', '2027-03-01', '2027-03-15'))
    ).toEqual([{ field: 'early registration date', before: 'Mar 1, 2027', after: 'Mar 15, 2027' }])
  })

  it('a season value set for the first time shows that value, not the columns of its row', () => {
    const first = entry({
      action: 'create',
      collection: 'config',
      target_label: 'budget.2027.session_9100011',
      fields: ['category', 'config_key', 'subcategory', 'value'],
      after: {
        category: 'budget',
        config_key: 'session_9100011',
        subcategory: '2027',
        value: { participant_goal: 12 },
      },
    })
    expect(fieldChanges(first)).toEqual([{ field: 'goal', before: null, after: '12' }])
  })

  it('a setting shows its value only, and its name when the server found one', () => {
    const code = 'objective.source_multipliers.bunking_notes'
    const removed = entry({
      action: 'delete',
      collection: 'config',
      target_label: code,
      fields: ['category', 'config_key', 'description', 'metadata', 'subcategory', 'value'],
      before: { category: 'objective', config_key: 'bunking_notes', value: 5 },
    })
    expect(fieldChanges(removed)).toEqual([{ field: 'value', before: '5', after: null }])
    expect(said(removed)).toBe(`removed the setting \`${code}\``)
    expect(said(configSave(code, 5, 6, 'Bunking Notes Importance'))).toBe(
      'changed the setting *Bunking Notes Importance*'
    )
  })

  it('keeps a season row it can’t read as it was logged', () => {
    const row = configSave('budget.2027.session_9100011', { later: 1 }, { later: 2 }, 'Session 2')
    expect(fieldChanges(row)).toEqual([
      { field: 'value', before: '{"later":1}', after: '{"later":2}' },
    ])
  })

  it('writes a field’s name in words, except behind the app, where it is the table’s own', () => {
    const over = { fields: ['max_occupancy'], before: { max_occupancy: 4 }, after: {} }
    const moved = { before: '4', after: null }
    expect(fieldChanges(entry({ collection: 'lodging_units', ...over }))).toEqual([
      { field: 'max occupancy', ...moved },
    ])
    expect(fieldChanges(entry({ type: 'pb_admin', collection: 'lodging_units', ...over }))).toEqual(
      [{ field: 'max_occupancy', ...moved }]
    )
  })

  it('names a role’s permissions, and keeps the code of one it has no name for', () => {
    const role = entry({
      type: 'roles',
      collection: 'roles',
      fields: ['permissions'],
      before: { permissions: ['sheets.export'] },
      after: { permissions: ['sheets.export', 'later.permission'] },
      detail: { permission_names: { 'sheets.export': 'Google Sheets exports' } },
    })
    expect(fieldChanges(role)).toEqual([
      {
        field: 'permissions',
        before: 'Google Sheets exports',
        after: 'Google Sheets exports, later.permission',
      },
    ])
  })

  it('shows a record by its name where the log holds its id', () => {
    const detail = {
      record_names: { unit0000000000a: 'Ridge A', unit0000000000b: 'a removed unit' },
    }
    const alias = entry({
      collection: 'lodging_unit_aliases',
      fields: ['member_units'],
      before: { member_units: ['unit0000000000a', 'unit0000000000b'] },
      after: { member_units: ['unit0000000000a'] },
      detail,
    })
    expect(fieldChanges(alias)).toEqual([
      { field: 'units', before: 'Ridge A, a removed unit', after: 'Ridge A' },
    ])
    const moved = entry({
      collection: 'lodging_units',
      fields: ['parent_unit'],
      before: { parent_unit: '' },
      after: { parent_unit: 'unit0000000000a' },
      detail,
    })
    expect(fieldChanges(moved)).toEqual([{ field: 'parent unit', before: null, after: 'Ridge A' }])
  })

  it('shows a word that every object has a property of', () => {
    const note = entry({
      collection: 'lodging_units',
      fields: ['notes'],
      before: { notes: 'constructor' },
      after: { notes: 'toString' },
    })
    expect(fieldChanges(note)).toEqual([
      { field: 'note', before: 'constructor', after: 'toString' },
    ])
  })

  it.each([
    [1, 0, 'on', 'off'],
    ['0', '1', 'off', 'on'],
    [true, false, 'on', 'off'],
    [null, 1, null, 'on'],
    // Not a switch's value, so neither side is worded as one.
    [1, 5, '1', '5'],
  ])('a setting that is a switch reads on and off: %s to %s', (from, to, before, after) => {
    const flip = entry({
      collection: 'config',
      target_label: 'solver.auto_apply_enabled',
      fields: ['value'],
      before: { value: from },
      after: { value: to },
      detail: { on_off: true },
    })
    expect(fieldChanges(flip)).toEqual([{ field: 'value', before, after }])
  })

  it('a setting that is a number keeps its 1 and 0', () => {
    const count = entry({
      collection: 'config',
      target_label: 'solver.spare_beds',
      fields: ['value'],
      before: { value: 1 },
      after: { value: 0 },
    })
    expect(fieldChanges(count)).toEqual([{ field: 'value', before: '1', after: '0' }])
  })

  it('reads the changed fields in the server order', () => {
    const got = fieldChanges(
      entry({
        fields: ['beds', 'notes'],
        before: { beds: 8, notes: '' },
        after: { beds: 10, notes: 'Two cabins added' },
      })
    )
    expect(got).toEqual([
      { field: 'beds', before: '8', after: '10' },
      { field: 'notes', before: null, after: 'Two cabins added' },
    ])
  })

  it('shows a role assignment as the role name', () => {
    expect(
      fieldChanges(
        entry({
          type: 'access',
          collection: 'user_roles',
          action: 'create',
          detail: { role: 'Registrar' },
        })
      )
    ).toEqual([{ field: 'role', before: null, after: 'Registrar' }])
    expect(
      fieldChanges(
        entry({
          type: 'access',
          collection: 'user_roles',
          action: 'delete',
          detail: { role: 'Finance' },
        })
      )
    ).toEqual([{ field: 'role', before: 'Finance', after: null }])
  })

  it('a role update reads the generic before/after path, not the role-assignment shape', () => {
    expect(
      fieldChanges(
        entry({
          type: 'access',
          collection: 'user_roles',
          action: 'update',
          fields: ['role'],
          before: { role: 'Registrar' },
          after: { role: 'Finance' },
        })
      )
    ).toEqual([{ field: 'role', before: 'Registrar', after: 'Finance' }])
  })

  // kindred#2880 follow-up: a role UPDATE's raw before/after are PocketBase
  // relation ids (record ids, not names). The Go writer resolves names into
  // detail.role / detail.role_before (and .user / .user_before when the user
  // relation itself changed); the frontend must read THOSE, not the raw ids.
  it('a role update with resolved names in detail shows role names, not raw ids', () => {
    expect(
      fieldChanges(
        entry({
          type: 'access',
          collection: 'user_roles',
          action: 'update',
          fields: ['role'],
          before: { role: 'roleregistrar01' },
          after: { role: 'rolefinance0001' },
          detail: { role: 'Finance', role_before: 'Registrar' },
        })
      )
    ).toEqual([{ field: 'role', before: 'Registrar', after: 'Finance' }])
  })

  it('a role update that also reassigns the user shows both names, not raw ids', () => {
    expect(
      fieldChanges(
        entry({
          type: 'access',
          collection: 'user_roles',
          action: 'update',
          fields: ['role', 'user'],
          before: { role: 'roleregistrar01', user: 'sampatel0000001' },
          after: { role: 'rolefinance0001', user: 'usertaylor00001' },
          detail: {
            role: 'Finance',
            role_before: 'Registrar',
            user: 'Taylor Kim',
            user_before: 'Sam Patel',
          },
        })
      )
    ).toEqual([
      { field: 'role', before: 'Registrar', after: 'Finance' },
      { field: 'user', before: 'Sam Patel', after: 'Taylor Kim' },
    ])
  })

  it('falls back to the raw id only when a name is missing (an old row with no role_before)', () => {
    expect(
      fieldChanges(
        entry({
          type: 'access',
          collection: 'user_roles',
          action: 'update',
          fields: ['role'],
          before: { role: 'roleregistrar01' },
          after: { role: 'rolefinance0001' },
          detail: { role: 'Finance' },
        })
      )
    ).toEqual([{ field: 'role', before: 'roleregistrar01', after: 'Finance' }])
  })

  it('formats lists, booleans and redactions', () => {
    expect(formatValue(['financial_aid.view', 'financial_aid.casework'])).toBe(
      'financial_aid.view, financial_aid.casework'
    )
    expect(formatValue(false)).toBe('false')
    expect(formatValue('[redacted]')).toBe('[redacted]')
    expect(formatValue([])).toBeNull()
  })
})

describe('whenTitle', () => {
  it('carries the seconds and the IP', () => {
    const at = entry({ created: '2026-09-25T23:20:07Z', ip: '10.0.20.5' })
    expect(whenTitle(at)).toBe('Fri, Sep 25, 2026, 4:20:07 PM · IP 10.0.20.5')
  })
})

describe('whenLabel', () => {
  it('is the West Coast day and 12-hour clock', () => {
    expect(whenLabel('2026-09-25T23:20:07Z')).toBe('Fri, Sep 25, 4:20 PM')
  })
})
