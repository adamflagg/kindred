import { Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import type { CabinRoster, CabinRosters, RosterRequest } from './cabinRosters'

const INK = '#1c1917'
const MUTED = '#57534e'
const FAINT = '#78716c'

const styles = StyleSheet.create({
  page: { padding: 36, paddingBottom: 44, fontSize: 10, fontFamily: 'Helvetica', color: INK },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    borderBottomWidth: 2,
    borderBottomColor: INK,
    paddingBottom: 7,
    marginBottom: 4,
  },
  cabin: { fontSize: 22, fontWeight: 'bold', color: '#0f5132' },
  headerSmall: { fontSize: 9.5, color: MUTED, marginTop: 3 },
  headerRight: { alignItems: 'flex-end' },
  session: { fontSize: 11, fontWeight: 'bold' },
  tableHead: {
    flexDirection: 'row',
    fontSize: 8,
    fontWeight: 'bold',
    color: MUTED,
    paddingVertical: 4,
    borderBottomWidth: 0.75,
    borderBottomColor: '#a8a29e',
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 0.75,
    borderBottomColor: '#d6d3d1',
  },
  number: { width: 18, paddingRight: 6, textAlign: 'right', color: FAINT },
  camper: { width: 138, paddingRight: 6 },
  short: { width: 34 },
  requests: { flex: 1 },
  request: { flexDirection: 'row' },
  text: { flex: 1, paddingRight: 6 },
  result: { width: 150 },
  note: { fontSize: 8.5, lineHeight: 1.35, color: MUTED, marginTop: 7 },
  footer: {
    position: 'absolute',
    bottom: 20,
    left: 36,
    right: 36,
    textAlign: 'center',
    fontSize: 7,
    color: MUTED,
  },
})

const RESULT_LOOK = {
  met: { color: '#0f5132', fontWeight: 'bold' },
  unmet: { color: '#b91c1c', fontWeight: 'bold' },
  waiting: { color: '#92400e', fontWeight: 'bold' },
  uncounted: { color: FAINT },
} as const satisfies Record<RosterRequest['tone'], object>

// In points. ROOM is what the page leaves for the rows between the headings and the note.
const ROOM = 590
const FONT = 10
const SMALLEST_FONT = 7.5
const LINE = 1.12
const ROW_PADDING = 4.5
const REQUEST_GAP = 5
const TIGHTEST = 0.4

/** The type size and spacing that keep a cabin on its one page: the spacing closes up first, then the type shrinks. */
function fitToPage(cabin: CabinRoster) {
  const rows = cabin.campers.length
  const lines = cabin.campers.reduce((sum, c) => sum + Math.max(1, c.requests.length), 0)
  const spacing = rows * ROW_PADDING * 2 + (lines - rows) * REQUEST_GAP
  const font = Math.max(SMALLEST_FONT, Math.min(FONT, (ROOM - spacing * TIGHTEST) / (lines * LINE)))
  const closeUp = Math.max(TIGHTEST, Math.min(1, (ROOM - lines * LINE * font) / spacing))
  return {
    row: { fontSize: font, paddingVertical: ROW_PADDING * closeUp },
    nextRequest: { marginTop: REQUEST_GAP * closeUp },
  }
}

/** One cabin a page (owner, 2026-12-23). A cabin too long for one runs on, its name and headings repeated. */
export function CabinRosterPages({
  rosters,
  sessionName,
  year,
}: {
  rosters: CabinRosters
  sessionName: string
  year: number
}) {
  return rosters.cabins.map((cabin) => {
    const fit = fitToPage(cabin)
    return (
      <Page key={cabin.name} size="LETTER" style={styles.page} wrap>
        <View fixed>
          <View style={styles.header}>
            <View>
              <Text style={styles.cabin}>{cabin.name}</Text>
              <Text style={styles.headerSmall}>{cabin.summary}</Text>
            </View>
            <View style={styles.headerRight}>
              <Text style={styles.session}>
                {sessionName} · {year}
              </Text>
              <Text style={styles.headerSmall}>
                {rosters.plan}, as of {rosters.asOf}
              </Text>
            </View>
          </View>
          <View style={styles.tableHead}>
            <Text style={styles.number} />
            <Text style={styles.camper}>Camper</Text>
            <Text style={styles.short}>Grade</Text>
            <Text style={styles.short}>Age</Text>
            <Text style={styles.text}>Family requests</Text>
            <Text style={styles.result}>Result</Text>
          </View>
        </View>
        {cabin.campers.map((camper, i) => (
          <View key={camper.id} style={[styles.row, fit.row]} wrap={false}>
            <Text style={styles.number}>{i + 1}</Text>
            <Text style={styles.camper}>
              {camper.firstName} <Text style={{ fontWeight: 'bold' }}>{camper.lastName}</Text>
            </Text>
            <Text style={styles.short}>{camper.grade}</Text>
            <Text style={styles.short}>{camper.age}</Text>
            <View style={styles.requests}>
              {/* Not "No family requests": a keep-apart may be left off. */}
              {camper.requests.length === 0 && <Text style={{ color: FAINT }}>None listed</Text>}
              {camper.requests.map((request, j) => (
                <View key={j} style={[styles.request, j > 0 ? fit.nextRequest : {}]}>
                  <Text style={[styles.text, request.tone === 'uncounted' ? { color: FAINT } : {}]}>
                    {request.text}
                  </Text>
                  <Text style={[styles.result, RESULT_LOOK[request.tone]]}>{request.result}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
        <Text style={styles.note}>{cabin.note}</Text>
        <Text
          style={styles.footer}
          render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
            `Page ${String(pageNumber)} of ${String(totalPages)} · Bunk Plan Report · ${sessionName} ${String(year)}`
          }
          fixed
        />
      </Page>
    )
  })
}
