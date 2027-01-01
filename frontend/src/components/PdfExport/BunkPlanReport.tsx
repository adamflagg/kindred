import { formatDateLook } from '../../kit/dateFormats'
import { Document, Page, Text, View, StyleSheet, Image } from '@react-pdf/renderer'
import type {
  ImpossibilityReport,
  ImpossibilityReportItem,
  ValidationStatistics,
} from '../../services/solver'
import { friendlyReasonLabel } from '../impossibility/reasonHints'
import { CabinRosterPages } from './CabinRosterPages'
import type { CabinRosters } from './cabinRosters'
import { buildFamilyRows, cohortLabel, countFamilies } from './familyRows'
import { leaveOutKeepAparts } from './keepAparts'
import { nothingToScore } from '../../utils/nothingToScore'
import { placedByAreaRows } from '../../utils/placedByArea'
import {
  BUNK_LEVEL_ISSUE_TYPES,
  SUPPRESSED_ISSUE_TYPES,
  extractBunkName,
  type PostCheckIssue,
} from '../issueClassifier'

interface Props {
  sessionName: string
  year: number
  plannerName: string
  statistics: ValidationStatistics
  impossibilityReport: ImpossibilityReport
  /** Optional branded logo — pass /local/assets/camp-logo.png from caller */
  logoUrl?: string
  issues?: PostCheckIssue[]
  /** When Check Bunking ran: the pages before the rosters are its findings. */
  checkedAt?: string
  /** A line for each thing that check could not read (checkUnreadLines). */
  unread?: string[]
  rosters?: CabinRosters
}

// Theme: forest green, amber, cream (generic mountain-camp palette)
const GREEN = '#0f5132' // hsl(160 100% 21%) approx
const AMBER = '#f5a623' // hsl(42 92% 62%) approx
const CREAM = '#f5f2e8' // hsl(42 35% 97%) approx
const STONE_600 = '#78716c'
const STONE_300 = '#d6d3d1'
const STONE_200 = '#e7e5e4'
const STONE_100 = '#f5f5f4'
const STONE_950 = '#1c1917'

const styles = StyleSheet.create({
  page: { padding: 36, fontSize: 10, fontFamily: 'Helvetica', backgroundColor: '#ffffff' },
  brandHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 2,
    borderBottomColor: STONE_950,
    paddingBottom: 10,
    marginBottom: 4,
  },
  brandTitle: { fontSize: 16, fontWeight: 'bold', color: GREEN },
  brandSubtitle: { fontSize: 9, color: STONE_600, marginTop: 2 },
  sessionBlock: { alignItems: 'flex-end' },
  sessionName: { fontSize: 11, fontWeight: 'bold' },
  sessionYear: { fontSize: 9, color: STONE_600 },
  sectionTitle: {
    fontSize: 9,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    letterSpacing: 1,
    borderBottomWidth: 1,
    borderBottomColor: STONE_200,
    paddingBottom: 2,
    marginTop: 14,
    marginBottom: 6,
    color: STONE_950,
  },
  kpiRow: { flexDirection: 'row', gap: 6 },
  kpi: {
    flex: 1,
    borderWidth: 1,
    borderColor: STONE_300,
    borderRadius: 3,
    padding: 6,
    alignItems: 'center',
    backgroundColor: CREAM,
  },
  kpiValue: { fontSize: 16, fontWeight: 'bold', color: GREEN },
  kpiLabel: { fontSize: 6, color: STONE_600, marginTop: 2, textAlign: 'center' },
  tableHead: {
    flexDirection: 'row',
    color: STONE_600,
    fontSize: 7,
    textTransform: 'uppercase',
    borderBottomWidth: 1,
    borderBottomColor: STONE_200,
    paddingBottom: 2,
    marginBottom: 2,
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: STONE_100,
  },
  tableRowAlt: {
    flexDirection: 'row',
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: STONE_100,
    backgroundColor: CREAM,
  },
  cell: { flex: 1, fontSize: 8 },
  cellWide: { flex: 2, fontSize: 8 },
  subtitle: { fontSize: 8, color: STONE_600, marginBottom: 6 },
  emptyNote: { fontSize: 8, color: STONE_600, fontStyle: 'italic', marginTop: 4 },
  noteLine: { fontSize: 8, color: STONE_600, marginTop: 6, marginBottom: 6 },
  metaLine: { fontSize: 8, color: STONE_600, marginTop: 6 },
  footer: {
    position: 'absolute',
    bottom: 20,
    left: 36,
    right: 36,
    textAlign: 'center',
    fontSize: 7,
    color: STONE_600,
  },
  logo: { width: 40, height: 40, objectFit: 'contain' },
  coverageRow: {
    flexDirection: 'row',
    paddingVertical: 4,
    borderBottomWidth: 0.5,
    borderBottomColor: STONE_200,
    alignItems: 'center',
  },
  coveragePct: { width: 50, textAlign: 'right', fontSize: 9, fontWeight: 'bold' },
  barContainer: {
    flex: 1,
    marginLeft: 8,
    marginRight: 8,
    height: 6,
    backgroundColor: STONE_100,
    borderRadius: 2,
  },
  barFill: { height: 6, backgroundColor: GREEN, borderRadius: 2 },
  amberFill: { height: 6, backgroundColor: AMBER, borderRadius: 2 },
  reasonGroup: { marginBottom: 10 },
  reasonHead: { fontSize: 11, fontWeight: 700, color: STONE_950, marginBottom: 4 },
  // Families-to-contact: grouped rows (one group per camper/cohort)
  familyRowGroup: {
    borderBottomWidth: 0.5,
    borderBottomColor: STONE_200,
    paddingVertical: 3,
  },
  familyRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  familyName: { fontSize: 8, fontWeight: 'bold', flex: 2 },
  familyCohort: { fontSize: 8, color: STONE_600, flex: 2 },
  familySessionTags: { fontSize: 7, color: STONE_600, flex: 1, textAlign: 'right' },
  familySubRow: {
    flexDirection: 'row',
    paddingTop: 2,
    paddingLeft: 12,
  },
  familySubSession: { fontSize: 7, fontWeight: 'bold', color: STONE_950, width: 36 },
  familySubDetail: { fontSize: 7, color: STONE_950, flex: 1 },
})

function pct(rate: number | undefined): string {
  if (rate === undefined || rate === null) return '—'
  return `${Math.round(rate * 100)}%`
}

function coverageColor(rate: number): string {
  if (rate >= 0.85) return GREEN
  if (rate >= 0.7) return AMBER
  return '#dc2626' // red
}

/**
 * One impossibility-table cell for a requester or requestee.
 *
 * Takes the parameter as explicitly optional because the payload is not always
 * the type says it is: an off-roster requester arrives as a one-key
 * `{ cm_id }` (kindred#2689), a requestee is legitimately `null`, and the
 * defensive-tolerance fixtures feed `{}` for a legacy payload. Narrowing here,
 * once, keeps every one of those out of the JSX -- and keeps the reader from
 * meeting three different fallbacks in three nested ternaries.
 *
 * A missing name falls back to "#<cm_id>", the same identifier the
 * families-to-contact table renders on page 3 of THIS document; an em dash
 * here made one PDF disagree with itself about one camper. Only a row with no
 * id at all gets the dash. kindred#2692 scan.
 */
function camperCell(
  person: Partial<ImpossibilityReportItem['requester']> | null | undefined
): string {
  if (!person?.cm_id) return '—'
  if (person.name === undefined || person.name === '') return `#${person.cm_id}`
  return `${person.name} (${person.grade}${person.gender ? `, ${person.gender}` : ''})`
}

/** Printed wherever leaving the keep-aparts out would otherwise read as "nothing here". */
function KeepApartLine() {
  return (
    <Text style={styles.noteLine}>
      Some keep-apart requests need a look. They are left off this PDF: Check Bunking lists them.
    </Text>
  )
}

export function BunkPlanReport({
  sessionName,
  year,
  plannerName,
  logoUrl,
  issues,
  unread = [],
  checkedAt,
  rosters,
  ...checked
}: Props) {
  const { statistics, impossibilityReport, leftOut } = leaveOutKeepAparts(
    checked.statistics,
    checked.impossibilityReport
  )
  const placedRows = placedByAreaRows(statistics)
  const mpTotal = statistics.material_parent_requests ?? 0
  // When staff's count is 0 too, the campers who asked have no cabin yet, and that 0% is real.
  const onlyStaffAsked = mpTotal === 0 && (statistics.staff_requests ?? 0) > 0
  const mpRate =
    nothingToScore(statistics) || onlyStaffAsked
      ? undefined
      : statistics.material_parent_request_satisfaction_rate
  const mpRateColor = mpRate === undefined ? STONE_600 : coverageColor(mpRate)
  const mpSatisfied = statistics.satisfied_material_parent_requests ?? 0

  const generatedAt = formatDateLook(new Date(), 'usLongMonthDayYear')

  return (
    <Document>
      {/* ── Page 1 — Cover / Executive Summary (MSP-focused) ── */}
      <Page size="LETTER" style={styles.page}>
        {/* Brand header */}
        <View style={styles.brandHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {logoUrl && <Image src={logoUrl} style={styles.logo} />}
            <View>
              <Text style={styles.brandTitle}>
                Bunk Plan Report — {sessionName} · {year}
              </Text>
              <Text style={styles.brandSubtitle}>
                Generated {generatedAt} by {plannerName}
                {checkedAt &&
                  ` · Check Bunking ran ${formatDateLook(new Date(checkedAt), 'usMonthDayTime')}`}
              </Text>
            </View>
          </View>
        </View>

        {/* KPI tiles — MSP-focused */}
        <Text style={styles.sectionTitle}>Executive Summary</Text>
        <View style={styles.kpiRow}>
          <View style={styles.kpi}>
            <Text style={[styles.kpiValue, { color: mpRateColor }]}>{pct(mpRate)}</Text>
            <Text style={styles.kpiLabel}>MSP{'\n'}satisfaction</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiValue}>
              {statistics.assigned_campers}/{statistics.total_campers}
            </Text>
            <Text style={styles.kpiLabel}>Campers{'\n'}assigned</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiValue}>
              {mpSatisfied}/{mpTotal || '—'}
            </Text>
            <Text style={styles.kpiLabel}>MSP reqs{'\n'}met</Text>
          </View>
        </View>

        {unread.map((line) => (
          <Text key={line} style={styles.noteLine}>
            {line}
          </Text>
        ))}
        {leftOut && <KeepApartLine />}

        {/* Coverage — MSP only */}
        <Text style={styles.sectionTitle}>Coverage (MSP)</Text>
        <View style={styles.tableHead}>
          <Text style={{ flex: 2 }}>Category</Text>
          <Text style={{ width: 50, textAlign: 'right' }}>Satisfied</Text>
          <Text style={{ width: 40, textAlign: 'right' }}>Total</Text>
          <Text style={{ width: 50, textAlign: 'right' }}>Rate</Text>
        </View>
        <View style={styles.coverageRow}>
          <Text style={{ flex: 2, fontSize: 8 }}>MP satisfaction</Text>
          <Text style={{ width: 50, textAlign: 'right', fontSize: 8 }}>{mpSatisfied}</Text>
          <Text style={{ width: 40, textAlign: 'right', fontSize: 8 }}>{mpTotal}</Text>
          <Text
            style={{
              width: 50,
              textAlign: 'right',
              fontSize: 8,
              color: mpRateColor,
              fontWeight: 'bold',
            }}
          >
            {pct(mpRate)}
          </Text>
        </View>

        {/* Impossible by reason */}
        <Text style={styles.sectionTitle}>Impossible by Reason</Text>
        {Object.keys(impossibilityReport.by_reason ?? {}).length === 0 ? (
          <Text style={styles.emptyNote}>
            {leftOut ? 'None to print.' : 'No impossible requests.'}
          </Text>
        ) : (
          <>
            <View style={styles.tableHead}>
              <Text style={{ flex: 2 }}>Reason</Text>
              <Text style={{ width: 50, textAlign: 'right' }}>Count</Text>
            </View>
            {Object.entries(impossibilityReport.by_reason ?? {}).map(([code, items], i) => (
              <View
                key={`reason-${code}`}
                style={i % 2 === 0 ? styles.tableRow : styles.tableRowAlt}
              >
                <Text style={{ flex: 2, fontSize: 8 }}>{friendlyReasonLabel(code)}</Text>
                <Text style={{ width: 50, textAlign: 'right', fontSize: 8 }}>
                  {(items as unknown[]).length}
                </Text>
              </View>
            ))}
          </>
        )}

        {/* Placed by gender */}
        {placedRows.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>Placed by Gender</Text>
            <View style={styles.tableHead}>
              <Text style={{ flex: 2 }}>Gender</Text>
              <Text style={{ width: 60, textAlign: 'right' }}>Placed</Text>
              <Text style={{ width: 60, textAlign: 'right' }}>Enrolled</Text>
            </View>
            {placedRows.map(({ label, placed, enrolled }, i) => (
              <View
                key={`placed-${label}`}
                style={i % 2 === 0 ? styles.tableRow : styles.tableRowAlt}
              >
                <Text style={{ flex: 2, fontSize: 8 }}>{label}</Text>
                <Text style={{ width: 60, textAlign: 'right', fontSize: 8 }}>{placed}</Text>
                <Text style={{ width: 60, textAlign: 'right', fontSize: 8 }}>{enrolled}</Text>
              </View>
            ))}
          </>
        )}

        <Text style={styles.metaLine}>
          Bunks: {statistics.bunks_at_capacity} at capacity · {statistics.bunks_under_capacity}{' '}
          under · {statistics.bunks_over_capacity} over
        </Text>

        <Text
          style={styles.footer}
          render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
            `Page ${pageNumber} of ${totalPages} · Bunk Plan Report · ${sessionName} ${year}`
          }
          fixed
        />
      </Page>

      {/* ── Page 2 — Families to contact (consolidated) ── */}
      {(() => {
        const familyRows = buildFamilyRows(statistics, impossibilityReport)
        if (familyRows.length === 0) return null
        return (
          <Page size="LETTER" style={styles.page}>
            <Text style={styles.sectionTitle}>
              Families to contact ({countFamilies(familyRows)})
            </Text>
            <Text style={styles.subtitle}>
              Sorted by grade then name. Each family needs one follow-up call, also when it is
              listed twice. Sub-rows show per-session detail.
            </Text>
            {leftOut && <KeepApartLine />}
            {familyRows.map((row) => (
              <View key={row.key} style={styles.familyRowGroup} wrap={false}>
                <View style={styles.familyRowHeader}>
                  <Text style={styles.familyName}>{row.name}</Text>
                  <Text style={styles.familyCohort}>{cohortLabel(row.cohort)}</Text>
                </View>
                {row.subRows.map((sub, i) => (
                  <View key={`${row.key}-${i}`} style={styles.familySubRow}>
                    <Text style={styles.familySubDetail}>{sub.detail}</Text>
                  </View>
                ))}
              </View>
            ))}
            <Text
              style={styles.footer}
              render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
                `Page ${pageNumber} of ${totalPages}`
              }
              fixed
            />
          </Page>
        )
      })()}

      {/* ── Page 3 — Bunks needing attention / Other issues ── */}
      {(() => {
        const issuesList = issues ?? []
        const bunkLevelIssues = issuesList.filter((i) => BUNK_LEVEL_ISSUE_TYPES.has(i.type))
        const otherIssues = issuesList.filter(
          (i) => !BUNK_LEVEL_ISSUE_TYPES.has(i.type) && !SUPPRESSED_ISSUE_TYPES.has(i.type)
        )

        if (bunkLevelIssues.length === 0 && otherIssues.length === 0) {
          return null
        }

        // Group bunk-level issues by extracted bunk name
        const bunkMap = new Map<string, typeof bunkLevelIssues>()
        for (const issue of bunkLevelIssues) {
          const bunk = extractBunkName(issue)
          const arr = bunkMap.get(bunk) ?? []
          arr.push(issue)
          bunkMap.set(bunk, arr)
        }
        const issuesByBunk = [...bunkMap.entries()].sort(([a], [b]) => a.localeCompare(b))

        // Group other issues by type
        const otherMap = new Map<string, typeof otherIssues>()
        for (const issue of otherIssues) {
          const arr = otherMap.get(issue.type) ?? []
          arr.push(issue)
          otherMap.set(issue.type, arr)
        }
        const groupedOther = [...otherMap.entries()]

        return (
          <Page size="LETTER" style={styles.page} wrap>
            {issuesByBunk.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>
                  Bunks needing attention ({issuesByBunk.length})
                </Text>
                {issuesByBunk.map(([bunkName, items]) => (
                  <View key={bunkName} style={styles.tableRow} wrap={false}>
                    <Text style={[styles.cell, { fontWeight: 700 }]}>{bunkName}</Text>
                    <Text style={[styles.cell, { flex: 3 }]}>
                      {items.map((it) => it.type.replace(/_/g, ' ')).join(', ')}
                    </Text>
                  </View>
                ))}
              </>
            )}

            {groupedOther.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>Other issues</Text>
                {groupedOther.map(([type, items]) => (
                  <View key={type} style={styles.tableRow} wrap={false}>
                    <Text style={styles.cell}>{type.replace(/_/g, ' ')}</Text>
                    <Text style={styles.cell}>{items.length}</Text>
                  </View>
                ))}
              </>
            )}

            <Text
              style={styles.footer}
              render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
                `Page ${pageNumber} of ${totalPages}`
              }
              fixed
            />
          </Page>
        )
      })()}

      {/* ── Pages 4–N — Full impossibility detail (one page, wraps) ── */}
      {Object.keys(impossibilityReport.by_reason).length > 0 && (
        <Page size="LETTER" style={styles.page} wrap>
          <Text style={styles.sectionTitle}>Impossibility detail</Text>
          {Object.entries(impossibilityReport.by_reason).map(([code, items]) => {
            // `by_reason` is already Record<string, ImpossibilityReportItem[]>.
            // This used to re-declare that shape inline via `as Array<{...}>`,
            // which SHADOWED the real type -- so widening `requester` in
            // services/solver.ts for kindred#2689 left this page untouched and
            // tsc silent. Use the shared type. kindred#2692 scan, finding 4.
            const list = items
            return (
              <View key={code} style={styles.reasonGroup} wrap>
                <Text style={styles.reasonHead}>
                  {friendlyReasonLabel(code)} ({list.length})
                </Text>
                <View style={styles.tableHead}>
                  <Text style={styles.cell}>Requester</Text>
                  <Text style={styles.cell}>Target</Text>
                  <Text style={styles.cell}>Source</Text>
                </View>
                {list.map((it, idx) => (
                  <View key={`${code}-${idx}`} style={styles.tableRow} wrap={false}>
                    <Text style={styles.cell}>{camperCell(it.requester)}</Text>
                    <Text style={styles.cell}>{camperCell(it.requestee)}</Text>
                    {/* `||` not `??`: request_type is not nullable, so an
                        absent value arrives as '' and `??` never reached the
                        dash -- the Source cell rendered blank. #2669. */}
                    <Text style={styles.cell}>{it.request_type || '—'}</Text>
                  </View>
                ))}
              </View>
            )
          })}
          <Text
            style={styles.footer}
            render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
              `Page ${pageNumber} of ${totalPages}`
            }
            fixed
          />
        </Page>
      )}

      {rosters && <CabinRosterPages rosters={rosters} sessionName={sessionName} year={year} />}
    </Document>
  )
}
