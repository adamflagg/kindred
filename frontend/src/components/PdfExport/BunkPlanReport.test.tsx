import { describe, it, expect } from 'vitest'
import { pdf } from '@react-pdf/renderer'
import type { DocumentProps } from '@react-pdf/renderer'
import { PDFParse } from 'pdf-parse'
import { BunkPlanReport } from './BunkPlanReport'
import type { ImpossibilityReport } from '../../services/solver'
import type { CabinRoster } from './cabinRosters'
import type { ReactElement } from 'react'

// Render through the SAME build the app ships. `vitest.config.ts` gives this
// file its own project with resolve.conditions: ['browser'], so @react-pdf
// resolves exactly as Vite bundles it. The node build's renderToBuffer() is
// not a code path any user exercises.
async function renderToBuffer(el: ReactElement<DocumentProps>): Promise<Buffer> {
  const blob = await pdf(el).toBlob()
  return Buffer.from(await blob.arrayBuffer())
}

function makeStats(overrides: Record<string, unknown> = {}) {
  return {
    total_campers: 50,
    assigned_campers: 48,
    unassigned_campers: 2,
    total_requests: 40,
    satisfied_requests: 34,
    request_satisfaction_rate: 0.85,
    bunks_at_capacity: 6,
    bunks_under_capacity: 2,
    bunks_over_capacity: 0,
    material_parent_requests: 30,
    satisfied_material_parent_requests: 26,
    material_parent_request_satisfaction_rate: 0.87,
    campers_with_unsatisfied_material_parent_requests: 4,
    unsatisfied_material_parent_persons: [
      { cm_id: 2001, name: 'Riley Sam' },
      { cm_id: 2002, name: 'Liam Garcia' },
    ],
    best_effort_parent_requests: 10,
    satisfied_best_effort_parent_requests: 8,
    best_effort_parent_request_satisfaction_rate: 0.8,
    field_stats: {
      bunk_with: { total: 20, satisfied: 18, satisfaction_rate: 0.9 },
      not_bunk_with: { total: 10, satisfied: 8, satisfaction_rate: 0.8 },
    },
    ...overrides,
  }
}

// @react-pdf/renderer renders section titles (textTransform:'uppercase', letterSpacing)
// with individual spaces between characters in the PDF content stream.
// Strip ALL whitespace and uppercase for reliable section-title matching.
function stripSpaces(text: string): string {
  return text.replace(/\s+/g, '').toUpperCase()
}

const KEEP_APART_LINE =
  'Some keep-apart requests need a look. They are left off this PDF: Check Bunking lists them.'

const NO_IMPOSSIBLE = {
  by_reason: {},
  total_impossible: 0,
  affected_campers: 0,
  flat: [],
  mp_campers_entirely_impossible: [],
}

async function pagesOf(el: ReactElement<DocumentProps>): Promise<string[]> {
  const parser = new PDFParse({ data: await renderToBuffer(el) })
  const { pages } = await parser.getText()
  await parser.destroy()
  return pages.map((p) => p.text)
}

describe('BunkPlanReport (PDF)', () => {
  it('emits a PDF buffer with key section titles in the text stream', async () => {
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Starter Camp 1"
        year={2026}
        plannerName="A. Flagg"
        statistics={makeStats({
          negative_request_violations_detail: [
            {
              requester_cm_id: '1003',
              target_cm_id: '1004',
              requester_name: 'Olivia Chen',
              target_name: 'Liam Garcia',
              bunk_cm_id: '5001',
              bunk_name: 'Cabin 3',
            },
          ],
          priority_unsuccessfuls: [
            {
              requester_cm_id: '1005',
              target_cm_id: '1006',
              requester_name: 'Tamsin Kobayashi',
              target_name: 'Mia Wilson',
              raw_text: 'Mia is our top priority',
            },
          ],
        })}
        impossibilityReport={{
          total_impossible: 3,
          affected_campers: 1,
          by_reason: {},
          flat: [],
          mp_campers_entirely_impossible: [
            {
              cm_id: 1001,
              name: 'Emma Johnson',
              gender: 'Girls',
              grade: 7,
              reason_codes: ['no_valid_bunk'],
              session_cm_id: 1000001,
            },
          ],
        }}
      />
    )
    // Use pdf-parse to extract text from all pages
    const parser = new PDFParse({ data: buf })
    const result = await parser.getText()
    await parser.destroy()

    // @react-pdf/renderer uppercases section titles and adds inter-char spaces
    // when textTransform:'uppercase' and letterSpacing are applied.
    // Strip ALL whitespace and uppercase for reliable section-title matching.
    const flat = stripSpaces(result.text)

    expect(flat).toMatch(/BUNKPLANREPORT/)
  }, 30000)

  describe('BunkPlanReport (PDF) — Cover/Summary page', () => {
    it('renders MSP-focused KPIs + coverage table + impossibility summary + placed by gender', async () => {
      const buf = await renderToBuffer(
        <BunkPlanReport
          sessionName="Session 3"
          year={2026}
          plannerName="Test Staff"
          statistics={makeStats({
            total_campers: 130,
            assigned_campers: 128,
            material_parent_requests: 48,
            satisfied_material_parent_requests: 42,
            material_parent_request_satisfaction_rate: 0.875,
            placed_by_area: {
              girls: { placed: 62, enrolled: 65 },
              boys: { placed: 57, enrolled: 58 },
              all_gender: { placed: 9, enrolled: 10 },
            },
          })}
          impossibilityReport={
            {
              by_reason: { grade_compatibility: [{}, {}, {}, {}, {}, {}, {}] },
              total_impossible: 7,
              affected_campers: 5,
              flat: [],
              mp_campers_entirely_impossible: [],
              // The seven `{}` placeholders only need to have a length here --
              // this assertion counts them, it does not read them.
            } as unknown as ImpossibilityReport
          }
        />
      )
      const parser = new PDFParse({ data: buf })
      const result = await parser.getText()
      await parser.destroy()
      const flat = stripSpaces(result.text)

      // KPI section title (might be "EXECUTIVE SUMMARY" or "EXECUTIVESUMMARY" depending on letter-spacing strip)
      expect(flat).toMatch(/EXECUTIVESUMMARY/)
      // KPI values
      expect(result.text).toMatch(/88\s*%|87\s*%/) // 0.875 → 88% rounded
      // Section heads (stripped of whitespace + uppercased)
      expect(flat).toMatch(/COVERAGE/i)
      expect(flat).toMatch(/PLACEDBYGENDER/)
      expect(flat).not.toMatch(/CAPACITYBYGENDER/)
      expect(flat).toMatch(/GENDERPLACEDENROLLEDGirls6265Boys5758All-gender910/i)
      expect(flat).toMatch(/IMPOSSIBLEBYREASON/)
      // Friendly reason label (NOT uppercased — appears as regular cell text)
      expect(result.text).toMatch(/Grades too far apart|grade_compatibility/i)
    }, 30000)
  })

  // The owner, Dec 27 (questions 264 and 274): no request counts, so there is no rate, and 0% would be false.
  // Requests that count while their campers have no cabin yet are in no total: that plan keeps its 0%.
  it.each([
    ['no_requests', 0, 0, '—', '0%'],
    ['none_count', 0, 0, '—', '0%'],
    ['scored', 0, 3, '—', '0%'],
    ['scored', 0, 0, '0%', 'SUMMARY—'],
    ['scored', 4, 3, '0%', 'SUMMARY—'],
  ])(
    'shows a plan that is %s, with %i family and %i staff requests to meet, as %s',
    async (score, of, staff, shown, not) => {
      const [cover = ''] = await pagesOf(
        <BunkPlanReport
          sessionName="Session 2"
          year={2026}
          plannerName="Staff Member"
          statistics={makeStats({
            request_score: score,
            total_requests: of + staff,
            staff_requests: staff,
            material_parent_requests: of,
            satisfied_material_parent_requests: 0,
            material_parent_request_satisfaction_rate: 0,
          })}
          impossibilityReport={NO_IMPOSSIBLE}
        />
      )
      const flat = stripSpaces(cover)
      expect(flat).toContain(`EXECUTIVESUMMARY${shown}`)
      expect(flat).toContain(`MPSATISFACTION0${of}${shown}`)
      expect(flat).not.toContain(not)
    },
    30000
  )

  it('handles empty action lists gracefully', async () => {
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Session 2"
        year={2026}
        plannerName="Staff Member"
        statistics={makeStats()}
        impossibilityReport={{
          total_impossible: 0,
          affected_campers: 0,
          by_reason: {},
          flat: [],
          mp_campers_entirely_impossible: [],
        }}
      />
    )
    expect(buf).toBeInstanceOf(Buffer)
    expect(buf.length).toBeGreaterThan(0)
  }, 30000)
})

describe('BunkPlanReport (PDF) — Bunks/Other page', () => {
  it('renders Bunks needing attention, Other issues, and families-to-contact for sacrificed MP', async () => {
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Session 3"
        year={2026}
        plannerName="Test Staff"
        statistics={makeStats({
          // Stream D Phase 3: unsatisfied_material_parent_detail entries now appear
          // in "Families to contact" (sacrificed_mp cohort) so staff can follow up.
          // unsatisfied_material_parent_persons (per-person view) does NOT drive any
          // PDF section — only the per-request detail list does.
          unsatisfied_material_parent_detail: [
            {
              requester_cm_id: '1',
              requester_name: 'Emma Johnson',
              request_type: 'bunk_with',
              target_cm_id: '2',
              target_name: 'Liam Garcia',
              requester_bunk_name: 'Pine 3',
              target_bunk_name: 'Oak 2',
            },
          ],
          unsatisfied_material_parent_persons: [{ cm_id: 2001, name: 'Riley Sam' }],
        })}
        impossibilityReport={{
          by_reason: {},
          total_impossible: 0,
          affected_campers: 0,
          flat: [],
          mp_campers_entirely_impossible: [],
        }}
        issues={[
          {
            type: 'capacity_violation',
            severity: 'error',
            message: 'Bunk Pine 3 is over capacity',
          },
          { type: 'unassigned_campers', severity: 'error', message: '2 unassigned' },
        ]}
      />
    )
    const parser = new PDFParse({ data: buf })
    const result = await parser.getText()
    await parser.destroy()
    const text = result.text
    const flat = stripSpaces(text)

    expect(flat).toMatch(/BUNKSNEEDINGATTENTION/)
    expect(text).toMatch(/Pine 3/)
    expect(flat).toMatch(/OTHERISSUES/)
    expect(text).toMatch(/unassigned/i)
    // sacrificed_mp entries now appear in "Families to contact" (Stream D Phase 3).
    expect(text).toMatch(/Emma Johnson/)
    // unsatisfied_material_parent_persons (per-person list) does NOT drive any PDF section.
    expect(text).not.toMatch(/Riley Sam/)
  }, 30000)
})

describe('BunkPlanReport (PDF) — impossibility detail', () => {
  it('prints an em dash for an item whose request_type is empty', async () => {
    // `ImpossibilityReportItem.request_type` is not nullable, so an absent
    // value arrives as '' rather than undefined and the old `?? '—'` could
    // never fire -- the Source cell rendered blank. Hardening, not a live
    // defect: no empty request_type exists in the prod snapshot. #2669.
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Session 3"
        year={2026}
        plannerName="Test Staff"
        statistics={makeStats()}
        impossibilityReport={{
          by_reason: {
            malformed: [
              {
                requester: { cm_id: 3001, name: 'Noah Bennett', grade: 8, gender: 'M' },
                requestee: { cm_id: 3002, name: 'Ava Sullivan', grade: 9, gender: 'F' },
                request_type: '',
                request_id: 'imp-1',
                reason_code: 'malformed',
                reason_message: 'request is missing a name',
                detail: {},
                bucket: null,
              },
            ],
          },
          total_impossible: 1,
          affected_campers: 1,
          flat: [],
          mp_campers_entirely_impossible: [],
        }}
        issues={[]}
      />
    )
    const parser = new PDFParse({ data: buf })
    const result = await parser.getText()
    await parser.destroy()
    // Adjacency, not mere presence: the report prints em dashes elsewhere, so
    // asserting /—/ alone passes even when the Source cell is blank. The row is
    // Requester | Target | Source, so the dash must follow the target's name.
    const flat = stripSpaces(result.text)
    // `camperCell` renders "Name (grade, gender)", so the Source cell is
    // whatever immediately follows the target's parenthesised detail.
    expect(flat).toMatch(/NOAHBENNETT\(8,M\)/)
    expect(flat).toMatch(/AVASULLIVAN\(9,F\)—/)
  }, 30000)
})

describe('BunkPlanReport (PDF) — Families to contact page', () => {
  // Owner, 2026-12-23: "do not put keep aparts on the pdf". The broken one (Riley Sam) used to print here.
  it('renders Families to contact in grade-first order, with the broken keep-apart left out and said so', async () => {
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Session 3"
        year={2026}
        plannerName="Test Staff"
        statistics={makeStats({
          negative_request_violations_detail: [
            {
              requester_cm_id: '1',
              target_cm_id: '2',
              requester_name: 'Riley Sam',
              target_name: 'Samuel Johnson',
              bunk_cm_id: '10',
              bunk_name: 'Pine 3',
              session_cm_id: '1000001',
              requester_grade: 6, // grade 6 — appears after grade 5
            },
          ],
          priority_unsuccessfuls: [
            {
              requester_cm_id: '3',
              target_cm_id: '4',
              requester_name: 'Tamsin Kobayashi',
              target_name: 'Mia Wilson',
              raw_text: 'top priority',
              session_cm_id: '1000001',
              requester_grade: 7, // grade 7 — appears last
            },
          ],
        })}
        impossibilityReport={{
          by_reason: {},
          total_impossible: 0,
          affected_campers: 0,
          flat: [],
          mp_campers_entirely_impossible: [
            {
              cm_id: 5,
              name: 'Emma Johnson',
              grade: 5,
              gender: 'F',
              reason_codes: ['grade_compatibility'],
              session_cm_id: 1000001,
            },
          ],
        }}
      />
    )
    const parser = new PDFParse({ data: buf })
    const result = await parser.getText()
    await parser.destroy()
    const text = result.text

    // Section title visible (uppercase form likely "FAMILIES TO CONTACT" with letter-spacing)
    expect(stripSpaces(text)).toMatch(/FAMILIESTOCONTACT/)
    expect(text).toMatch(/Emma Johnson/)
    expect(text).toMatch(/Tamsin Kobayashi/)
    // Grade-first order: Emma (5) < Tamsin (7)
    expect(text.indexOf('Emma Johnson')).toBeLessThan(text.indexOf('Tamsin Kobayashi'))
    expect(text).not.toMatch(/Riley Sam|Samuel Johnson/)
    expect(text).toContain(KEEP_APART_LINE)
  }, 30000)
})

describe('BunkPlanReport (PDF) — as the Check Bunking window says it', () => {
  const report = (statistics: Record<string, unknown>, more: { unread?: string[] } = {}) =>
    pagesOf(
      <BunkPlanReport
        sessionName="Session 3"
        year={2026}
        plannerName="Test Staff"
        statistics={makeStats(statistics)}
        impossibilityReport={NO_IMPOSSIBLE}
        {...more}
      />
    )

  it('counts a camper listed for two reasons as one family, and asks for one call', async () => {
    const emma = { requester_cm_id: '1', requester_name: 'Emma Johnson', requester_grade: 6 }
    const liam = { target_cm_id: '2', target_name: 'Liam Garcia' }
    const pages = await report({
      priority_unsuccessfuls: [{ ...emma, ...liam, raw_text: '', session_cm_id: '1000001' }],
      unsatisfied_material_parent_detail: [
        {
          ...emma,
          ...liam,
          request_type: 'bunk_with',
          requester_bunk_name: 'Pine 3',
          target_bunk_name: 'Oak 2',
        },
      ],
    })
    const page = pages.find((text) => stripSpaces(text).includes('FAMILIESTOCONTACT'))!
    expect(page.match(/Emma Johnson/g)).toHaveLength(2)
    expect(stripSpaces(page)).toContain('FAMILIESTOCONTACT(1)')
    expect(page).not.toMatch(/Each row needs/)
    expect(page.replace(/\s+/g, ' ')).toContain('Each family needs one follow-up call')
  }, 30000)

  it('prints on the first page what could not be read', async () => {
    const line = "Couldn't load last year's cabins, so nobody is checked for moving down."
    expect((await report({}, { unread: [line] }))[0]).toContain(line)
  }, 30000)
})

describe('BunkPlanReport (PDF) — Families to contact: sub-rows always visible', () => {
  it('renders all sub-rows beneath each camper without session-label prefixes', async () => {
    // Emma Johnson is enrolled in two sessions — should appear once with both
    // detail sub-rows always visible in the PDF. No S0001/S0003 session labels.
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Session 3"
        year={2026}
        plannerName="Test Staff"
        statistics={makeStats()}
        impossibilityReport={{
          total_impossible: 2,
          affected_campers: 1,
          by_reason: {},
          flat: [],
          mp_campers_entirely_impossible: [
            {
              cm_id: 1,
              name: 'Emma Johnson',
              grade: 4,
              gender: 'F',
              session_cm_id: 1000001,
              reason_codes: ['no_valid_bunk'],
            },
            {
              cm_id: 1,
              name: 'Emma Johnson',
              grade: 4,
              gender: 'F',
              session_cm_id: 1000003,
              reason_codes: ['no_valid_bunk'],
            },
          ],
        }}
      />
    )
    const parser = new PDFParse({ data: buf })
    const result = await parser.getText()
    await parser.destroy()
    const text = result.text

    // Camper name appears
    expect(text).toMatch(/Emma Johnson/)
    // Sub-rows contain "All requests impossible" detail for each session
    expect(text).toMatch(/All requests impossible/)
    // Session-label prefixes (S0001, S0003) should NOT appear
    expect(text).not.toMatch(/S0001/)
    expect(text).not.toMatch(/S0003/)
  }, 30000)
})

describe('BunkPlanReport (PDF) — Impossibility detail pages', () => {
  it('renders full impossibility detail grouped by reason with friendly labels', async () => {
    const items = [
      {
        request_id: 'r1',
        reason_code: 'grade_compatibility',
        reason_message: 'wide',
        request_type: 'bunk_with',
        requester: { cm_id: 1, name: 'Emma Johnson', grade: 5, gender: 'F' },
        requestee: { cm_id: 2, name: 'Liam Garcia', grade: 8, gender: 'M' },
        detail: {},
        bucket: null,
      },
      {
        request_id: 'r2',
        reason_code: 'grade_compatibility',
        reason_message: 'wide',
        request_type: 'bunk_with',
        requester: { cm_id: 3, name: 'Olivia Chen', grade: 4, gender: 'F' },
        requestee: { cm_id: 4, name: 'Riley Sam', grade: 9, gender: 'F' },
        detail: {},
        bucket: null,
      },
    ]
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Session 3"
        year={2026}
        plannerName="Test Staff"
        statistics={makeStats()}
        impossibilityReport={{
          by_reason: { grade_compatibility: items },
          total_impossible: 2,
          affected_campers: 4,
          flat: items,
          mp_campers_entirely_impossible: [],
        }}
      />
    )
    const parser = new PDFParse({ data: buf })
    const result = await parser.getText()
    await parser.destroy()
    const text = result.text
    const flat = stripSpaces(text)

    expect(flat).toMatch(/IMPOSSIBILITYDETAIL/)
    // Reason heading with count
    expect(text).toMatch(/Grades too far apart \(2\)/)
    // Each requester + requestee visible
    expect(text).toMatch(/Emma Johnson/)
    expect(text).toMatch(/Liam Garcia/)
    expect(text).toMatch(/Olivia Chen/)
    expect(text).toMatch(/Riley Sam/)
  }, 30000)
})

describe('BunkPlanReport (PDF) — off-roster requester (kindred#2689)', () => {
  it('renders "#<cm_id>" on the impossibility detail page, matching the families table', async () => {
    // impossibility.py emits requester={"cm_id": ...} when the requester person
    // is not in the solver's roster. This page carried a stale inline copy of
    // the requester type, so it rendered an em dash where the four standardized
    // sites render "#<cm_id>" -- and both appear in THIS SAME PDF. kindred#2692
    // scan, finding 4.
    const offRoster = {
      request_id: 'r_off',
      reason_code: 'malformed',
      reason_message: 'missing requestee_id',
      request_type: 'bunk_with',
      requester: { cm_id: 999 },
      requestee: null,
      detail: {},
      bucket: 'material_parent' as const,
    }
    const buf = await renderToBuffer(
      <BunkPlanReport
        sessionName="Session 4"
        year={2026}
        plannerName="Test Staff"
        statistics={makeStats()}
        impossibilityReport={{
          total_impossible: 1,
          affected_campers: 1,
          by_reason: { malformed: [offRoster] },
          flat: [offRoster],
          mp_campers_entirely_impossible: [],
        }}
      />
    )
    const result = await new PDFParse({ data: buf }).getText()
    // "#999" must appear TWICE: once in the families-to-contact table (page 3)
    // and once in the impossibility detail table (pages 4-N). Asserting mere
    // presence is a false green -- the families table alone satisfies it, which
    // is exactly how the two pages disagreed inside one document.
    const hits = (result.text.match(/#999/g) ?? []).length
    expect(hits).toBeGreaterThanOrEqual(2)
  }, 30000)
})

describe('BunkPlanReport (PDF) — keep-aparts stay off it (owner, 2026-12-23)', () => {
  const violated = {
    requester_cm_id: '1',
    target_cm_id: '2',
    requester_name: 'Alistair Bhatt',
    target_name: 'Quentin Wickersham',
    bunk_cm_id: '10',
    bunk_name: 'B-1',
    session_cm_id: '1000001',
    requester_grade: 5,
  }

  it('says so on the cover when keep-aparts were all there was to contact, so it never reads as all clear', async () => {
    const pages = await pagesOf(
      <BunkPlanReport
        sessionName="Session 2"
        year={2027}
        plannerName="Test Staff"
        statistics={makeStats({ negative_request_violations_detail: [violated] })}
        impossibilityReport={NO_IMPOSSIBLE}
      />
    )
    expect(pages).toHaveLength(1)
    expect(pages[0]).toContain(KEEP_APART_LINE)
    expect(pages[0]).not.toMatch(/Bhatt|Wickersham|violated/i)
  }, 30000)

  it('leaves an impossible keep-apart off the counts and the detail, and never says there are none', async () => {
    const impossible = {
      request_id: 'r1',
      reason_code: 'cross_session',
      reason_message: '',
      request_type: 'not_bunk_with',
      requester: { cm_id: 1, name: 'Camille Yilmaz', grade: 6, gender: 'F' },
      requestee: { cm_id: 2, name: 'Bronwyn Wojcik', grade: 7, gender: 'F' },
      detail: {},
      bucket: 'staff' as const,
    }
    const text = (
      await pagesOf(
        <BunkPlanReport
          sessionName="Session 2"
          year={2027}
          plannerName="Test Staff"
          statistics={makeStats()}
          impossibilityReport={{
            ...NO_IMPOSSIBLE,
            by_reason: { cross_session: [impossible] },
            flat: [impossible],
          }}
        />
      )
    ).join('\n')
    expect(text).not.toMatch(
      /Yilmaz|Wojcik|One is in all-gender|not_bunk_with|No impossible requests/
    )
    expect(text).toContain('None to print.')
    expect(text).toContain(KEEP_APART_LINE)
  }, 30000)

  it('says nothing about keep-aparts when there are none', async () => {
    const pages = await pagesOf(
      <BunkPlanReport
        sessionName="Session 2"
        year={2027}
        plannerName="Test Staff"
        statistics={makeStats()}
        impossibilityReport={NO_IMPOSSIBLE}
      />
    )
    expect(pages).toHaveLength(1)
    expect(pages[0]).toContain('No impossible requests.')
    expect(pages[0]).not.toMatch(/keep-apart/i)
  }, 30000)
})

describe('BunkPlanReport (PDF) — cabin rosters', () => {
  const roster = (name: string, over: Partial<CabinRoster> = {}): CabinRoster => ({
    name,
    summary: '2 of 12 beds · 5th grade · ages 10.02 to 10.07',
    campers: [
      {
        id: `${name}-1`,
        firstName: 'Pilar',
        lastName: 'Birdsong',
        grade: '5th',
        age: '10.07',
        requests: [
          { text: 'Lucinda Santangelo', result: 'Not met, in G-9', tone: 'unmet' },
          { text: 'Prefers older campers', result: 'Met', tone: 'uncounted' },
        ],
      },
      {
        id: `${name}-2`,
        firstName: 'Quiana',
        lastName: 'Voss',
        grade: '5th',
        age: '10.02',
        requests: [],
      },
    ],
    note: 'Keep-apart requests are left off this page.',
    ...over,
  })
  const report = (cabins: CabinRoster[]) => (
    <BunkPlanReport
      sessionName="Session 2"
      year={2027}
      plannerName="Test Staff"
      statistics={makeStats()}
      impossibilityReport={NO_IMPOSSIBLE}
      checkedAt="2027-05-18T16:05:00Z"
      rosters={{ plan: 'Plan A', asOf: 'May 18, 2:20 PM', cabins }}
    />
  )

  it('prints one cabin a page after the pages it had before', async () => {
    const pages = await pagesOf(report([roster('G-1'), roster('G-2')]))
    expect(pages).toHaveLength(3)
    expect(pages[0]).toContain('Bunk Plan Report')
    for (const [i, cabin] of ['G-1', 'G-2'].entries()) {
      const page = (pages[i + 1] ?? '').replace(/\s+/g, ' ')
      expect(page).toContain(cabin)
      expect(page).toContain('2 of 12 beds · 5th grade · ages 10.02 to 10.07')
      expect(page).toContain('Session 2 · 2027')
      expect(page).toContain('Plan A, as of May 18, 2:20 PM')
      expect(page).toMatch(
        /1 Pilar Birdsong 5th 10\.07 Lucinda Santangelo Not met, in G-9 Prefers older campers Met/
      )
      expect(page).toMatch(/2 Quiana Voss 5th 10\.02 None listed/)
      expect(page).toContain('Keep-apart requests are left off this page.')
      expect(page).toContain(`Page ${String(i + 2)} of 3 · Bunk Plan Report · Session 2 2027`)
    }
  }, 30000)

  // A full cabin of campers with this many requests each.
  const crowded = (requestsEach: number[]) =>
    roster('G-1', {
      campers: requestsEach.map((count, i) => ({
        id: String(i),
        firstName: 'Pilar',
        lastName: `Birdsong${String(i)}`,
        grade: '5th',
        age: '10.07',
        requests: Array.from({ length: count }, () => ({
          text: 'Lucinda Santangelo',
          result: "Can't be met: in another session",
          tone: 'uncounted' as const,
        })),
      })),
    })

  it('keeps a full cabin with many requests on one page', async () => {
    const pages = await pagesOf(report([crowded([5, 5, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5])]))
    expect(pages).toHaveLength(2)
    expect(pages[1]).toContain('Birdsong11')
    expect(pages[1]).toContain('Keep-apart requests are left off this page.')
  }, 30000)

  it('keeps a full cabin on one page when some names run to a second line', async () => {
    const cabin = crowded(Array.from({ length: 12 }, () => 3))
    for (const { requests } of cabin.campers) {
      if (requests[0]) requests[0].text = 'Bartholomew Featherstonehaugh-Wickersham'
    }
    const pages = await pagesOf(report([cabin]))
    expect(pages).toHaveLength(2)
    expect(pages[1]).toContain('Keep-apart requests are left off this page.')
  }, 30000)

  it('prints No birthdate whole in the narrow Age column', async () => {
    const cabin = roster('G-1')
    if (cabin.campers[1]) cabin.campers[1].age = 'No birthdate'
    const pages = await pagesOf(report([cabin]))
    expect((pages[1] ?? '').replace(/\s+/g, ' ')).toContain('No birthdate')
  }, 30000)

  it('keeps a crowded cabin on one page when some campers have no birthdate', async () => {
    const cabin = crowded([0, 0, 0, 0, 0, 0, 7, 7, 7, 7, 7, 7])
    for (const c of cabin.campers.slice(0, 6)) c.age = 'No birthdate'
    const pages = await pagesOf(report([cabin]))
    expect(pages).toHaveLength(2)
    expect(pages[1]).toContain('Keep-apart requests are left off this page.')
  }, 30000)

  it('repeats the cabin name when even that cannot fit', async () => {
    const pages = await pagesOf(report([crowded(Array.from({ length: 13 }, () => 8))]))
    expect(pages.length).toBeGreaterThan(2)
    for (const page of pages.slice(1)) expect(page).toMatch(/G-1\b[\s\S]*Camper/)
    expect(pages.join()).toContain('Birdsong12')
  }, 30000)

  // The rosters are read when the PDF is made and the rest when Check Bunking ran, which can be hours earlier in the
  // separate window. Both times print, so two pages that disagree explain themselves.
  it('says on the cover when Check Bunking ran', async () => {
    const pages = await pagesOf(report([]))
    expect((pages[0] ?? '').replace(/\s+/g, ' ')).toContain(
      'by Test Staff · Check Bunking ran May 18, 9:05 AM'
    )
  }, 30000)
})
