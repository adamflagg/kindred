// Kit capture 12c (date): today's date text, in two time zones, before it moves into the kit.
// Fixtures generated on the unmigrated code (commit A). Pure helpers are exact-string JSON goldens
// (normalisedHtml folds the U+202F Intl puts before AM/PM); components are rendered fixtures.
import { afterEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { NOW, useZone, ZONES } from './dateZones'

import { formatDateShort, priorYearDailyDateLabel } from '../../utils/chartFormatters'
import { formatSyncDates } from '../../utils/rawDataDates'
import { formatTimestamp } from '../../utils/formatTimestamp'
import { buildRunTitle } from '../../pages/summer/SolverDebugPage/runTitle'
import {
  formatDay as compareFormatDay,
  describeCompareBasis,
} from '../../pages/metrics/registration/overviewCompareBasis'
import { describeVelocityBases } from '../../components/velocity/velocityBases'
import {
  liveLabelLines,
  sinceStoredLabel,
  storedCountAsOf,
  storedCountWhen,
  syncTimeLabel,
} from '../../components/velocity/velocityLive'
import { shortDate } from '../../components/weekend/bunkingRequest'
import { clockTime, whenLabel, whenTitle } from '../../components/admin/audit/auditSentences'
import { editedLine } from '../../components/notes/subjectNoteModel'
import { formatPriorityDate } from '../../hooks/useRegistrationDates'
import { formatPileMoment } from '../../components/camperships/season/scenarios/controlsModel'
import { formatPrintStamp } from '../../components/metrics/printStamp'
import { formatSessionDates } from '../../components/weekend/sessionDates'

const DAYS = ['2026-01-05', '2026-07-04', '2026-12-31']
const STAMPS = ['2026-07-04 07:00:00.000Z', '2026-07-04T23:30:00Z', '2026-12-31 08:15:00.000Z']

function golden(site: string, tag: string, outputs: unknown): void {
  expectFixture('date', `${site}-${tag}`, JSON.stringify(outputs, null, 2))
}

describe.each(ZONES)('date helpers in %s', (zone, tag) => {
  useZone(zone)
  afterEach(() => {
    vi.setSystemTime(NOW)
  })

  it('chartFormatters', () => {
    golden('chart-formatters', tag, {
      formatDateShort: DAYS.map((d) => formatDateShort(d)),
      priorYearDailyDateLabel: [0, 7, 100].map((o) =>
        priorYearDailyDateLabel({ 2025: '2025-03-09' }, 2025, o)
      ),
    })
  })

  it('rawDataDates', () => {
    golden('raw-data-dates', tag, [
      formatSyncDates(undefined, undefined),
      formatSyncDates(STAMPS[0], undefined),
      formatSyncDates(STAMPS[0], STAMPS[1]),
      formatSyncDates(STAMPS[0], STAMPS[2]),
    ])
  })

  it('formatTimestamp', () => {
    golden('format-timestamp', tag, [
      ...STAMPS.map((s) => formatTimestamp(s, new Date('2027-01-02T00:00:00Z'))),
      formatTimestamp('2026-07-04T18:59:30Z'),
      formatTimestamp('2026-07-04T16:00:00Z'),
    ])
  })

  it('runTitle', () => {
    const run = (created: string) =>
      ({ created, details: { sweep_label: 'Sweep A', source_label: 'Manual' } }) as never
    golden(
      'run-title',
      tag,
      [...STAMPS, 'not a date', ''].map((c) => buildRunTitle(run(c)))
    )
  })

  it('overviewCompareBasis', () => {
    golden('overview-compare-basis', tag, {
      formatDay: DAYS.map((d) => compareFormatDay(d)),
      basis: describeCompareBasis(2025, {
        prior_basis: 'same_point',
        day_offset: 12,
        prior_day_offset: 12,
        as_of_date: '2025-03-02',
        total_waitlisted: 3,
      } as never),
    })
  })

  it('velocityBases', () => {
    const line = (year: number, dates: Array<[string, 'snapshot' | 'reconstructed']>) => ({
      year,
      points: dates.map(([date, data_source]) => ({ date, data_source })),
    })
    golden(
      'velocity-bases',
      tag,
      describeVelocityBases({
        lines: [
          line(2026, [['2026-01-05', 'snapshot']]),
          line(2025, [
            ['2025-12-31', 'reconstructed'],
            ['2026-07-04', 'snapshot'],
          ]),
          line(2024, [['2024-07-04', 'reconstructed']]),
        ],
        snapshotsStart: '2025-07-04',
        includesRebuiltPrograms: false,
      })
    )
  })

  it('velocityLive', () => {
    const point = {
      enrolled: 1038,
      stored: 412,
      added: 626,
      storedDay: 12,
      x: 12.5,
      at: '2026-07-04 21:05:12.000Z',
      storedDate: '2026-07-02',
    }
    golden('velocity-live', tag, {
      syncTimeLabel: STAMPS.map((s) => syncTimeLabel(s)),
      storedCountWhen: [null, ...DAYS].map((d) => storedCountWhen(d)),
      storedCountAsOf: DAYS.map((d) => storedCountAsOf(d)),
      sinceStoredLabel: [
        sinceStoredLabel(0),
        sinceStoredLabel(626),
        sinceStoredLabel(626, '2026-12-31'),
      ],
      liveLabelLines: liveLabelLines(point, { year: 2025, value: 900 }),
    })
  })

  it('bunkingRequest shortDate', () => {
    golden('bunking-request-short-date', tag, [
      ...STAMPS.map((s) => shortDate(s)),
      ...DAYS.map((d) => shortDate(`${d} 00:00:00`)),
      shortDate('garbage'),
    ])
  })

  it('auditSentences', () => {
    golden('audit-sentences', tag, {
      clockTime: STAMPS.map((s) => clockTime(s)),
      whenLabel: STAMPS.map((s) => whenLabel(s)),
      whenTitle: STAMPS.flatMap((s) => [
        whenTitle({ created: s, ip: '203.0.113.7' } as never),
        whenTitle({ created: s, ip: '' } as never),
      ]),
    })
  })

  it('subjectNoteModel editedLine', () => {
    const row = (updated: string) => ({ updated, updated_by: 'Ann Lee' }) as never
    golden('subject-note-model', tag, {
      local: STAMPS.map((s) => editedLine(row(s))),
      pinned: STAMPS.map((s) => editedLine(row(s), 'America/Los_Angeles')),
      none: editedLine(undefined),
      bad: editedLine(row('nope')),
    })
  })

  it('useRegistrationDates formatPriorityDate', () => {
    golden('use-registration-dates', tag, [
      ...DAYS.map((d) => formatPriorityDate(d)),
      formatPriorityDate('2026-11-11 00:00:00.000Z'),
      formatPriorityDate('nope'),
    ])
  })

  it('controlsModel formatPileMoment', () => {
    golden(
      'controls-model',
      tag,
      [...STAMPS, 'bad'].map((s) => formatPileMoment(s))
    )
  })

  it('printStamp', () => {
    golden(
      'print-stamp',
      tag,
      STAMPS.map((s) => formatPrintStamp(new Date(s.replace(' ', 'T'))))
    )
  })

  it('sessionDates', () => {
    golden('session-dates', tag, [
      formatSessionDates('2026-09-04 07:00:00.000Z', '2026-09-07 07:00:00.000Z'),
      formatSessionDates('2026-09-04', '2026-09-04'),
      formatSessionDates('2026-08-30', '2026-09-02'),
      formatSessionDates('2026-12-30', '2027-01-02'),
      formatSessionDates(undefined, '2026-09-02'),
    ])
  })
})
